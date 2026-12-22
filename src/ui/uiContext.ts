import type { Lang } from '../core/helpers';
import type { EngineLike } from './engineTypes';
import type * as THREE from 'three';
import { t } from './i18n';

export type TabName = 'inspect' | 'lesson' | 'qa';
export type ToastKind = 'info' | 'success' | 'error';

export interface UiContext {
  engine: EngineLike;
  isFallback: boolean;
  getLang(): Lang;
  t(key: string): string;
  openTab(tab: TabName): void;
  toast(message: string, kind?: ToastKind): void;
  openManifest(tab?: 'overview' | 'json' | 'schema'): void;
  loadManifestWithUi(input: unknown, sourceLabel?: string): Promise<boolean>;
  loadGearboxDemo(): Promise<void>;
  reloadHdd(): Promise<void>;
  isHddManifest(): boolean;
  renderer?: THREE.WebGLRenderer;
  getModelRoot?: () => THREE.Group | null;
}

export function tx(ctx: UiContext, key: string): string {
  return t(ctx.getLang(), key);
}

export function escapeText(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadDataUrl(filename: string, dataUrl: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
