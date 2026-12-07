import type { Context } from 'mini-harness/cordis';
import { readBranches } from '@mini-harness/conversation/browser/execution-client';
import { bindPopover, button } from '@mini-harness/ui-primitives/primitives';
import { icon } from '@mini-harness/ui-primitives/icons';

export function mountBranchPicker(ctx: Context, signal: AbortSignal) {
  const { miniSelection: selection, miniRunProjection: runs, miniSessions: sessions } = ctx;
  const node = document.createElement('div');
  const trigger = button('Branches', 'quiet');
  const panel = document.createElement('div');
  panel.className = 'ui-popover ui-choice-list';
  panel.popover = 'auto';
  panel.id = 'conversation-branch-options';
  trigger.append(icon('chevron'));
  trigger.setAttribute('aria-controls', panel.id);
  trigger.setAttribute('aria-expanded', 'false');
  node.append(trigger, panel);
  const show = bindPopover(trigger, panel, signal, { width: 220, maxHeight: 320, align: 'end' });
  const status = document.createElement('p');
  status.className = 'hint';
  status.setAttribute('role', 'status');
  const open = () => panel.matches(':popover-open');
  let request: AbortController | undefined;

  function update() {
    const id = selection.activeConversation;
    const { history, queue, status, mutation } = runs.get();
    node.hidden = !id || !history?.leafId;
    trigger.disabled =
      status === 'loading' ||
      !!mutation ||
      runs.running() ||
      queue.some(({ state }) => state === 'pending') ||
      !!sessions.find(id)?.waitingForUser;
    if ((node.hidden || trigger.disabled) && open()) panel.hidePopover();
  }

  async function load(id: string, lifetime: AbortSignal) {
    status.textContent = 'Loading branches…';
    panel.replaceChildren(status);
    const { leafId, branches } = await readBranches(id, lifetime);
    if (lifetime.aborted) return;
    const options = branches.map(({ leafId: head, summary, timestamp }, index) => {
      const item = button('Branch ' + (index + 1) + ' · ' + (summary || 'Untitled history'), 'quiet');
      item.classList.add('ui-option');
      if (timestamp) {
        const time = document.createElement('small');
        time.textContent = new Date(timestamp).toLocaleString();
        item.append(time);
      }
      if (head === leafId) item.setAttribute('aria-current', 'true');
      item.disabled = head === leafId;
      item.onclick = async () => {
        for (const option of options) option.disabled = true;
        const visit = selection.signal;
        try {
          await runs.selectBranch(id, { leafId: head, expectedLeafId: leafId });
        } catch (error) {
          if (!visit.aborted) ctx.emit('conversation/feedback', error);
        } finally {
          if (!lifetime.aborted) {
            panel.hidePopover();
            trigger.focus({ preventScroll: true });
          }
        }
      };
      return item;
    });
    panel.replaceChildren(...options);
    if (!options.length) {
      status.textContent = 'No branches';
      panel.append(status);
    }
  }

  trigger.onclick = () => {
    if (open()) return panel.hidePopover();
    const id = selection.activeConversation;
    if (!id) return;
    request?.abort();
    request = new AbortController();
    const lifetime = AbortSignal.any([signal, selection.signal, request.signal]);
    void load(id, lifetime).catch((error) => {
      if (!lifetime.aborted) status.textContent = error instanceof Error ? error.message : String(error);
    });
    show();
  };
  panel.addEventListener(
    'toggle',
    () => {
      if (!open()) request?.abort();
    },
    { signal },
  );
  selection.subscribe(() => {
    if (open()) panel.hidePopover();
    update();
  }, signal);
  runs.subscribe(['history', 'run', 'queue', 'status', 'mutation'], update, signal);
  sessions.subscribe(update, signal);
  update();
  return node;
}
