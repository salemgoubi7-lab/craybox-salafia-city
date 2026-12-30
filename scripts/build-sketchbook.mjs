import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function bundleCssFile(filePath, seen = new Set()) {
  const abs = path.resolve(filePath);
  if (seen.has(abs) || !fs.existsSync(abs)) return '';
  seen.add(abs);
  const raw = fs.readFileSync(abs, 'utf8');
  return raw.replace(/@import\s+["']([^"']+)["'];?/g, (_, relPath) => {
    const imported = path.resolve(path.dirname(abs), relPath);
    return bundleCssFile(imported, seen);
  });
}

const cssBundlePlugin = {
  name: 'inline-sketchbook-css',
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, (args) => {
      const css = bundleCssFile(args.path);
      const js = `
        (function() {
          if (typeof document === 'undefined') return;
          var style = document.getElementById('sketchbook-inline-styles');
          if (!style) {
            style = document.createElement('style');
            style.id = 'sketchbook-inline-styles';
            document.head.appendChild(style);
          }
          style.textContent += ${JSON.stringify(css)};
        })();
      `;
      return { contents: js, loader: 'js' };
    });
  },
};

const tsconfigAliasPlugin = {
  name: 'sketchbook-aliases',
  setup(build) {
    // Match webpack.common.js alias: cannon -> ./src/lib/cannon/cannon.js
    build.onResolve({ filter: /^cannon$/ }, () => ({
      path: path.resolve(rootDir, 'src/lib/cannon/cannon.js'),
    }));

    // Deduplicate Three.js: force CJS & ESM imports to share one three.module.js instance
    build.onResolve({ filter: /^three$/ }, () => ({
      path: path.resolve(rootDir, 'node_modules/three/build/three.module.js'),
    }));

    // Match legacy tsconfig baseUrl imports like "src/ts/vehicles/Vehicle"
    build.onResolve({ filter: /^src\// }, (args) => {
      const base = path.resolve(rootDir, args.path);
      for (const candidate of [base, base + '.ts', base + '.js', path.join(base, 'index.ts')]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { path: candidate };
        }
      }
      return null;
    });

    // Shim legacy `import _ = require('lodash')`, `import * as $`, and `import * as GUI`
    build.onLoad({ filter: /src\/ts\/.*\.ts$/ }, (args) => {
      let source = fs.readFileSync(args.path, 'utf8');
      let changed = false;
      if (source.includes("import _ = require('lodash')")) {
        source = source.replace("import _ = require('lodash');", "import * as _ from 'lodash';");
        changed = true;
      }
      if (source.includes("import * as $ from 'jquery';")) {
        source = source.replace("import * as $ from 'jquery';", "import $ from 'jquery';");
        changed = true;
      }
      if (source.includes("import * as GUI from '../../lib/utils/dat.gui';")) {
        source = source.replace("import * as GUI from '../../lib/utils/dat.gui';", "import GUI from '../../lib/utils/dat.gui';");
        changed = true;
      }
      return changed ? { contents: source, loader: 'ts' } : null;
    });

    // Wrap UMD dat.gui.js so it exports cleanly under root package.json "type": "module"
    build.onLoad({ filter: /src\/lib\/utils\/dat\.gui\.js$/ }, (args) => {
      const raw = fs.readFileSync(args.path, 'utf8');
      const wrapped = `var module = { exports: {} }, exports = module.exports;\n${raw}\nexport default module.exports;\n`;
      return { contents: wrapped, loader: 'js' };
    });
  },
};

await esbuild.build({
  entryPoints: [path.resolve(rootDir, 'src/ts/sketchbook.ts')],
  bundle: true,
  minify: true,
  format: 'iife',
  globalName: 'Sketchbook',
  platform: 'browser',
  target: ['es2018'],
  outfile: path.resolve(rootDir, 'public/build/sketchbook.min.js'),
  plugins: [cssBundlePlugin, tsconfigAliasPlugin],
  banner: {
    js: '/*! Sketchbook 0.4 (rebuilt with mobile GPU fixes & Hybrid Spatial Chunk Streaming) */',
  },
  logLevel: 'info',
});
