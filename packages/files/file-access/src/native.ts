import * as fs from 'node:fs/promises';
import type { Plugin } from '@catyugu/mini-harness/cordis';
import type { FileAccessPort } from './index.ts';

export default {
  provide: ['harnessFileAccess'],
  apply(ctx) {
    const files: FileAccessPort = fs;
    ctx.provide('harnessFileAccess', files);
  },
} satisfies Plugin.Object;
