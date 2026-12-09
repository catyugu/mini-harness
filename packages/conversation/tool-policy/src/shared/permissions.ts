export type ConversationPermission = 'normal' | 'readOnly';

/** A derived UI mode; inherited restriction is never persisted. */
export type EffectivePermission = ConversationPermission | 'inheritedReadOnly';
