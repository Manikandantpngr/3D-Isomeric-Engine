import type { Vec3 } from '../core/types';

export const PARK_SEEK_OFFSET = -0.87;

export const HDD = {
  outerW: 10.16,
  outerL: 14.7,
  innerW: 9.24,
  innerL: 13.78,
  platterX: -0.3,
  platterZ: -1.35,
  platterRadius: 4.3,
  platterHole: 1.12,
  platterThickness: 0.085,
  platterYs: [0.98, 1.48, 1.98] as const,
  pivotX: 2.95,
  pivotZ: 3.55,
  parkX: 3.96,
  parkZ: 0.24,
  scaleToMm: 10,
} as const;

export const AXIS_DX = HDD.platterX - HDD.pivotX;
export const AXIS_DZ = HDD.platterZ - HDD.pivotZ;
/** Rotation.y needed for local +X to point from pivot toward platter center. */
export const BASE_ACTUATOR_ANGLE = Math.atan2(-AXIS_DZ, AXIS_DX);

/** World X/Z offsets from pivot in local actuator frame (local +X points along arm). */
export const ARM_ROWS = [
  { beamY: 0.76, tips: [0.895] },
  { beamY: 1.23, tips: [1.055, 1.405] },
  { beamY: 1.73, tips: [1.555, 1.905] },
  { beamY: 2.22, tips: [2.058] },
] as const;

/** Points centered on the perimeter wall ring (0.46 units thick). */
export const SCREW_POINTS: [number, number][] = [
  [-4.85, -5.55],
  [-4.85, -2.7],
  [-4.85, 0.25],
  [-4.85, 3.1],
  [-4.85, 5.75],
  [4.85, -5.55],
  [4.85, -2.7],
  [4.85, 0.25],
  [4.85, 3.1],
  [4.85, 5.75],
];

// Orthonormal screen basis for True Isometric from (1, 1, 1).
const SQRT2 = Math.SQRT1_2;
const IS_R: Vec3 = [SQRT2, 0, -SQRT2];
const IS_U: Vec3 = [-1 / Math.sqrt(6), Math.sqrt(2 / 3), -1 / Math.sqrt(6)];
const IS_C: Vec3 = [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)];

/**
 * Computes a world offset that moves a node's group origin to screen coordinate
 * (targetU, targetV) from model origin in the True-Iso reference view, plus optional
 * camera-ray depth offset (negative = farther from viewer).
 */
export function placeOnScreen(basePosition: Vec3, targetU: number, targetV: number, depthOffset = 0): Vec3 {
  const u0 = basePosition[0] * IS_R[0] + basePosition[2] * IS_R[2];
  const v0 =
    basePosition[0] * IS_U[0] + basePosition[1] * IS_U[1] + basePosition[2] * IS_U[2];
  const du = targetU - u0;
  const dv = targetV - v0;
  const v: Vec3 = [
    du * IS_R[0] + dv * IS_U[0] + depthOffset * IS_C[0],
    du * IS_R[1] + dv * IS_U[1] + depthOffset * IS_C[1],
    du * IS_R[2] + dv * IS_U[2] + depthOffset * IS_C[2],
  ];
  return v.map((n) => Math.round(n * 1000) / 1000) as Vec3;
}
