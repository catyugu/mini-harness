declare module '@catyugu/mini-harness/cordis' {
  interface Events {
    'conversation/feedback'(message: unknown): void;
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'workspace.welcome': { kind: 'single'; scope: 'root' };
  }
}

export {};
