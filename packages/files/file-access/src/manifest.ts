import * as fs from 'node:fs/promises';
import type { Plugin } from '@catyugu/mini-harness/cordis';
import type { FileAccessPort } from './api.ts';

const plugin: Plugin.Object = {
  provide: ['harnessFileAccess'],
  apply(ctx) {
    const files: FileAccessPort = fs;
    ctx.provide('harnessFileAccess', files);
  },
};

export default plugin;
