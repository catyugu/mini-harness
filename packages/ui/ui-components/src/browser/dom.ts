export function fromMarkup<T extends HTMLElement = HTMLElement>(markup: string): T {
  const template = document.createElement('template');
  template.innerHTML = markup.trim();
  return template.content.firstElementChild as T;
}

/** Assert that a node declared by a component's own static markup actually exists. */
export function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('Required UI element is missing');
  return value;
}

export function scopedElements(root: HTMLElement) {
  function element<K extends keyof HTMLElementTagNameMap = 'div'>(id: string): HTMLElementTagNameMap[K] {
    return (root.id === id ? root : root.querySelector('#' + id)) as HTMLElementTagNameMap[K];
  }
  return { element, value: (id: string) => element<'input'>(id).value.trim() };
}
