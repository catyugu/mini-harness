import type { WorkspacesData } from '@mini-harness/workspaces/client';
import type { ClientSessions } from '@mini-harness/client-sessions/client';
import type { SelectionPort } from '@mini-harness/session-selection/client';
import { hasPluginTask } from '@mini-harness/conversation-stream';
import { Service, type Context } from '@mini-harness/cordis';
import type { ModelOptions } from '@mini-harness/llm';
import type { RevisionTarget, DraftSubmission } from '@mini-harness/conversation-submission';
import { RemoteError } from '@mini-harness/transport/client';
import type { Completer, ComposerCommand, ComposerDraft, ComposerModel } from './client.ts';

interface DraftContent {
  text: string;
  options: Readonly<ModelOptions>;
  revision?: Readonly<RevisionTarget>;
}

interface Draft {
  content: Readonly<DraftContent>;
  cursor?: { start: number; end: number };
  readonly draftId: string;
  messageId?: string;
  required?: string[];
  submissionError?: unknown;
}

interface Drafts {
  input: Draft;
  edit?: Draft;
  submitting?: true;
}

const errors = {
  workspaceRequired: {
    en: 'Add a workspace before starting a conversation.',
    zh: '请先添加工作区，再开始对话。',
  },
  unavailablePart: {
    en: 'Enable the original message content provider before editing or sending.',
    zh: '请先启用原消息对应的内容插件，再编辑或发送。',
  },
  waitOperation: { en: 'Wait for the current operation to finish.', zh: '请等待当前操作完成。' },
  changedBeforeEdit: {
    en: 'Conversation changed; refresh before editing.',
    zh: '对话已变化，请刷新后再编辑。',
  },
  submissionChanged: {
    en: 'The earlier message was accepted. These edits were not sent. Start a new draft to send them separately.',
    zh: '先前的消息已被接受。本次修改未发送；如需单独发送，请另开草稿。',
  },
};

function inputError(key: keyof typeof errors) {
  return Object.assign(new Error(errors[key].en), errors[key]);
}

function createComposerModel(
  ctx: Pick<Context, 'fiber' | 'bail' | 'parallel' | 'logger' | 'emit' | 'on' | 'effect'> & {
    miniSelection: SelectionPort;
    miniSessions: ClientSessions;
    miniWorkspaces: Pick<WorkspacesData, 'find' | 'subscribe'>;
  },
): ComposerModel {
  const { miniSelection: selection, miniSessions: sessions, miniWorkspaces: workspaces } = ctx;
  const signal = ctx.fiber.signal;
  const selected = selection.current;
  const commands = new Map<string, ComposerCommand>(),
    completions = new Map<string, Completer>([['/', completeCommands]]);
  const blank = (content: Partial<DraftContent> = {}): Draft => ({
    draftId: crypto.randomUUID(),
    content: {
      options: Object.freeze({}),
      text: '',
      ...content,
    },
  });
  const drafts = new Map<string, Drafts>();
  const key = () => selection.activeConversation ?? 'workspace:' + selection.selectedWorkspace;
  function entryFor(key: string) {
    let entry = drafts.get(key);
    if (!entry) {
      entry = { input: blank() };
      drafts.set(key, entry);
    }
    return entry;
  }
  const entry = () => entryFor(key());
  const draft = () => entry().edit ?? entry().input;
  const busy = () => {
    const current = selected.getSnapshot();
    return Boolean(current && !current.data) || current?.operation || entry().submitting;
  };
  let pendingEdit: AbortController | undefined;
  function readDraft(): ComposerDraft {
    const current = draft();
    const { draftId } = current;
    const sessionId = selection.activeConversation;
    const workspaceId =
      (sessionId ? sessions.find(sessionId)?.workspaceId : selection.selectedWorkspace) ?? null;
    return Object.freeze({
      ...current.content,
      draftId,
      workspaceId,
      ...(sessionId ? { sessionId } : {}),
      blocked: Boolean(ctx.bail('composer/blocked', draftId)),
      hasInput: Boolean(current.content.text.trim() || ctx.bail('composer/has-input', draftId)),
      awaitingAcceptance: Boolean(entry().submitting),
      ...(current.submissionError === undefined ? {} : { submissionError: current.submissionError }),
    });
  }
  let snapshot = readDraft();
  function change(focus = false) {
    snapshot = readDraft();
    void ctx.parallel('composer/changed', focus).catch((error) => ctx.logger.error(error));
  }
  function edit(current: Draft, patch: Partial<DraftContent>, focus = false) {
    current.content = { ...current.content, ...patch };
    delete current.submissionError;
    if (current === draft()) change(focus);
  }
  ctx.effect(() => selection.subscribe(() => change()));
  function finish(current: Draft) {
    ctx.emit('composer/closed', current.draftId);
  }
  function prune() {
    for (const [id, owner] of drafts) {
      if (id.startsWith('workspace:') ? workspaces.find(id.slice(10)) : sessions.find(id)) continue;
      if (owner.submitting) continue;
      finish(owner.input);
      if (owner.edit) finish(owner.edit);
      drafts.delete(id);
    }
  }
  ctx.effect(() => sessions.subscribe(prune));
  ctx.effect(() => workspaces.subscribe(prune));
  function discard() {
    if (entry().submitting) return;
    pendingEdit?.abort();
    const owner = entry();
    finish(owner.edit ?? owner.input);
    if (owner.edit) delete owner.edit;
    else owner.input = blank();
    change(true);
  }
  commands.set('discard', {
    name: 'discard',
    description: { en: 'Discard this draft', zh: '丢弃当前草稿' },
    run: discard,
  });
  function clearAccepted(owner: Drafts, current: Draft, submitted: Readonly<DraftContent>) {
    finish(current);
    if (owner.edit === current) delete owner.edit;
    else if (owner.input === current)
      owner.input = blank(current.content === submitted ? {} : current.content);
    if (entry() === owner) change();
  }
  async function submit(input: DraftSubmission, source: ComposerDraft, visit: AbortSignal) {
    const { sessionId: id, workspaceId: workspace, revision } = source;
    if (id) return sessions.submit(id, input, revision);
    if (!workspace) throw inputError('workspaceRequired');
    const origin = 'workspace:' + workspace;
    const owner = entryFor(origin);
    const created = await sessions.create(workspace, input);
    drafts.set(created.id, owner);
    drafts.delete(origin);
    if (!visit.aborted) selection.selectConversation(created.id);
    else if (key() === origin) change();
  }

  async function withSubmission(owner: Drafts, current: Draft, work: () => Promise<void>) {
    const submitted = current.content;
    delete current.submissionError;
    owner.submitting = true;
    change();
    try {
      await work();
    } catch (error) {
      if (submitted === current.content && !(error instanceof DOMException && error.name === 'AbortError'))
        current.submissionError =
          error instanceof RemoteError && error.code === 'submission_changed'
            ? inputError('submissionChanged')
            : error;
    } finally {
      delete owner.submitting;
      if (entry() === owner) change();
    }
  }

  const names = (command: ComposerCommand) => [command.name, ...(command.aliases ?? [])];
  function exactCommand() {
    const name = /^\/([\w:-]+)$/.exec(draft().content.text.trim())?.[1];
    if (!name) return;
    return [...commands.values()].find((command) =>
      command.run
        ? names(command).some((key) => key.toLowerCase() === name.toLowerCase())
        : command.name === name,
    );
  }

  async function execute(run: NonNullable<ComposerCommand['run']>) {
    try {
      await run();
    } catch (error) {
      ctx.emit('conversation/feedback', error);
    }
  }

  function completeCommands({ query, signal, show, replace }: Parameters<Completer>[0]) {
    const prefix = query.toLowerCase();
    show(
      [...commands.values()]
        .filter((command) => names(command).some((key) => key.toLowerCase().startsWith(prefix)))
        .map((command) => ({
          label: '/' + command.name,
          group: command.group ?? { en: 'Plugin', zh: '插件' },
          description: command.description,
          run(complete) {
            if (signal.aborted) return;
            if (command.run && !complete) {
              if (hasPluginTask(selected.getSnapshot()?.data)) return;
              replace('');
              void execute(command.run);
            } else {
              replace('/' + command.name, complete ? 'complete' : undefined);
            }
          },
        })),
    );
  }

  async function send() {
    if (hasPluginTask(selected.getSnapshot()?.data)) return;
    const owner = entry();
    const current = owner.edit ?? owner.input;
    const command = exactCommand();
    if (command?.run) {
      current.cursor = { start: 0, end: 0 };
      edit(current, { text: '' }, true);
      return execute(command.run);
    }
    const submitted = current.content;
    const source = readDraft();
    if (busy() || source.blocked || !source.hasInput) return;
    pendingEdit?.abort();
    const visit = selection.current.signal;
    const { draftId, text } = source;
    await withSubmission(owner, current, async () => {
      const references = new Map<string, string>();
      await ctx.parallel('composer/submit', draftId, references);
      if (current.required?.some((key) => !references.has(key))) throw inputError('unavailablePart');
      await submit(
        {
          message: text,
          messageId: (current.messageId ??= crypto.randomUUID()),
          ...submitted.options,
          ...(references.size ? { references: Object.fromEntries(references) } : {}),
        },
        source,
        visit,
      );
      clearAccepted(owner, current, submitted);
    });
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => ctx.on('composer/changed', listener),
    setOptions(options) {
      edit(draft(), { options: Object.freeze(structuredClone(options)) });
    },
    setText(text, start = text.length, end = start) {
      const current = draft();
      current.cursor = { start, end };
      if (current.content.text !== text) edit(current, { text });
    },
    insert(text) {
      const current = draft();
      const value = current.content.text;
      const position = current.cursor ?? { start: value.length, end: value.length };
      const before = value.slice(0, position.start);
      if (text.startsWith('/') && /\S$/.test(before)) text = ' ' + text;
      const cursor = before.length + text.length;
      current.cursor = { start: cursor, end: cursor };
      edit(current, { text: before + text + value.slice(position.end) }, true);
    },
    cursor() {
      const current = draft();
      return current.cursor?.start ?? current.content.text.length;
    },
    refresh: () => change(),
    discard,
    cancelEdit() {
      pendingEdit?.abort();
      if (entry().edit) discard();
    },
    async beginEdit({ sessionId, message, expectedLeafId }, caller) {
      if (selection.activeConversation !== sessionId) return;
      function assertEditable() {
        if (busy()) throw inputError('waitOperation');
        if (!selected.getSnapshot()?.data?.timeline.some(({ id }) => id === message.id))
          throw inputError('changedBeforeEdit');
      }
      assertEditable();
      pendingEdit?.abort();
      const controller = new AbortController();
      pendingEdit = controller;
      const request = AbortSignal.any([signal, caller, selected.signal, controller.signal]);
      const next = blank({
        text: message.text,
        revision: Object.freeze({ sourceEntryId: message.id, expectedLeafId }),
      });
      try {
        const required = Object.keys(message.parts).filter(
          (key) => !Array.isArray(message.parts[key]) || message.parts[key].length,
        );
        next.required = required;
        const pending = new Set(required);
        await ctx.parallel(
          'composer/edit',
          next.draftId,
          { sessionId, message, expectedLeafId },
          pending,
          request,
        );
        request.throwIfAborted();
        if (pending.size) throw inputError('unavailablePart');
        assertEditable();
        const owner = entry();
        if (owner.edit) finish(owner.edit);
        owner.edit = next;
        change(true);
      } catch (error) {
        finish(next);
        if (!request.aborted) throw error;
      } finally {
        if (pendingEdit === controller) pendingEdit = undefined;
      }
    },
    isCommand: () => exactCommand() !== undefined,
    completer: (trigger) => completions.get(trigger),
    command(command) {
      return Service.caller(this).effect(() => {
        const { name } = command;
        if (!/^[a-z0-9][\w:-]*$/i.test(name) || commands.has(name))
          throw new Error('Invalid or duplicate slash command: ' + name);
        commands.set(name, command);
        ctx.emit('composer/completions-changed');
        return () => {
          commands.delete(name);
          ctx.emit('composer/completions-changed');
        };
      });
    },
    completion(trigger, complete) {
      return Service.caller(this).effect(() => {
        if (!/^[!#$%&*?@^~]$/.test(trigger) || completions.has(trigger))
          throw new Error('Invalid or duplicate completion trigger: ' + trigger);
        completions.set(trigger, complete);
        ctx.emit('composer/completions-changed');
        return () => {
          completions.delete(trigger);
          ctx.emit('composer/completions-changed');
        };
      });
    },
    send,
  };
}

export default {
  inject: ['miniSelection', 'miniSessions', 'miniWorkspaces'],
  provide: ['miniComposer'],
  apply(ctx: Context) {
    ctx.provide('miniComposer', Service.track(createComposerModel(ctx)));
  },
};
