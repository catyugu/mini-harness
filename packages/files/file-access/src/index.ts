import type * as fs from 'node:fs/promises';
import type { Stats, BigIntStats } from 'node:fs';

import type { FileReader } from './reader.ts';

export { explicitFileReader, FileTypeError, type FileReader } from './reader.ts';
export { fileView } from './view.ts';

/** The filesystem operations used by the reader and workspace views. */
export interface FileAccessPort extends Pick<typeof fs, 'opendir' | 'mkdir' | 'link' | 'rename' | 'unlink'> {
  realpath(path: string): Promise<string>;
  stat(path: string): Promise<Stats>;
  stat(path: string, options: { bigint: true }): Promise<BigIntStats>;
  lstat(path: string): Promise<Stats>;
  open(path: string, flags: string | number, mode?: number): Promise<fs.FileHandle>;
}

/** A filesystem view with a base directory for relative paths. */
export interface FileView extends FileReader {
  /** Resolve through this provider; the target itself may be absent. */
  resolvePath(path: string): Promise<string>;
  access(path: string): Promise<void>;
  readFile(path: string): Promise<Buffer>;
  writeFile(
    path: string,
    content: string | Uint8Array,
    create?: boolean,
    signal?: AbortSignal,
  ): Promise<void>;
  mkdir(path: string): Promise<void>;
  stat(path: string): Promise<Stats>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessFileAccess: FileAccessPort;
  }
}
