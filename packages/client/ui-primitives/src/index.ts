import surfaces from './browser/surface.module.css';

export const surfaceStyles = {
  popover: surfaces.popover!,
  status: surfaces.status!,
  timestamp: surfaces.timestamp!,
} as const;
export { Button } from './browser/button-view.tsx';
export { Icon, type IconSource } from './browser/icon-view.tsx';
export { SettingsForm } from './browser/settings-form.tsx';
export { ConfigField } from './browser/config-field.tsx';
export { trapTab } from './browser/dialog.ts';
export { Modal } from './browser/modal.tsx';
export { CodeBlock, DiffBlock, type DiffPart, type CodeLabels } from './browser/code.tsx';
export { DisclosureRow } from './browser/disclosure-row.tsx';
export { Switch } from './browser/switch.tsx';
export { FileTypeIcon, fileTypeIcon } from './browser/file-type-icon.tsx';
export { ChoiceField } from './browser/choice-field.tsx';
export { useListbox, Menu, MenuSurface, MenuItemButton, MenuGroup } from './browser/menu-view.tsx';
export { StateDot, type StateDotState } from './browser/state-dot.tsx';
export { PathLabel } from './browser/path-label.tsx';
export { useClipboardCopy } from './browser/use-clipboard-copy.ts';
export {
  MarkdownText,
  useMarkdownLabels,
  type MarkdownLabels,
  type MarkdownLinkPath,
} from './browser/markdown-text.tsx';
export { Input } from './browser/input.tsx';
export { Checkbox } from './browser/checkbox.tsx';
export { TextShimmer } from './browser/text-shimmer.tsx';
export { UserMessageBubble } from './browser/user-message-bubble.tsx';
export { UserTextRun, ReferenceChip } from './browser/user-text.tsx';
export { ImagePreview } from './browser/image-preview.tsx';
export { Tooltip } from './browser/tooltip.tsx';
export { Tag } from './browser/tag.tsx';
export { SegmentedControl } from './browser/segmented-control.tsx';
