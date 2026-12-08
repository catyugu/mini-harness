/** Browser entry wire contract; independent of any UI renderer or Host implementation. */
export type BrowserEntry = {
  id: string;
  browser: string;
  styles: string[];
  config: Record<string, unknown>;
};

export type BrowserBootstrap = {
  ui: BrowserEntry[];
  errors: Record<string, string>;
};

export type BrowserProfile = BrowserBootstrap & {
  epoch: string;
  revision: number;
};
