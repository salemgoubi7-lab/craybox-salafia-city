import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {execFileSync} from 'child_process';
import fs from 'fs';
import path from 'path';
import {type Plugin, defineConfig} from 'vite';

let engineBundleBuilt = false;

// The launcher fetches the three.js/cannon.js engine as a standalone script
// (build/sketchbook.min.js), so it must be bundled before Vite copies public/.
function buildSketchbookEngine(): Plugin {
  return {
    name: 'build-sketchbook-engine',
    async buildStart(): Promise<void> {
      if (engineBundleBuilt) {
        return;
      }
      execFileSync(process.execPath, [path.resolve(__dirname, 'scripts/build-sketchbook.mjs')], {
        stdio: 'inherit',
      });
      engineBundleBuilt = true;
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      buildSketchbookEngine(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          const publicBuild = path.resolve(__dirname, 'public/build');
          const distBuild = path.resolve(distDir, 'build');
          if (fs.existsSync(distDir) && fs.existsSync(publicBuild)) {
            fs.cpSync(publicBuild, distBuild, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
