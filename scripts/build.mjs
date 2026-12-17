import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { build } from 'esbuild';

const engineModule = 'cs_script/point_script';
const result = await build({
  entryPoints: ['src/main.ts'],
  outfile: 'maps/scripts/main.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'neutral',
  external: [engineModule],
  metafile: true,
  write: false,
});

const [bundle] = result.outputFiles;
const [output] = Object.values(result.metafile.outputs);
const imports = new Set(output?.imports.map((entry) => entry.path));
if (!bundle || result.outputFiles.length !== 1 || imports.size !== 1 || !imports.has(engineModule)) {
  throw new Error('Expected one CS2 bundle with only the engine module as an external import.');
}

await mkdir(dirname(bundle.path), { recursive: true });
await writeFile(bundle.path, bundle.contents);
console.log(`Built maps/scripts/main.js (${bundle.contents.length} bytes)`);
