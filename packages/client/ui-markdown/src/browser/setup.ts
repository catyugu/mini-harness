import './style.css';
import './vendor/katex.min.css';
import type { Context } from 'mini-harness/cordis';
import type {} from '@mini-harness/client-locale/api';
import { createMarkdownRenderer } from './markdown.ts';
import type {} from './api.ts';

export default {
  inject: ['locale'],
  provide: ['miniMarkdown'],
  apply(ctx: Context) {
    ctx.provide('miniMarkdown', {
      mount: (target, signal, linkPath) =>
        createMarkdownRenderer(target, ctx.locale, AbortSignal.any([ctx.fiber.signal, signal]), linkPath),
    });
  },
};
