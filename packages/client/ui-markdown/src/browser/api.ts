import type { ComponentType, ReactNode } from 'react';
import type { icon } from '@mini-harness/ui-components';

export type MarkdownLinkIcon = (href: string) => Parameters<typeof icon>[0] | undefined;
export interface MarkdownFenceProps {
  code: string;
  language: string;
  children: ReactNode;
}
/** Caller-owned wording; omitted labels use the current Markdown locale. */
export interface MarkdownLabels {
  table: string;
  code: string;
  copy: string;
  copied: string;
  copyUnavailable: string;
}
export interface MarkdownProps {
  text: string;
  streaming?: boolean;
  revision?: symbol;
  linkIcon?: MarkdownLinkIcon;
  className?: string;
  Fence?: ComponentType<MarkdownFenceProps>;
  labels?: Partial<MarkdownLabels>;
}
declare module 'mini-harness/cordis' {
  interface Context {
    miniMarkdown: { View: ComponentType<MarkdownProps> };
  }
}
