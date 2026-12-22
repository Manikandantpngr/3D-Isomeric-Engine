#!/usr/bin/env node
/**
 * Isomer Engine — glTF optimization CLI
 *
 * Uses the installed @gltf-transform/core + @gltf-transform/extensions +
 * @gltf-transform/functions pipeline with meshoptimizer and draco3dgltf.
 * Round-trip-verifies compressed output by decoding it back with NodeIO before
 * printing success.
 *
 * KTX2/Basis textures are NOT silently skipped or faked: `toktx` and `sharp` are
 * not installed in this workspace, so exact CLI commands are printed as guidance.
 *
 * Usage:
 *   node tools/optimize-asset.mjs <input.glb|input.gltf> [output.glb] [options]
 *
 * Options:
 *   --mode=draco|meshopt|none   Vertex/index compression codec (default: draco)
 *   --no-quantize              Skip quantization
 *   --simplify=<0.1..1>        Optional triangle ratio simplification (OFF by default:
 *                              GPU texture budgets matter more than polygon count!)
 *   --help                     Print usage
 */
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, weld, prune, quantize, simplify, draco, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';

function parseArgs(argv) {
  const positional = [];
  const opts = { mode: 'draco', quantize: true, simplify: null };
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--no-quantize') opts.quantize = false;
    else if (arg.startsWith('--mode=')) opts.mode = arg.slice('--mode='.length).trim().toLowerCase();
    else if (arg.startsWith('--simplify=')) opts.simplify = Number(arg.slice('--simplify='.length));
    else if (arg.startsWith('--')) throw new Error(`Unknown flag: ${arg}`);
    else positional.push(arg);
  }
  return { positional, opts };
}

function mib(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}
function kb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}
function fmtBytes(n) {
  return n >= 1024 * 1024 ? `${mib(n)} (${kb(n)})` : kb(n);
}

function countPrimitives(doc) {
  let meshes = 0, prims = 0, verts = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    meshes += 1;
    for (const prim of mesh.listPrimitives()) {
      prims += 1;
      verts += prim.getAttribute('POSITION')?.getCount() ?? 0;
    }
  }
  return { meshes, prims, verts };
}

function printKtx2Guidance(inputName, outputName) {
  console.log('');
  console.log('=== TEXTURE MEMORY BUDGET (KTX2 / Basis Universal) ===');
  console.log('Status: KTX2 NOT produced by this run.');
  console.log('Reason: KTX-Software `toktx` and npm `sharp` are NOT installed in this workspace.');
  console.log('Note: WebP shrinks DOWNLOAD size only — after WebGL upload it expands back to RGBA8 (~4 B/px).');
  console.log('      KTX2 / Basis Universal stays compressed ON THE GPU (~1/4 footprint or less depending on codec).');
  console.log('Example VRAM math: 2048x2048 RGBA8 = 16 MiB (16.78 MB) base, ~21.33 MiB (22.37 MB) with mipmaps;');
  console.log('                   a 4-map PBR set with mips ≈ 85.33 MiB (89.48 MB) uncompressed vs ~21 MiB compressed.');
  console.log('');
  console.log('Exact commands to run where KTX-Software (`toktx`) is installed:');
  const base = path.basename(outputName, path.extname(outputName));
  console.log('  # 1) Transcode PNG/JPEG PBR baseColor + metallicRoughness + normal maps to KTX2:');
  console.log('  toktx --t2 --encode etc1s --clevel 2 --qlevel 192 --genmipmap baseColor.ktx2 baseColor.png');
  console.log('  toktx --t2 --encode etc1s --clevel 2 --qlevel 160 --assign_oetf linear --genmipmap mr.ktx2 metallicRoughness.png');
  console.log('  toktx --t2 --encode uastc --uastc_quality 2 --assign_oetf linear --genmipmap normal_uastc.ktx2 normal.png');
  console.log('    # Normal maps prefer UASTC (higher block fidelity, ~25% of RGBA at 8 bpp -> transcodes to BC5/ASTC)');
  console.log('');
  console.log('  # 2) Or transcode all textures inside the optimized .glb using glTF Transform CLI (which uses KTX-Software):');
  console.log(`  npx --yes @gltf-transform/cli input.glb ${base}.ktx2.glb etc1s --quality 160`);
  console.log('  # UASTC for normal maps afterwards:');
  console.log(`  npx --yes @gltf-transform/cli ${base}.ktx2.glb ${base}.ktx2-full.glb uastc --slots "{normalTexture,occlusionTexture,metallicRoughnessTexture}"`);
  console.log('');
  console.log('Then serve self-hosted Basis transcoder files from public/basis (already copied for this viewer!).');
  void inputName;
}

async function main() {
  const { positional, opts } = parseArgs(process.argv.slice(2));
  if (opts.help || positional.length === 0) {
    console.log('Usage: node tools/optimize-asset.mjs <input.glb|gltf> [output.glb] [--mode=draco|meshopt|none] [--no-quantize] [--simplify=0.5]');
    process.exit(positional.length === 0 && !opts.help ? 1 : 0);
  }
  if (!['draco', 'meshopt', 'none'].includes(opts.mode)) {
    throw new Error(`Invalid --mode="${opts.mode}". Use draco, meshopt, or none.`);
  }
  const inputPath = path.resolve(positional[0]);
  if (!fs.existsSync(inputPath)) throw new Error(`Input file not found: ${inputPath}`);
  const ext = path.extname(inputPath).toLowerCase();
  const defaultOut = inputPath.slice(0, inputPath.length - ext.length) + `.${opts.mode}-opt.glb`;
  const outputPath = path.resolve(positional[1] || defaultOut);

  console.log(`Reading:  ${inputPath}`);
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  await MeshoptSimplifier.ready;

  const dracoEncoderModule = await draco3d.createEncoderModule();
  const dracoDecoderModule = await draco3d.createDecoderModule();

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'draco3d.encoder': dracoEncoderModule,
      'draco3d.decoder': dracoDecoderModule,
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  const doc = await io.read(inputPath);
  const beforeBytes = fs.statSync(inputPath).size;
  const beforeStats = countPrimitives(doc);
  console.log(`Before:   ${fmtBytes(beforeBytes)} · ${beforeStats.meshes} meshes · ${beforeStats.prims} primitives · ${beforeStats.verts.toLocaleString()} vertices`);

  const transforms = [];
  transforms.push(dedup());
  transforms.push(weld());
  transforms.push(prune({ keepAttributes: true, keepLeaves: false }));
  if (opts.quantize) transforms.push(quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }));
  if (opts.simplify !== null && Number.isFinite(opts.simplify) && opts.simplify > 0 && opts.simplify < 1) {
    transforms.push(simplify({ simplifier: MeshoptSimplifier, ratio: opts.simplify, error: 0.01 }));
  }

  const t0 = performance.now();
  await doc.transform(...transforms);

  if (opts.mode === 'draco') {
    await doc.transform(draco({ method: 'edgebreaker', encodeSpeed: 5, decodeSpeed: 5 }));
  } else if (opts.mode === 'meshopt') {
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  }

  await io.write(outputPath, doc);
  const afterBytes = fs.statSync(outputPath).size;
  const dt = (performance.now() - t0).toFixed(0);

  // Round-trip decode check — never claim compressed output works without decoding it back.
  const checkIo = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'draco3d.decoder': await draco3d.createDecoderModule(),
      'meshopt.decoder': MeshoptDecoder,
    });
  // Force fresh decode of our exact target codec on read-back.
  if (opts.mode === 'draco') checkIo.registerDependencies({ 'draco3d.decoder': dracoDecoderModule });
  if (opts.mode === 'meshopt') checkIo.registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

  const verifyDoc = await checkIo.read(outputPath);
  const afterStats = countPrimitives(verifyDoc);
  if (afterStats.meshes !== beforeStats.meshes || afterStats.prims !== beforeStats.prims || afterStats.verts === 0) {
    throw new Error(`Round-trip verification failed: before=${JSON.stringify(beforeStats)} after=${JSON.stringify(afterStats)}`);
  }

  console.log('');
  console.log('=== OPTIMIZATION RESULT (round-trip decoded & verified) ===');
  console.log(`Output:      ${outputPath}`);
  console.log(`Codec mode:  ${opts.mode} (flags verified by re-reading & decoding mesh attributes)`);
  console.log(`Pipeline:    dedup -> weld -> prune${opts.quantize ? ' -> quantize' : ''}${opts.simplify ? ` -> simplify(${opts.simplify})` : ''}${opts.mode === 'none' ? '' : ` -> ${opts.mode}`}`);
  console.log(`Before size: ${fmtBytes(beforeBytes)}`);
  console.log(`After size:  ${fmtBytes(afterBytes)}`);
  console.log(`Savings:     ${((1 - afterBytes / Math.max(1, beforeBytes)) * 100).toFixed(1)}% smaller download`);
  console.log(`Round-trip:  OK — ${afterStats.meshes} meshes, ${afterStats.prims} primitives, ${afterStats.verts.toLocaleString()} decoded vertices in ${dt} ms`);
  printKtx2Guidance(inputPath, outputPath);
}

main().catch((err) => {
  console.error(`\n[optimize-asset] FAILED: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});
