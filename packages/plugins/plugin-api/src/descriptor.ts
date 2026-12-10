/** Static package text carries an English fallback and optional translations. */
export type LocalizedText = string | { readonly en: string; readonly zh?: string };

/** A symbolic icon name or an inline SVG path for plugin-defined artwork. */
export type PluginIcon = string | { path: string; viewBox?: string };

/** Plugin display metadata, read from the exported locale resource. */
export interface PluginInfo {
  title: LocalizedText;
  description: LocalizedText;
  icon?: PluginIcon;
}
