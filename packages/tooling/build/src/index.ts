import type { BuildOptions, UserConfig } from 'vite';

export function browserLibrary(
  entry: Record<string, string>,
  external: NonNullable<NonNullable<BuildOptions['rollupOptions']>['external']>,
): UserConfig {
  return {
    base: './',
    publicDir: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    esbuild: { jsx: 'automatic' },
    build: {
      target: 'es2022',
      manifest: 'manifest.json',
      cssCodeSplit: true,
      modulePreload: false,
      assetsInlineLimit: 0,
      rollupOptions: {
        input: entry,
        preserveEntrySignatures: 'strict',
        external,
        output: {
          entryFileNames: ({ name }) => name.replaceAll('@', '') + '-[hash].js',
          chunkFileNames: 'chunk-[hash].js',
          assetFileNames: ({ names }) =>
            'assets/' + names[0]?.replaceAll('@', '').replace(/\.[^./]+$/, '') + '-[hash][extname]',
        },
      },
    },
  };
}
