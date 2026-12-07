import { icon } from './icons.ts';

/** Build a disclosure for a bounded pane list. The caller owns the title and body. */
export function disclosurePane(title: HTMLElement, body: HTMLElement) {
  const pane = document.createElement('details');
  pane.className = 'ui-card ui-disclosure ui-pane';
  const summary = document.createElement('summary');
  summary.append(icon('chevron'), title);
  pane.append(summary, body);
  return pane;
}

/** A compact, neutral timeline row. Its content and actions belong to the caller. */
export function recordRow(title: string | HTMLElement, body: HTMLElement, trailing: HTMLElement[] = []) {
  const details = document.createElement('details');
  details.className = 'ui-record ui-disclosure';
  const summary = document.createElement('summary');
  const label = typeof title === 'string' ? document.createElement('span') : title;
  if (typeof title === 'string') label.textContent = title;
  label.classList.add('ui-record-label');
  body.classList.add('ui-record-body');
  summary.append(icon('chevron'), label, ...trailing);
  details.append(summary, body);
  return details;
}
