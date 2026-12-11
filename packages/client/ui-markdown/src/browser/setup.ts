import './style.css';
import './vendor/katex.min.css';
import type { Context } from 'mini-harness/cordis';
import type {} from '@mini-harness/client-locale/api';
import { bindMarkdown, en, zh } from './view.tsx';

export default {
  inject: ['miniSlots', 'locale'],
  provide: ['miniMarkdown'],
  apply(ctx: Context) {
    ctx.locale.register('markdown', { en, zh });
    ctx.provide('miniMarkdown', { View: bindMarkdown(ctx.miniSlots) });
  },
};
