import type { Context } from '@catyugu/mini-harness/cordis';

export interface PromptContext {
  readonly signal: AbortSignal;
  readonly cwd: string;
  readonly [field: string]: unknown;
}

export interface PromptSection {
  id: string;
  order?: number;
  /** Higher priority wins among sections at the same scope depth; equal winning priorities conflict. */
  priority?: number;
  render(context: PromptContext): string | undefined | Promise<string | undefined>;
}

export interface PromptPort {
  build(request: PromptContext): Promise<string>;
  /** Register in the caller's prompt service and scope until either caller or provider is disposed. */
  register(section: PromptSection, provider?: Context): () => void;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessPrompt: PromptPort;
  }
}
