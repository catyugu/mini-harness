/** Browser entry wire contract; independent of any UI renderer or Host implementation. */
export interface BrowserEntry {
  id: string;
  browser: string;
  styles?: string[];
}

export interface PublicPluginConfig {
  name: string;
  config: Record<string, unknown>;
}

export interface BrowserBootstrap {
  ui: BrowserEntry[];
  settings: Record<string, PublicPluginConfig>;
  errors?: Record<string, string>;
}

export interface BrowserProfile extends BrowserBootstrap {
  epoch: string;
  revision: number;
}
