import type * as THREE from 'three';

export interface StoredImportedMesh {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | null;
  sourceMaterialColor?: string;
}

/**
 * In-memory geometry cache for imported `.glb`/`.gltf`/`.obj` parts so each manifest
 * node gets its own closed, centered geometry instance via `'import/mesh'` builder.
 * If a manifest is reloaded in a new session without its cache entries, the builder
 * draws dimensionally faithful proxy solids from `params.fallbackSize` instead of crashing.
 */
const store = new Map<string, StoredImportedMesh>();

let counter = 0;
export function createStoreId(prefix = 'imp'): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`;
}

export function putImportedMesh(id: string, entry: StoredImportedMesh): void {
  store.set(id, entry);
}

export function getImportedMesh(id: string): StoredImportedMesh | undefined {
  return store.get(id);
}

export function importedMeshStoreSize(): number {
  return store.size;
}
