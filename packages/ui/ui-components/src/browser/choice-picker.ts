import { button } from './button.ts';
import { icon } from './icons.ts';
import { bindPopover, type FloatingOptions } from './popover.ts';

let nextChoiceList = 0;

export function choicePicker<T>(
  label: string,
  onSelect: (value: T) => void | Promise<void>,
  signal: AbortSignal,
  floating: FloatingOptions = {},
) {
  const node = document.createElement('div');
  node.className = 'ui-row';
  node.hidden = true;
  const trigger = button(label, 'quiet');
  trigger.classList.add('ui-choice-trigger');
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
    ...floating,
  });
  const open = () => panel.matches(':popover-open');
  let options: HTMLButtonElement[] = [];
  let selected = -1;
  let selecting = false;
  function showChoices() {
    if (open()) return;
    show();
    (options[selected]?.disabled ? options.find((option) => !option.disabled) : options[Math.max(0, selected)])?.focus();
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
    const enabled = options.filter((option) => !option.disabled);
    const index = enabled.findIndex((option) => option === document.activeElement);
    const last = enabled.length - 1;
    let next: number;
    if (event.key === 'ArrowDown') next = (index + 1) % enabled.length;
    else if (event.key === 'ArrowUp') next = index <= 0 ? last : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else return;
    event.preventDefault();
    enabled[next]?.focus();
  };
  return {
    node,
    trigger,
    update(choices: readonly { value: T; label: string; description?: string; disabled?: boolean }[], value: T | undefined) {
      node.hidden = !choices.length;
      selected = choices.findIndex((choice) => choice.value === value);
      trigger.disabled = selecting || selected < 0;
      if ((node.hidden || trigger.disabled) && open()) panel.hidePopover();
      const text = choices[selected]?.label ?? 'Unavailable';
      trigger.replaceChildren(text, icon('chevron'));
      trigger.title = label + ': ' + text;
      trigger.setAttribute('aria-label', trigger.title);
      options = choices.map((choice, index) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.tabIndex = -1;
        option.className = 'ui-option';
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(index === selected));
        option.disabled = choice.disabled === true;
        if (choice.description) {
          const name = document.createElement('strong');
          name.textContent = choice.label;
          const details = document.createElement('small');
          details.textContent = choice.description;
          option.append(name, details);
        } else {
          option.textContent = choice.label;
        }
        option.onclick = async () => {
          panel.hidePopover();
          trigger.focus({ preventScroll: true });
          if (index === selected) return;
          selecting = true;
          trigger.disabled = true;
          try {
            await onSelect(choice.value);
          } finally {
            selecting = false;
            trigger.disabled = selected < 0;
          }
        };
        return option;
      });
      panel.replaceChildren(...options);
      if (open()) options[Math.max(0, selected)]?.focus();
    },
  };
}
