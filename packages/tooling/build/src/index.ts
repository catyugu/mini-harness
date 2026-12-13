import { readFileSync } from 'node:fs';
import type { BuildOptions, UserConfig } from 'vite';

export function browserLibrary(
  entry: Record<string, string>,
  external?: NonNullable<NonNullable<BuildOptions['rollupOptions']>['external']>,
): UserConfig {
  const { peerDependencies = {} } = JSON.parse(readFileSync('package.json', 'utf8'));
  const peers = Object.keys(peerDependencies);
  return {
    base: './',
    publicDir: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    esbuild: { jsx: 'automatic' },
    build: {
      outDir: 'web-output',
      target: 'es2022',
      manifest: 'manifest.json',
      cssCodeSplit: true,
      modulePreload: false,
      assetsInlineLimit: 0,
      rollupOptions: {
        input: entry,
        preserveEntrySignatures: 'strict',
        external: external ?? ((id) => peers.some((peer) => id === peer || id.startsWith(peer + '/'))),
        output: {
          entryFileNames: ({ name }) => name.replaceAll('@', '').replaceAll('/', '-') + '.js',
          chunkFileNames: 'chunk-[hash].js',
          assetFileNames: ({ names }) =>
            'assets/' + names[0]?.replaceAll('@', '').replace(/\.[^./]+$/, '') + '-[hash][extname]',
        },
      },
    },
  };
}
