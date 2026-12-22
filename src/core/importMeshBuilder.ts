import * as THREE from 'three';
import type { BuilderFn } from './BuilderRegistry';
import { getImportedMesh } from './importedMeshStore';

/**
 * `'import/mesh'` renders a geometry cached during file import (already centered at
 * local (0,0,0) and scaled to model units). Falls back to a closed bevelled proxy box
 * using `params.fallbackSize` if a serialized manifest is loaded in a fresh session.
 */
export const importedMeshBuilders: Record<string, BuilderFn> = {
  'import/mesh': (ctx) => {
    const storeId = String(ctx.params.storeId ?? '');
    const cached = getImportedMesh(storeId);
    const group = new THREE.Group();
    const fb = Array.isArray(ctx.params.fallbackSize) ? (ctx.params.fallbackSize as number[]) : [2, 2, 2];
    const fw = Number.isFinite(fb[0]) ? Math.max(0.05, fb[0]) : 2;
    const fh = Number.isFinite(fb[1]) ? Math.max(0.05, fb[1]) : 2;
    const fd = Number.isFinite(fb[2]) ? Math.max(0.05, fb[2]) : 2;

    let geometry: THREE.BufferGeometry;
    let material: THREE.Material;

    if (cached) {
      geometry = ctx.trackGeometry(cached.geometry.clone());
      const wantOriginal = ctx.params.useImportedMaterial !== false && Boolean(cached.material);
      if (wantOriginal && cached.material) {
        const src = cached.material;
        const clone = src.clone();
        clone.userData = { ...(src.userData ?? {}), containsText: false, imported: true };
        ctx.materials.trackExternalMaterial(clone);
        material = clone;
      } else {
        material = ctx.material();
      }
    } else {
      geometry = ctx.trackGeometry(new THREE.BoxGeometry(fw, fh, fd, 1, 1, 1));
      material = ctx.material();
    }

    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return group;
  },
};
