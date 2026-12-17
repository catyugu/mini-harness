import * as fs from 'node:fs/promises';
import type { Plugin } from '@mini-harness/cordis';
import type { FileAccessPort } from '@mini-harness/file-access';

export default {
  provide: ['harnessFileAccess'],
  apply(ctx) {
    const files: FileAccessPort = fs;
    ctx.provide('harnessFileAccess', files);
  },
} satisfies Plugin.Object;
