import { Service, type Context } from 'mini-harness/cordis';
import { attachmentLimits, decodedSize } from '@mini-harness/input/attachment';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { Attachment } from '@mini-harness/input/message';
import type { RunSubmission, RevisionTarget } from '@mini-harness/conversation-execution/api';
import type { ClientSession } from '../session-data/api.ts';
import { isRunning } from '@mini-harness/conversation-execution/stream';
import { en, zh } from '../locale.ts';
import type {
  Completer,
  ComposerCommand,
  ComposerDraft,
  ComposerModel,
  DraftAttachment,
} from '../composer-api.ts';

interface DraftContent {
  text: string;
  attachments: readonly DraftAttachment[];
  options: Readonly<ModelOptions>;
  revision?: Readonly<RevisionTarget>;
  loading: number;
}

interface Draft {
  content: Readonly<DraftContent>;
  cursor?: { start: number; end: number };
  failedRun?: string;
  attachmentError?: unknown;
  submissionError?: unknown;
}

interface Drafts {
  input: Draft;
  edit?: Draft;
  submitting?: true;
}

function inputError(key: keyof typeof en, params?: Readonly<Record<string, string | number>>) {
  const interpolate = (template: string) =>
    template.replace(/\{([^{}]+)\}/g, (match, name: string) => String(params?.[name] ?? match));
  const message = { en: interpolate(en[key]), zh: interpolate(zh[key]) };
  return Object.assign(new Error(message.en), message);
}

export function createComposerModel(ctx: Context): ComposerModel {
  const signal = ctx.fiber.signal;
  const { miniSelection: selection, miniSessions: sessions } = ctx;
  let selected: ClientSession | undefined;
  function select() {
    const id = selection.activeConversation;
    selected = id ? sessions.acquire(id, AbortSignal.any([signal, selection.signal])) : undefined;
  }
  ctx.on('selection/changed', select);
  select();
  const commands = new Map<string, ComposerCommand>(),
    completions = new Map<string, Completer>([['/', completeCommands]]);
  let nextAttachment = 0;
  const identify = (file: Attachment) => Object.freeze({ ...file, key: ++nextAttachment });
  const blank = (content: Partial<DraftContent> = {}): Draft => ({
    content: {
      options: Object.freeze({}),
      text: '',
      attachments: Object.freeze([]),
      loading: 0,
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
    const current = selected?.getSnapshot();
    return current?.status === 'loading' || current?.mutating || entry().submitting;
  };
  let pendingEdit: AbortController | undefined;
  function readDraft(): ComposerDraft {
    const current = draft();
    return Object.freeze({
      ...current.content,
      loading: current.content.loading > 0,
      awaitingAcceptance: Boolean(entry().submitting),
      ...(current.attachmentError === undefined ? {} : { attachmentError: current.attachmentError }),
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
    delete current.failedRun;
    delete current.submissionError;
    if (current === draft()) change(focus);
  }
  ctx.on('selection/changed', () => change());
  ctx.effect(() =>
    sessions.subscribe(() => {
      for (const id of drafts.keys()) {
        if (!id.startsWith('workspace:') && !sessions.find(id)) drafts.delete(id);
      }
    }),
  );
  function clearAccepted(owner: Drafts, current: Draft, submitted: Readonly<DraftContent>) {
    if (current.content === submitted) {
      if (owner.edit === current) delete owner.edit;
      else if (owner.input === current) owner.input = blank();
    }
    if (entry() === owner) change();
  }
  async function submit(input: RunSubmission, options: ModelOptions, revision?: RevisionTarget) {
    let id = selection.activeConversation;
    const visit = selection.signal;
    const workspace = selection.selectedWorkspace;
    const view = selected?.getSnapshot();
    const run = view?.run;
    const history = view?.history;
    if (revision && !history?.timeline.some(({ id }) => id === revision.sourceEntryId))
      throw inputError('historyChanged');
    if (id && !history) throw inputError('historyUnavailable');
    const target = run && isRunning(run) ? { runId: run.id } : { leafId: history?.leafId ?? null };
    const mode = ctx.bail('composer/delivery') ?? input.mode;
    input = { ...input, ...options, ...(mode === undefined ? {} : { mode }) };
    const reason = ctx.bail('composer/before-send', input);
    if (reason !== undefined) throw reason;
    if (!id) {
      if (!workspace) throw inputError('workspaceRequired');
      const origin = 'workspace:' + workspace;
      const owner = entryFor(origin);
      const options: Record<string, unknown> = Object.create(null);
      ctx.emit('conversation/draft-options', workspace, options);
      id = (await sessions.create(workspace, options)).id;
      void ctx.parallel('conversation/created', workspace, options).catch((error) => ctx.logger.error(error));
      drafts.set(id, owner);
      drafts.delete(origin);
      if (!visit.aborted) {
        selection.selectConversation(id);
      } else if (key() === origin) {
        change();
      }
    }
    const operation = new AbortController();
    const session = sessions.acquire(id, AbortSignal.any([signal, operation.signal]));
    try {
      if (revision) return await session.revise({ ...input, ...revision });
      await session.submit({ ...input, target });
    } finally {
      operation.abort();
    }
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
        current.submissionError = error;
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
    const owner = entry();
    const current = owner.edit ?? owner.input;
    const command = exactCommand();
    if (command?.run) {
      current.cursor = { start: 0, end: 0 };
      edit(current, { text: '' }, true);
      return execute(command.run);
    }
    const submitted = current.content;
    if (busy() || submitted.loading) return;
    pendingEdit?.abort();
    const { revision, text } = submitted;
    const attachments = submitted.attachments.map(({ name, mimeType, data }) => ({ name, mimeType, data }));
    if (!text.trim() && !attachments.length) return;
    const input = { message: text, attachments };
    await withSubmission(owner, current, async () => {
      const run = await submit(input, submitted.options, revision);
      if (!run || run.inputEntryId !== null) clearAccepted(owner, current, submitted);
      else if (submitted === current.content && run.state === 'failed') current.failedRun = run.id;
    });
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => ctx.on('composer/changed', listener),
    setOptions(options) {
      const current = draft();
      current.content = { ...current.content, options: Object.freeze(structuredClone(options)) };
      delete current.submissionError;
      change();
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
    async addFiles(incoming) {
      if (!incoming.length) return;
      const current = draft();
      if (
        current.content.attachments.length + current.content.loading + incoming.length >
        attachmentLimits.count
      ) {
        current.attachmentError = inputError('attachmentCount');
        change();
        return;
      }
      delete current.attachmentError;
      edit(current, { loading: current.content.loading + incoming.length });
      try {
        const added = await Promise.all(
          incoming.map(async (file) => {
            if (file.size > attachmentLimits.fileBytes) throw inputError('fileSize');
            const data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                const result = reader.result;
                if (typeof result !== 'string') reject(inputError('fileReadFailed', { name: file.name }));
                else resolve(result.slice(result.indexOf(',') + 1));
              };
              reader.onerror = () => reject(inputError('fileReadFailed', { name: file.name }));
              reader.readAsDataURL(file);
            });
            signal.throwIfAborted();
            return identify({ name: file.name, mimeType: file.type || 'application/octet-stream', data });
          }),
        );
        const attachments = [...current.content.attachments, ...added];
        if (
          attachments.reduce((total, file) => total + decodedSize(file.data), 0) > attachmentLimits.totalBytes
        )
          throw inputError('attachmentSize');
        current.content = { ...current.content, attachments: Object.freeze(attachments) };
        delete current.submissionError;
      } catch (error) {
        current.attachmentError = error;
      } finally {
        current.content = { ...current.content, loading: current.content.loading - incoming.length };
        if (!signal.aborted && current === draft()) change();
      }
    },
    removeAttachment(index) {
      const current = draft();
      const { attachments } = current.content;
      if (Number.isInteger(index) && index >= 0 && index < attachments.length) {
        delete current.attachmentError;
        edit(current, { attachments: Object.freeze(attachments.filter((_, i) => i !== index)) });
      }
    },
    cancelEdit() {
      pendingEdit?.abort();
      delete entry().edit;
      change(true);
    },
    async beginEdit({ sessionId, message, expectedLeafId }, caller) {
      if (selection.activeConversation !== sessionId) return;
      function assertEditable() {
        if (busy()) throw inputError('waitOperation');
        if (!selected?.getSnapshot().history?.timeline.some(({ id }) => id === message.id))
          throw inputError('changedBeforeEdit');
      }
      assertEditable();
      pendingEdit?.abort();
      const controller = new AbortController();
      pendingEdit = controller;
      const request = AbortSignal.any([signal, caller, selection.signal, controller.signal]);
      try {
        const attachments = await Promise.all(
          message.attachments.map(async ({ id, name, mimeType }) => ({
            name,
            mimeType,
            data: await sessions.readAttachment(sessionId, id, request),
          })),
        );
        if (request.aborted) return;
        assertEditable();
        entry().edit = blank({
          text: message.text,
          attachments: Object.freeze(attachments.map(identify)),
          revision: Object.freeze({ sourceEntryId: message.id, expectedLeafId }),
        });
        change(true);
      } catch (error) {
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
    async retry() {
      const session = selected;
      if (!session) return;
      const { run, history } = session.getSnapshot();
      if (!history || run?.state !== 'failed' || busy()) return;
      const owner = entry();
      const current = draft();
      if (current.failedRun === run.id) return send();
      if (!run.retryable) return;
      const visit = selection.signal;
      const submitted = current.content;
      await withSubmission(owner, current, async () => {
        if (run.inputEntryId !== null) {
          await session.retry(run.id, history.leafId);
          return;
        }
        const input = await session.retryInput(run.id, visit);
        if (visit.aborted) return;
        const state = session.getSnapshot();
        if (state.mutating || state.history?.leafId !== history.leafId || state.run?.id !== run.id) return;
        if (!input) throw inputError('notAccepted');
        const { missing, ...submission } = input;
        if (missing.length) {
          if (submitted !== current.content) return;
          if (
            current === draft() &&
            !submitted.text &&
            !submitted.attachments.length &&
            !submitted.revision
          ) {
            edit(
              current,
              {
                text: submission.message,
                attachments: Object.freeze(submission.attachments.map(identify)),
                options: Object.freeze({
                  ...(submission.model === undefined ? {} : { model: submission.model }),
                  ...(submission.thinkingLevel === undefined
                    ? {}
                    : { thinkingLevel: submission.thinkingLevel }),
                  ...submitted.options,
                }),
              },
              true,
            );
          }
          current.submissionError = inputError('reattach', { names: missing.join(', ') });
          return;
        }
        await submit(submission, current.content.options);
      });
    },
  };
}
