declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/feedback'(message: unknown, identity: string): void;
  }
}

export {};
