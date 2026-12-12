export type MarkdownLinkPath = (href: string) => string | undefined;

export interface MarkdownRenderer {
  render(text: string): void;
  append(text: string): void;
  reset(): void;
}

export type MountMarkdown = (
  target: HTMLElement,
  signal: AbortSignal,
  linkPath?: MarkdownLinkPath,
) => MarkdownRenderer;

declare module 'mini-harness/cordis' {
  interface Context {
    miniMarkdown: { mount: MountMarkdown };
  }
}
