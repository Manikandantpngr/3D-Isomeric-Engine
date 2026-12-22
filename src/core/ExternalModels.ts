import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { MaterialLibrary } from './Materials';
import type { AssetNode } from './types';

export interface ExternalLoadOptions {
  materials: MaterialLibrary;
  renderer: THREE.WebGLRenderer;
  defaultMaterialKey: string;
}

/**
 * Optional glTF 2.0 (Draco, Meshopt, KTX2) and multi-group OBJ loader.
 * Loaded lazily ONLY when a manifest uses `external/gltf` or `external/obj`,
 * keeping the procedural core lean and offline-capable.
 */
export class ExternalModelLoader {
  private gltfCache = new Map<string, Promise<GLTF>>();
  private objCache = new Map<string, Promise<THREE.Group>>();
  private ktx2: KTX2Loader | null = null;
  private disposed = false;

  async buildInto(node: AssetNode, targetBody: THREE.Group, opts: ExternalLoadOptions): Promise<THREE.Group> {
    const url = String(node.params?.url ?? '');
    if (!url) throw new Error(`Node "${node.id}" external builder requires params.url.`);

    if (node.builder === 'external/obj') {
      let promise = this.objCache.get(url);
      if (!promise) {
        promise = new OBJLoader().loadAsync(url) as Promise<THREE.Group>;
        this.objCache.set(url, promise);
      }
      const src = await promise;
      if (this.disposed) return targetBody;
      const cloned = src.clone(true);
      const useManifestMaterial = node.params?.useManifestMaterial !== false;
      const materialMap = new Map<string, THREE.Material>();
      cloned.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = mesh.receiveShadow = true;
        if (useManifestMaterial) {
          mesh.material = opts.materials.forNode(node.id, node.material);
        } else {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const next = mats.map((m) => {
            const key = `${url}:${m.uuid}`;
            let cm = materialMap.get(key);
            if (!cm) {
              cm = opts.materials.cloneForExternalMesh(node.id, m, node.material);
              materialMap.set(key, cm);
            }
            return cm;
          });
          mesh.material = Array.isArray(mesh.material) ? next : next[0];
        }
      });
      targetBody.clear();
      if (node.params?.autoCenter !== false) {
        const wrapper = new THREE.Group();
        wrapper.add(cloned);
        wrapper.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(cloned);
        if (!box.isEmpty()) cloned.position.sub(box.getCenter(new THREE.Vector3()));
        targetBody.add(wrapper);
      } else {
        targetBody.add(cloned);
      }
      return targetBody;
    }

    // glTF 2.0 with Draco / Meshopt / optional self-hosted KTX2 transcoder.
    const dracoPath = typeof node.params?.dracoDecoderPath === 'string' ? node.params.dracoDecoderPath : './draco/gltf/';
    const ktx2Path = typeof node.params?.ktx2TranscoderPath === 'string' ? node.params.ktx2TranscoderPath : './basis/';
    const cacheKey = `${url}|${dracoPath ?? ''}|${ktx2Path ?? ''}`;
    let promise = this.gltfCache.get(cacheKey);
    if (!promise) {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      if (dracoPath) {
        const draco = new DRACOLoader();
        draco.setDecoderPath(dracoPath);
        loader.setDRACOLoader(draco);
      }
      if (ktx2Path) {
        if (!this.ktx2) this.ktx2 = new KTX2Loader();
        this.ktx2.setTranscoderPath(ktx2Path).detectSupport(opts.renderer);
        loader.setKTX2Loader(this.ktx2);
      }
      promise = loader.loadAsync(url) as Promise<GLTF>;
      this.gltfCache.set(cacheKey, promise);
    }
    const gltf = await promise;
    if (this.disposed) return targetBody;
    const objectName = typeof node.params?.objectName === 'string' ? node.params.objectName : undefined;
    const source = (objectName ? gltf.scene.getObjectByName(objectName) : gltf.scene) ?? gltf.scene;
    const cloned = source.clone(true);
    const materialMap = new Map<string, THREE.Material>();
    const useManifestMaterial = node.params?.useManifestMaterial === true;

    cloned.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = mesh.receiveShadow = true;
      if (useManifestMaterial) {
        mesh.material = opts.materials.forNode(node.id, node.material);
        return;
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const next = mats.map((m) => {
        const key = m.uuid;
        let cm = materialMap.get(key);
        if (!cm) {
          cm = opts.materials.cloneForExternalMesh(node.id, m, node.material);
          const std = cm as THREE.MeshStandardMaterial;
          if (std.map) (std.map.userData as Record<string, unknown>).containsText ??= false;
          opts.materials.trackExternalMaterial(cm);
          materialMap.set(key, cm);
        }
        return cm;
      });
      mesh.material = Array.isArray(mesh.material) ? next : next[0];
    });
    targetBody.clear();
    if (node.params?.autoCenter !== false) {
      const wrapper = new THREE.Group();
      wrapper.add(cloned);
      wrapper.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(cloned);
      if (!box.isEmpty()) {
        const center = box.getCenter(new THREE.Vector3());
        cloned.position.sub(center);
      }
      targetBody.add(wrapper);
    } else {
      targetBody.add(cloned);
    }
    return targetBody;
  }

  dispose(): void {
    this.disposed = true;
    this.gltfCache.clear();
    this.objCache.clear();
    this.ktx2?.dispose();
    this.ktx2 = null;
  }
}
