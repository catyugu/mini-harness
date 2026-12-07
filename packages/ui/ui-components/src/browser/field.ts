export function field(label: string | HTMLElement, control: HTMLElement, layout?: 'compact' | 'wide') {
  const node = document.createElement(
    control instanceof HTMLInputElement ||
      control instanceof HTMLSelectElement ||
      control instanceof HTMLTextAreaElement
      ? 'label'
      : 'div',
  );
  node.className = layout ? 'ui-field ui-field-' + layout : 'ui-field';
  const caption = typeof label === 'string' ? document.createElement('span') : label;
  if (typeof label === 'string') caption.textContent = label;
  node.append(caption, control);
  return node;
}

export function toggle(label: string, checked: boolean) {
  const node = document.createElement('input');
  node.type = 'checkbox';
  node.name = label;
  node.className = 'toggle';
  node.setAttribute('role', 'switch');
  node.setAttribute('aria-label', label);
  node.checked = checked;
  return node;
}

export function saveToggle(node: HTMLInputElement, save: (checked: boolean) => Promise<boolean>) {
  let checked = node.checked;
  node.addEventListener('change', async () => {
    if (node.disabled) return;
    const next = node.checked;
    const focused = document.activeElement === node;
    node.setAttribute('aria-busy', 'true');
    node.disabled = true;
    try {
      if (await save(next)) checked = next;
    } finally {
      node.checked = checked;
      node.disabled = false;
      node.removeAttribute('aria-busy');
      if (focused && document.activeElement === document.body) node.focus({ preventScroll: true });
    }
  });
}

export function bindFormSubmit(
  form: HTMLFormElement,
  submit: HTMLButtonElement,
  action: () => Promise<unknown>,
  success: string,
): HTMLParagraphElement {
  const status = document.createElement('p');
  status.className = 'hint';
  status.setAttribute('role', 'status');
  status.hidden = true;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    status.hidden = true;
    status.textContent = '';
    status.classList.remove('form-error');
    try {
      await action();
      status.textContent = success;
    } catch (error) {
      status.classList.add('form-error');
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      status.hidden = false;
      submit.disabled = false;
    }
  };
  return status;
}
