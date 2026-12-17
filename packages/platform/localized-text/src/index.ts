/** Static package text carries an English fallback and optional translations. */
export type LocalizedText = string | { readonly en: string; readonly zh?: string };
