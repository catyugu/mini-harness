import type { icon } from '@mini-harness/ui-components';

export type MarkdownLinkIcon = (href: string) => Parameters<typeof icon>[0] | undefined;

export interface MarkdownRenderer {
  render(text: string): void;
  append(text: string): void;
  reset(): void;
}

export type MountMarkdown = (
  target: HTMLElement,
  signal: AbortSignal,
  linkIcon?: MarkdownLinkIcon,
) => MarkdownRenderer;

declare module 'mini-harness/cordis' {
  interface Context {
    miniMarkdown: { mount: MountMarkdown };
  }
}
