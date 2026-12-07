/** A symbolic icon name or an inline SVG path for plugin-defined artwork. */
export type PluginIcon = string | { path: string; viewBox?: string };

/** Plugin display metadata, read from the exported locale resource. */
export interface PluginInfo {
  title: string;
  description: string;
  icon?: PluginIcon;
}
