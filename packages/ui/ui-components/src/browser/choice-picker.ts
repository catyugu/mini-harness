import { button } from './button.ts';
import { icon } from './icons.ts';
import { bindPopover, type FloatingOptions } from './popover.ts';

interface Choice<T> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

let nextChoiceList = 0;

export function choicePicker<T>(
  label: string,
  onSelect: (value: T) => void,
  signal: AbortSignal,
  { trigger: customTrigger, ...placement }: FloatingOptions & { trigger?: HTMLButtonElement } = {},
) {
  const node = document.createElement('div');
  node.className = 'ui-row';
  node.hidden = true;
  const trigger = customTrigger ?? button(label, 'quiet');
  if (!customTrigger) trigger.classList.add('ui-choice-trigger');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  const panel = document.createElement('div');
  panel.id = 'ui-choice-list-' + ++nextChoiceList;
  panel.className = 'ui-popover ui-choice-list';
  panel.setAttribute('popover', 'auto');
  panel.setAttribute('role', 'listbox');
  panel.setAttribute('aria-label', label);
  trigger.setAttribute('aria-controls', panel.id);
  node.append(trigger, panel);
  const show = bindPopover(trigger, panel, signal, {
    width: 180,
    maxHeight: 320,
    align: 'end',
    prefer: 'above',
    ...placement,
  });
  const open = () => panel.matches(':popover-open');
  let options: HTMLButtonElement[] = [];
  let selected = -1;
  function showChoices() {
    if (open()) return;
    show();
    (options[selected]?.disabled
      ? options.find((option) => !option.disabled)
      : (options[selected] ?? options[0])
    )?.focus();
  }
  trigger.onclick = () => {
    if (open()) panel.hidePopover();
    else showChoices();
  };
  trigger.onkeydown = (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    showChoices();
  };
  panel.onkeydown = (event) => {
    const index = options.findIndex((option) => option === document.activeElement);
    const last = options.length - 1;
    let next: number;
    if (event.key === 'ArrowDown') next = (index + 1) % options.length;
    else if (event.key === 'ArrowUp') next = index <= 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;
    event.preventDefault();
    options[next]?.focus();
  };
  return {
    node,
    update(choices: readonly Choice<T>[], value: T | undefined) {
      node.hidden = !choices.length;
      trigger.disabled = value === undefined;
      if ((node.hidden || trigger.disabled) && open()) panel.hidePopover();
      selected = choices.findIndex((choice) => choice.value === value);
      const text = value === undefined ? 'Unavailable' : (choices[selected]?.label ?? label);
      if (!customTrigger) trigger.replaceChildren(text, icon('chevron'));
      trigger.title = label + ': ' + text;
      trigger.setAttribute('aria-label', trigger.title);
      options = choices.map((choice, index) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.tabIndex = -1;
        option.className = 'ui-option';
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(index === selected));
        option.disabled = choice.disabled ?? false;
        if (choice.description) {
          option.classList.add('ui-choice-detail');
          const title = document.createElement('strong');
          title.textContent = choice.label;
          const description = document.createElement('small');
          description.textContent = choice.description;
          option.append(title, description);
        } else option.textContent = choice.label;
        option.onclick = () => {
          panel.hidePopover();
          onSelect(choice.value);
          trigger.focus({ preventScroll: true });
        };
        return option;
      });
      panel.replaceChildren(...options);
      if (open())
        (options[selected]?.disabled
          ? options.find((option) => !option.disabled)
          : (options[selected] ?? options[0])
        )?.focus();
    },
  };
}
