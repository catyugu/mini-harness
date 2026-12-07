export function status(text: string, kind: 'status' | 'alert' = 'status') {
  const node = document.createElement('p');
  node.className = kind === 'alert' ? 'hint form-error' : 'hint';
  node.setAttribute('role', kind);
  node.textContent = text;
  return node;
}
