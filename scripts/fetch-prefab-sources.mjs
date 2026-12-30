// Downloads the CC0 source packs used as modelling reference into
// .cache/prefabs_raw/ (git-ignored, outside public/). Nothing here is loaded at runtime:
// final prefabs are authored offline by scripts/build-prefabs.mjs.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rawDir = path.resolve(__dirname, '../.cache/prefabs_raw');

const KENNEY_MIRROR = 'shorepine/kenney';
const KENNEY_PACKS = ['city-suburban', 'city-roads', 'city-commercial'];
const KAYKIT_REPO = 'KayKit-Game-Assets/KayKit-City-Builder-Bits-1.0';

const token = process.env.GITHUB_TOKEN;
const headers = {
  'User-Agent': 'cray-box-prefab-fetch',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
};

async function ghJson(url) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function download(url, dest) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

async function fetchKenneyPacks() {
  const tree = await ghJson(`https://api.github.com/repos/${KENNEY_MIRROR}/git/trees/main?recursive=1`);
  const blobs = tree.tree.filter((t) => t.type === 'blob');

  for (const pack of KENNEY_PACKS) {
    const prefix = `3d/${pack}/`;
    const files = blobs.filter((p) => p.path.startsWith(prefix));
    const subset = files.filter(
      (p) => p.path.endsWith('.glb') || p.path.endsWith('.png') || p.path.endsWith('.txt') || p.path.endsWith('.md')
    );
    console.log(`  ${pack}: ${subset.length} files (${Math.round(subset.reduce((a, b) => a + (b.size || 0), 0) / 1024)} KB)`);
    for (const f of subset) {
      const dest = path.join(rawDir, 'kenney', pack, path.basename(f.path));
      await download(`https://raw.githubusercontent.com/${KENNEY_MIRROR}/main/${f.path}`, dest);
    }
  }
}

async function fetchKayKit() {
  const tree = await ghJson(`https://api.github.com/repos/${KAYKIT_REPO}/git/trees/main?recursive=1`);
  const blobs = tree.tree.filter((t) => t.type === 'blob');
  const prefix = 'addons/kaykit_city_builder_bits/Assets/gltf/';
  const files = blobs.filter((p) => p.path.startsWith(prefix));
  console.log(`  kaykit city builder bits: ${files.length} files (gltf+bin)`);
  for (const f of files) {
    const dest = path.join(rawDir, 'kaykit_city_builder_bits', path.basename(f.path));
    await download(`https://raw.githubusercontent.com/${KAYKIT_REPO}/main/${f.path}`, dest);
  }
  for (const extra of ['LICENSE.txt', 'README.md']) {
    const dest = path.join(rawDir, 'kaykit_city_builder_bits', extra);
    await download(`https://raw.githubusercontent.com/${KAYKIT_REPO}/main/${extra}`, dest);
  }
}

async function main() {
  fs.mkdirSync(rawDir, { recursive: true });
  console.log('Fetching Kenney CC0 city kits ...');
  await fetchKenneyPacks();
  console.log('Fetching KayKit City Builder Bits ...');
  await fetchKayKit();

  const sources = `# Prefab source packs (CC0)

Downloaded by \`scripts/fetch-prefab-sources.mjs\`. These files are modelling reference
only — they are NOT loaded at runtime and the shipping prefabs in
\`public/assets/prefabs/\` are authored offline by \`scripts/build-prefabs.mjs\`
(deterministic, palette-locked, pivot-normalised, vertex-coloured).

| Pack | Author | License | Source |
| --- | --- | --- | --- |
| City Kit (Suburban) | Kenney | CC0 1.0 | https://kenney.nl/assets/city-kit-suburban |
| City Kit (Roads) | Kenney | CC0 1.0 | https://kenney.nl/assets/city-kit-roads |
| City Kit (Commercial) | Kenney | CC0 1.0 | https://kenney.nl/assets/city-kit-commercial |
| City Builder Bits | Kay Lousberg (KayKit) | CC0 1.0 | https://github.com/KayKit-Game-Assets/KayKit-City-Builder-Bits-1.0 |
| Modular Buildings | Kenney | CC0 1.0 | https://kenney.nl/assets/modular-buildings |
`;
  fs.writeFileSync(path.join(rawDir, 'SOURCES.md'), sources);
  console.log('done ->', rawDir);
}

main().catch((err) => {
  console.error('fetch failed:', err.message);
  process.exit(1);
});
