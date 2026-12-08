import { button } from './button.ts';
import { icon } from './icons.ts';
import { bindPopover } from './popover.ts';

let nextChoiceList = 0;

export function choicePicker<T>(
  label: string,
  onSelect: (value: T) => void,
  signal: AbortSignal,
  renderTrigger: (trigger: HTMLButtonElement, value: T | undefined, text: string) => void = (
    trigger,
    _value,
    text,
  ) => trigger.replaceChildren(text, icon('chevron')),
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
  });
  const open = () => panel.matches(':popover-open');
  let options: HTMLButtonElement[] = [];
  let selected = -1;
  function showChoices() {
    if (open()) return;
    show();
    options[Math.max(0, selected)]?.focus();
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
    update(choices: readonly { value: T; label: string }[], value: T | undefined) {
      node.hidden = !choices.length;
      trigger.disabled = value === undefined;
      if ((node.hidden || trigger.disabled) && open()) panel.hidePopover();
      selected = choices.findIndex((choice) => choice.value === value);
      const text = value === undefined ? 'Unavailable' : (choices[selected]?.label ?? label);
      renderTrigger(trigger, value, text);
      trigger.title = label + ': ' + text;
      trigger.setAttribute('aria-label', trigger.title);
      options = choices.map((choice, index) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.tabIndex = -1;
        option.className = 'ui-option';
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(index === selected));
        option.textContent = choice.label;
        option.onclick = () => {
          panel.hidePopover();
          onSelect(choice.value);
          trigger.focus({ preventScroll: true });
        };
        return option;
      });
      panel.replaceChildren(...options);
      if (open()) options[Math.max(0, selected)]?.focus();
    },
  };
}
