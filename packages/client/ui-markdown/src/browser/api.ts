import type { ComponentType, ReactNode } from 'react';
import type { icon } from '@mini-harness/ui-components';

export type MarkdownLinkIcon = (href: string) => Parameters<typeof icon>[0] | undefined;
export interface MarkdownFenceProps {
  code: string;
  language: string;
  children: ReactNode;
}
export interface MarkdownProps {
  text: string;
  streaming?: boolean;
  revision?: symbol;
  linkIcon?: MarkdownLinkIcon;
  className?: string;
  Fence?: ComponentType<MarkdownFenceProps>;
}
declare module 'mini-harness/cordis' {
  interface Context {
    miniMarkdown: { View: ComponentType<MarkdownProps> };
  }
}
