// Bundles the road audit engine into public/build/road-audit.min.js so the headless
// Chromium runner can inject it into a live Southeast BOX session.
import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const threeAlias = {
  name: 'three-dedup',
  setup(build) {
    build.onResolve({ filter: /^three$/ }, () => ({
      path: path.resolve(rootDir, 'node_modules/three/build/three.module.js'),
    }));
  },
};

fs.mkdirSync(path.resolve(rootDir, 'public/build'), { recursive: true });

await esbuild.build({
  entryPoints: [path.resolve(rootDir, 'src/ts/qa/roadAuditEntry.ts')],
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2018'],
  outfile: path.resolve(rootDir, 'public/build/road-audit.min.js'),
  plugins: [threeAlias],
  logLevel: 'info',
});
