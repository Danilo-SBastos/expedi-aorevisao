import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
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

          // Inject built fingerprinted bundles (including pdfjs-dist worker) into dist/sw.js for full offline precaching
          const swPath = path.resolve(distDir, 'sw.js');
          if (fs.existsSync(swPath)) {
            const collectedUrls = new Set<string>(['/', '/index.html', '/manifest.webmanifest']);
            const walk = (dir: string) => {
              for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                  walk(full);
                } else {
                  const rel = '/' + path.relative(distDir, full).split(path.sep).join('/');
                  if (
                    rel !== '/sw.js' &&
                    rel !== '/robots.txt' &&
                    !rel.startsWith('/assets/aistudio/') &&
                    !rel.endsWith('.map')
                  ) {
                    collectedUrls.add(rel);
                  }
                }
              }
            };
            walk(distDir);

            const swSource = fs.readFileSync(swPath, 'utf-8');
            const buildVersion = Date.now().toString(36);
            const updatedSw = swSource
              .replace('__SW_CACHE_VERSION__', buildVersion)
              .replace('/* __PRECACHE_URLS__ */ []', JSON.stringify(Array.from(collectedUrls)));
            fs.writeFileSync(swPath, updatedSw, 'utf-8');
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
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
