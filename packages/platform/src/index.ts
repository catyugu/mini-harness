/** Runtime paths are data, not a dependency on the filesystem adapter. */
export interface Paths {
  home: string;
  cwd: string;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessState: { paths: Paths };
  }
}
