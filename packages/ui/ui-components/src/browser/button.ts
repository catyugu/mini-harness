import { icon } from './icons.ts';

export function button(label: string, variant: 'primary' | 'secondary' | 'quiet' | 'danger' = 'secondary') {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'ui-button';
  node.dataset.variant = variant;
  node.textContent = label;
  return node;
}

export const actionFeedbackMs = 1500;

export function iconButton(label: string, name: Parameters<typeof icon>[0], className?: string) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className ? 'icon-button ' + className : 'icon-button';
  setIconButtonContent(node, label, name);
  return node;
}

export function setIconButtonContent(
  node: HTMLButtonElement,
  label: string,
  name: Parameters<typeof icon>[0],
) {
  node.setAttribute('aria-label', label);
  node.title = label;
  node.replaceChildren(icon(name));
}
