import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const destination = new URL('../maps/scripts/point_script.d.ts', import.meta.url);
const localSource = process.argv[2];

async function readPinnedMirror() {
  // This commit mirrors the declaration Valve ships in its cs_script_demo addon.
  const commit = 'cce7bf1f190144c1c08fb0fe75fd3c9514f2637f';
  const url = `https://raw.githubusercontent.com/SteamTracking/GameTracking-CS2/${commit}/content/csgo_addons/cs_script_demo/maps/scripts/point_script.d.ts`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Valve declaration download returned HTTP ${response.status}.`);
  const source = Buffer.from(await response.arrayBuffer());
  const expected = '1237c58adea704656011ef74930cd97c8cac753c8112f004db4e749677aba9b1';
  if (createHash('sha256').update(source).digest('hex') !== expected) {
    throw new Error('Valve declaration checksum mismatch.');
  }
  return source;
}

if (localSource !== undefined && process.argv.length !== 3) {
  throw new Error('Pass one path to the Valve point_script.d.ts file.');
}
const source = localSource ? await readFile(localSource) : await readPinnedMirror();
if (!source.includes('declare module "cs_script/point_script"')) {
  throw new Error('The input is missing the Valve cs_script/point_script declaration.');
}
await mkdir(new URL('.', destination), { recursive: true });
await writeFile(destination, source);
console.log('Copied Valve point_script.d.ts to maps/scripts/.');
