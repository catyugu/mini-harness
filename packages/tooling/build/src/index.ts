import type { BuildOptions, UserConfig } from 'vite';

export function browserLibrary(
  entry: Record<string, string>,
  external: NonNullable<NonNullable<BuildOptions['rollupOptions']>['external']>,
): UserConfig {
  return {
    base: './',
    publicDir: false,
    esbuild: { jsx: 'automatic' },
    build: {
      target: 'es2022',
      manifest: 'manifest.json',
      cssCodeSplit: true,
      lib: { entry, formats: ['es'] },
      rollupOptions: {
        external,
        output: { entryFileNames: '[name]-[hash].js', chunkFileNames: 'chunk-[hash].js' },
      },
    },
  };
}
