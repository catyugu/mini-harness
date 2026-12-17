/** A path is interpreted against the same workspace and optional session on every hop. */
export interface WorkspaceFileScope {
  workspaceId: string;
  sessionId?: string | undefined;
}
export const workspaceLinkGuidance = {
  id: 'workspace-file-links',
  render: () =>
    'When referring to existing or generated workspace files in your responses, use Markdown links with workspace-relative paths as destinations and concise filenames or descriptive labels. ' +
    'Enclose destinations containing spaces in angle brackets. Percent-encode URL special characters in filenames, such as # as %23 and % as %25. ' +
    'Do not replace paths inside code blocks or commands with links.',
};
