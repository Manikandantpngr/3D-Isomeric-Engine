import * as THREE from 'three';
import type { AssetNode, CalloutSpec, LessonStep, SectionAxis, SystemGroup } from './types';

export type Lang = 'en' | 'ta';

export const clamp = (v: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Number.isFinite(v) ? v : min));

export const roundTo = (v: number, digits = 1): number => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatNumber(value: number, lang: Lang = 'en'): string {
  return new Intl.NumberFormat(lang === 'ta' ? 'en-IN' : 'en-US').format(Math.round(value));
}

// ---------------------------------------------------------------------------
// Section plane math (shared by CutawayManager and pure unit tests)
// Three.js discards fragments with signed plane distance (normal·p + constant) < 0.
// Therefore the KEPT half-space is normal·p + constant >= 0, and the camera is
// placed on the negative-normal side looking onto the cut face.
// ---------------------------------------------------------------------------

export function computeSectionPlane(axis: SectionAxis, position: number, flipped = false): THREE.Plane {
  const pos = Number.isFinite(position) ? position : 0;
  let normal: THREE.Vector3;
  let point: THREE.Vector3;
  switch (axis) {
    case 'x':
      normal = new THREE.Vector3(-1, 0, 0);
      point = new THREE.Vector3(pos, 0, 0);
      break;
    case 'z':
      normal = new THREE.Vector3(0, 0, -1);
      point = new THREE.Vector3(0, 0, pos);
      break;
    case 'diagonal':
      normal = new THREE.Vector3(-1, 0, -1).normalize();
      point = new THREE.Vector3(pos * Math.SQRT1_2, 0, pos * Math.SQRT1_2);
      break;
    case 'y':
    default:
      normal = new THREE.Vector3(0, -1, 0);
      point = new THREE.Vector3(0, pos, 0);
      break;
  }
  if (flipped) normal.negate();
  return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point);
}

/** True when point lies on the side of the section plane that is removed from view. */
export function isPointClippedBySection(axis: SectionAxis, position: number, flipped: boolean, p: Vec3Tuple, epsilon = 0): boolean {
  return computeSectionPlane(axis, position, flipped).distanceToPoint(new THREE.Vector3(...p)) < -epsilon;
}

type Vec3Tuple = [number, number, number];

export function sectionKeptInequality(axis: SectionAxis, flipped: boolean): string {
  const sign = flipped ? -1 : 1;
  // unflipped normal is negative along axis, so distance = sign*(axisValOffset) ... computed explicitly below.
  switch (axis) {
    case 'x': return sign > 0 ? 'x ≤ plane' : 'x ≥ plane';
    case 'y': return sign > 0 ? 'y ≤ plane' : 'y ≥ plane';
    case 'z': return sign > 0 ? 'z ≤ plane' : 'z ≥ plane';
    case 'diagonal': return sign > 0 ? 'x+z ≤ plane' : 'x+z ≥ plane';
  }
}

// ---------------------------------------------------------------------------
// GPU texture memory budget math — uncompressed RGBA8 (4 bytes/px) vs compressed
// ---------------------------------------------------------------------------

export const BYTES_PER_MIB = 1024 * 1024;
export const BYTES_PER_MB = 1_000_000;

export function estimateTextureGpuBytes(
  width: number,
  height: number,
  mips = true,
  bytesPerPixel = 4,
): number {
  const w0 = Math.max(1, Math.floor(width));
  const h0 = Math.max(1, Math.floor(height));
  if (!mips) return w0 * h0 * bytesPerPixel;
  const levels = Math.floor(Math.log2(Math.max(w0, h0))) + 1;
  let total = 0;
  for (let l = 0; l < levels; l++) {
    const w = Math.max(1, Math.floor(w0 / 2 ** l));
    const h = Math.max(1, Math.floor(h0 / 2 ** l));
    total += w * h * bytesPerPixel;
  }
  return total;
}

export interface PbrMemorySummary {
  width: number;
  mapCount: number;
  baseBytes: number;
  baseMiB: number;
  baseMB: number;
  mipBytes: number;
  mipMiB: number;
  mipMB: number;
  setMipBytes: number;
  setMipMiB: number;
  setMipMB: number;
  basisEtc1sMiBApprox: number;
}

export function computePbrMemorySummary(width = 2048, mapCount = 4): PbrMemorySummary {
  const baseBytes = estimateTextureGpuBytes(width, width, false, 4);
  const mipBytes = estimateTextureGpuBytes(width, width, true, 4);
  return {
    width,
    mapCount,
    baseBytes,
    baseMiB: baseBytes / BYTES_PER_MIB,
    baseMB: baseBytes / BYTES_PER_MB,
    mipBytes,
    mipMiB: mipBytes / BYTES_PER_MIB,
    mipMB: mipBytes / BYTES_PER_MB,
    setMipBytes: mipBytes * mapCount,
    setMipMiB: (mipBytes * mapCount) / BYTES_PER_MIB,
    setMipMB: (mipBytes * mapCount) / BYTES_PER_MB,
    // ETC1S ~0.6–1.0 bpp block-compressed on GPU (~1/8 to ~1/4 of RGBA); quote conservative ~1/4 footprint.
    basisEtc1sMiBApprox: (mipBytes / 4) / BYTES_PER_MIB,
  };
}

// ---------------------------------------------------------------------------
// Localization with safe fallback
// ---------------------------------------------------------------------------

export function pickLocalized(lang: Lang, english: string | undefined, tamil?: string): string {
  if (lang === 'ta' && typeof tamil === 'string' && tamil.trim().length > 0) return tamil;
  return english ?? '';
}

export function nodeText(node: AssetNode, field: 'name' | 'tagline' | 'summary' | 'description', lang: Lang): string {
  const ta = node.i18n?.ta?.[field];
  return pickLocalized(lang, node[field], ta);
}

export function groupText(group: SystemGroup | undefined, lang: Lang, fallback = ''): string {
  if (!group) return fallback;
  return pickLocalized(lang, group.name, group.taName);
}

export function calloutText(callout: CalloutSpec, lang: Lang): string {
  return pickLocalized(lang, callout.label, callout.taLabel);
}

export function lessonText(step: LessonStep, field: 'title' | 'kicker' | 'narration' | 'fact', lang: Lang): string {
  const ta = (step as unknown as { i18n?: { ta?: Record<string, string> } }).i18n?.ta?.[field];
  return pickLocalized(lang, step[field], ta);
}

// ---------------------------------------------------------------------------
// Logical Block Addressing (LBA) ↔ Cylinders / Heads (surfaces) / Sectors (CHS)
// Uses 3 platters -> 6 recording surfaces (H = 1..6, 0-indexed head index H_idx 0..5).
// S is 1-indexed per CHS convention. Pure and tested with round-trip invariants.
// ---------------------------------------------------------------------------

export interface ChsGeometry {
  cylinders: number;
  heads: number;
  sectorsPerTrack: number;
  bytesPerSector: number;
}

export const HDD_CHS: ChsGeometry = {
  cylinders: 65536,
  heads: 6,
  sectorsPerTrack: 2048,
  bytesPerSector: 512,
};

export const HDD_TOTAL_LBA = HDD_CHS.cylinders * HDD_CHS.heads * HDD_CHS.sectorsPerTrack;

export function chsToLba(c: number, hIndex: number, s1: number, geom: ChsGeometry = HDD_CHS): number {
  const cc = clamp(Math.round(c), 0, geom.cylinders - 1);
  const hh = clamp(Math.round(hIndex), 0, geom.heads - 1);
  const ss = clamp(Math.round(s1), 1, geom.sectorsPerTrack);
  return (cc * geom.heads + hh) * geom.sectorsPerTrack + (ss - 1);
}

export function lbaToChs(lba: number, geom: ChsGeometry = HDD_CHS): { c: number; h: number; hIndex: number; s: number; lba: number } {
  const total = geom.cylinders * geom.heads * geom.sectorsPerTrack;
  const cleanLba = clamp(Math.floor(lba), 0, total - 1);
  const s = (cleanLba % geom.sectorsPerTrack) + 1;
  const trackBlock = Math.floor(cleanLba / geom.sectorsPerTrack);
  const hIndex = trackBlock % geom.heads;
  const c = Math.floor(trackBlock / geom.heads);
  return { c, h: hIndex + 1, hIndex, s, lba: cleanLba };
}

/** Deterministic seek walk for the HTML simulation HUD (stable under replay, zero randomness). */
export function simulatedAddressAt(timeSec: number): { lba: number; c: number; h: number; hIndex: number; s: number } {
  const cycle = ((timeSec % 24) + 24) % 24;
  const step = Math.floor(cycle * 2); // 2 seek targets per second
  const frac = (cycle * 2) % 1;
  const targetCylinders = [1200, 48210, 3340, 51980, 14800, 61200, 27400, 4630, 57800, 19000, 3900, 64300];
  const fromC = targetCylinders[step % targetCylinders.length];
  const toC = targetCylinders[(step + 1) % targetCylinders.length];
  const e = frac * frac * (3 - 2 * frac);
  const c = Math.round(fromC + (toC - fromC) * e);
  const hIndex = (step * 2 + Math.floor(cycle * 5)) % HDD_CHS.heads;
  const s = 1 + ((step * 173 + Math.floor(cycle * 260)) % HDD_CHS.sectorsPerTrack);
  const lba = chsToLba(c, hIndex, s);
  return { lba, c, h: hIndex + 1, hIndex, s };
}
