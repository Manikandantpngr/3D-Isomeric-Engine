import type * as THREE from 'three';
import type { BuilderFn } from '../assets/hddBuilders';
import { hddBuilders } from '../assets/hddBuilders';
import { primitiveBuilders } from '../assets/primitiveBuilders';
import { importedMeshBuilders } from './importMeshBuilder';

export type { BuilderFn };

export class BuilderRegistry {
  private builders = new Map<string, BuilderFn>([
    ...Object.entries(hddBuilders),
    ...Object.entries(primitiveBuilders),
    ...Object.entries(importedMeshBuilders),
  ]);

  register(key: string, fn: BuilderFn): void {
    this.builders.set(key, fn);
  }

  has(key: string): boolean {
    return this.builders.has(key) || key.startsWith('external/');
  }

  get(key: string): BuilderFn | undefined {
    return this.builders.get(key);
  }

  keys(): string[] {
    return [...this.builders.keys()];
  }
}
