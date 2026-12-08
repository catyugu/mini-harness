import { Service, type Context } from 'mini-harness/cordis';
import { attachmentLimits, decodedSize, imageMimeType } from '@mini-harness/input/attachment';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { Attachment } from '@mini-harness/input/message';
import type { RunSubmission, RevisionTarget } from '@mini-harness/conversation-execution/api';
import { readFailedInput } from '../execution-client.ts';
import { isRunning } from '@mini-harness/conversation-execution/stream';
import type {
  Completer,
  ComposerCommand,
  ComposerDraft,
  ComposerModel,
  DraftAttachment,
} from '../composer-api.ts';

interface DraftContent {
  text: string;
  attachments: readonly (DraftAttachment & { readonly originalIndex: number | null })[];
  options: Readonly<ModelOptions>;
  loading: number;
}

interface Draft {
  id: number;
  content: Readonly<DraftContent>;
  cursor: { start: number; end: number };
  failedRun: string | undefined;
  attachmentError: string;
  submissionError: string;
}

interface EditDraft extends Draft {
  revision: Readonly<RevisionTarget & { imageCount: number; missingAttachments: readonly string[] }>;
}

interface Drafts {
  input: Draft;
  edit: EditDraft | undefined;
  submitting: boolean;
}

export function createComposerModel(ctx: Context): ComposerModel {
  const signal = ctx.fiber.signal;
  const { miniSelection: selection, miniRunProjection: runs, miniSessions: sessions } = ctx;
  const commands = new Map<string, ComposerCommand>(),
    completions = new Map<string, Completer>([['/', completeCommands]]);
  let nextAttachment = 0;
  let nextDraft = 0;
  const identify = (file: Attachment & { originalIndex?: number }) =>
    Object.freeze({ ...file, originalIndex: file.originalIndex ?? null, key: ++nextAttachment });
  const blank = (content: Partial<DraftContent> = {}): Draft => ({
    id: ++nextDraft,
    failedRun: undefined,
    cursor: { start: content.text?.length ?? 0, end: content.text?.length ?? 0 },
    attachmentError: '',
    submissionError: '',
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
      entry = { input: blank(), edit: undefined, submitting: false };
      drafts.set(key, entry);
    }
    return entry;
  }
  const entry = () => entryFor(key());
  const draft = () => entry().edit ?? entry().input;
  const busy = (owner: Drafts) =>
    runs.get().history.state === 'loading' || runs.get().mutating || owner.submitting;
  let pendingEdit: { controller: AbortController; leafId: string | null } | undefined;
  runs.subscribe(() => {
    if (pendingEdit && pendingEdit.leafId !== runs.get().history.data?.leafId) pendingEdit.controller.abort();
  }, signal);
  function readDraft(): ComposerDraft {
    const { input, edit, submitting } = entry();
    const current = edit ?? input;
    return Object.freeze({
      id: current.id,
      ...current.content,
      revision: edit?.revision,
      loading: current.content.loading > 0,
      awaitingAcceptance: submitting,
      attachmentError: current.attachmentError,
      submissionError: current.submissionError,
    });
  }
  let snapshot = readDraft();
  function change(focus = false) {
    snapshot = readDraft();
    void ctx.parallel('composer/changed').catch((error) => ctx.logger.error(error));
    if (focus) ctx.emit('composer/focus');
  }
  function edit(current: Draft, patch: Partial<DraftContent>, focus = false) {
    current.content = { ...current.content, ...patch };
    current.failedRun = undefined;
    current.submissionError = '';
    if (current === draft()) change(focus);
  }
  ctx.on('selection/changed', () => change());
  sessions.subscribe(() => {
    for (const id of drafts.keys()) {
      if (!id.startsWith('workspace:') && !sessions.find(id)) drafts.delete(id);
    }
  }, signal);
  function clearAccepted(owner: Drafts, current: Draft, submitted: Readonly<DraftContent>) {
    if (current.content !== submitted) return;
    if (owner.edit === current) owner.edit = undefined;
    else if (owner.input === current) owner.input = blank();
  }

  function submission(input: RunSubmission, options: ModelOptions): RunSubmission {
    const mode = ctx.bail('composer/delivery') ?? input.mode;
    return { ...input, ...options, ...(mode === undefined ? {} : { mode }) };
  }

  async function sendMessage(owner: Drafts, input: RunSubmission): Promise<string | undefined> {
    let id = selection.activeConversation;
    const visit = selection.signal;
    const workspace = selection.selectedWorkspace;
    const { run, history } = runs.get();
    if (id && history.state !== 'ready') return 'Conversation history is unavailable.';
    const target = run && isRunning(run) ? { runId: run.id } : { leafId: history.data?.leafId ?? null };
    const reason = ctx.bail('composer/before-send', input);
    if (reason !== undefined) return reason;
    if (!id) {
      if (!workspace) return 'Add a workspace before starting a conversation.';
      const origin = 'workspace:' + workspace;
      const options: Record<string, unknown> = Object.create(null);
      ctx.emit('conversation/draft-options', workspace, options);
      id = (await sessions.create(workspace, options)).id;
      void ctx.parallel('conversation/created', workspace, options).catch((error) => ctx.logger.error(error));
      drafts.set(id, owner);
      drafts.delete(origin);
      if (!visit.aborted) selection.selectConversation(id);
      else if (key() === origin) change();
    }
    const accepted = await runs.submit(id, { ...input, target });
    if (typeof accepted === 'string') return accepted;
  }

  async function withSubmission(owner: Drafts, current: Draft, work: () => Promise<string | undefined>) {
    const submitted = current.content;
    const reject = (reason: string) => {
      if (submitted === current.content) current.submissionError = reason;
    };
    current.submissionError = '';
    owner.submitting = true;
    change();
    try {
      const reason = await work();
      if (reason !== undefined) reject(reason);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        reject(error instanceof Error ? error.message : String(error));
    } finally {
      owner.submitting = false;
      if (entry() === owner) change();
    }
  }

  const names = (command: ComposerCommand) => [command.name, ...(command.aliases ?? [])];
  function exactCommand(current = draft()) {
    const name = /^\/([\w:-]+)$/.exec(current.content.text.trim())?.[1];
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
          id: command.name,
          kind: 'command',
          label: '/' + command.name,
          group: command.group ?? 'Plugin',
          description: command.description,
          run(action) {
            if (signal.aborted) return;
            if (command.run && action === 'choose') {
              replace('');
              void execute(command.run);
            } else {
              replace('/' + command.name, action === 'complete' ? 'complete' : undefined);
            }
          },
        })),
    );
  }

  async function send() {
    const owner = entry();
    const current = owner.edit ?? owner.input;
    const command = exactCommand(current);
    if (command?.run) {
      current.cursor = { start: 0, end: 0 };
      edit(current, { text: '' }, true);
      return execute(command.run);
    }
    const submitted = current.content;
    if (busy(owner) || submitted.loading) return;
    pendingEdit?.controller.abort();
    const revision = owner.edit?.revision;
    const { text } = submitted;
    const attachments = submitted.attachments
      .filter(({ originalIndex }) => originalIndex === null)
      .map(({ name, mimeType, data }) => ({ name, mimeType, data }));
    const originalImages = submitted.attachments.flatMap(({ originalIndex }) =>
      originalIndex === null ? [] : [originalIndex],
    );
    const removedImages = revision
      ? Array.from({ length: revision.imageCount }, (_, index) => index).filter(
          (index) => !originalImages.includes(index),
        )
      : [];
    if (!text.trim() && !attachments.length && (revision?.imageCount ?? 0) === removedImages.length) return;
    await withSubmission(owner, current, async () => {
      const input = submission({ message: text, attachments }, submitted.options);
      if (!revision) {
        const issue = await sendMessage(owner, input);
        if (issue !== undefined) return issue;
        clearAccepted(owner, current, submitted);
        return;
      }
      const id = selection.activeConversation;
      const { history, run } = runs.get();
      if (isRunning(run)) return 'Wait for the current operation to finish.';
      if (!id || history.state !== 'ready' || history.data.leafId !== revision.expectedLeafId)
        return 'History changed; copy your edits or cancel editing.';
      const issue = ctx.bail('composer/before-send', input);
      if (issue !== undefined) return issue;
      const result = await runs.revise(id, {
        ...input,
        sourceEntryId: revision.sourceEntryId,
        expectedLeafId: revision.expectedLeafId,
        removedImages,
      });
      if (typeof result === 'string') return result;
      if (result.inputEntryId !== null) clearAccepted(owner, current, submitted);
      else if (submitted === current.content && result.state === 'failed') current.failedRun = result.id;
    });
  }

  return {
    draft: () => snapshot,
    subscribe: (listener) => ctx.on('composer/changed', listener),
    setOptions(options) {
      const current = draft();
      current.content = { ...current.content, options: Object.freeze(structuredClone(options)) };
      current.submissionError = '';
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
      const position = current.cursor;
      const before = value.slice(0, position.start);
      if (text.startsWith('/') && /\S$/.test(before)) text = ' ' + text;
      const cursor = before.length + text.length;
      current.cursor = { start: cursor, end: cursor };
      edit(current, { text: before + text + value.slice(position.end) }, true);
    },
    cursor() {
      const current = draft();
      return current.cursor.start;
    },
    async addFiles(incoming) {
      if (!incoming.length) return;
      const current = draft();
      if (
        current.content.attachments.length + current.content.loading + incoming.length >
        attachmentLimits.count
      ) {
        current.attachmentError = 'Attach at most eight files';
        change();
        return;
      }
      const issue = incoming.some((file) => file.size > attachmentLimits.fileBytes)
        ? 'Files: up to 6 MiB each'
        : undefined;
      if (issue) {
        current.attachmentError = issue;
        change();
        return;
      }
      current.attachmentError = '';
      edit(current, { loading: current.content.loading + incoming.length });
      try {
        const added = await Promise.all(
          incoming.map(async (file) => {
            const data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                const value = String(reader.result);
                resolve(value.slice(value.indexOf(',') + 1));
              };
              reader.onerror = () => reject(new Error('Could not read ' + file.name));
              reader.readAsDataURL(file);
            });
            signal.throwIfAborted();
            return identify({ name: file.name, mimeType: file.type || 'application/octet-stream', data });
          }),
        );
        const attachments = [...current.content.attachments, ...added];
        if (
          attachments.reduce((total, file) => total + decodedSize(file.data), 0) > attachmentLimits.totalBytes
        ) {
          current.attachmentError = 'Attachments exceed 12 MiB per message';
          return;
        }
        current.content = { ...current.content, attachments: Object.freeze(attachments) };
        current.submissionError = '';
      } catch (error) {
        current.attachmentError = error instanceof Error ? error.message : String(error);
      } finally {
        current.content = { ...current.content, loading: current.content.loading - incoming.length };
        if (!signal.aborted && current === draft()) change();
      }
    },
    removeAttachment(index) {
      const current = draft();
      const { attachments } = current.content;
      if (Number.isInteger(index) && index >= 0 && index < attachments.length) {
        current.attachmentError = '';
        edit(current, { attachments: Object.freeze(attachments.filter((_, i) => i !== index)) });
      }
    },
    cancelEdit() {
      pendingEdit?.controller.abort();
      entry().edit = undefined;
      change(true);
    },
    async beginEdit({ sessionId, message, text, expectedLeafId }, caller) {
      if (selection.activeConversation !== sessionId) return;
      const owner = entry();
      function canEdit() {
        const reason =
          runs.running() || busy(owner)
            ? 'Wait for the current operation to finish.'
            : runs.get().history.data?.leafId !== expectedLeafId
              ? 'Conversation changed; refresh before editing.'
              : '';
        if (reason) ctx.emit('conversation/feedback', new Error(reason));
        return !reason;
      }
      if (!canEdit()) return;
      pendingEdit?.controller.abort();
      const controller = new AbortController();
      pendingEdit = { controller, leafId: expectedLeafId };
      const request = AbortSignal.any([signal, caller, selection.signal, controller.signal]);
      try {
        const missingAttachments: string[] = [];
        let imageCount = 0;
        const attachments = await Promise.all(
          message.attachments.flatMap(({ id, data, name, mimeType }) => {
            if (imageMimeType.test(mimeType)) {
              return data ? [Promise.resolve({ name, mimeType, data, originalIndex: imageCount++ })] : [];
            }
            if (id)
              return [
                sessions.readAttachment(sessionId, id, request).then((data) => ({ name, mimeType, data })),
              ];
            missingAttachments.push(name);
            return [];
          }),
        );
        if (request.aborted) return;
        if (!canEdit()) return;
        owner.edit = {
          ...blank({ text, attachments: Object.freeze(attachments.map(identify)) }),
          revision: Object.freeze({
            sourceEntryId: message.id,
            expectedLeafId,
            imageCount,
            missingAttachments: Object.freeze(missingAttachments),
          }),
        };
        change(true);
      } catch (error) {
        if (!request.aborted) throw error;
      } finally {
        if (pendingEdit?.controller === controller) pendingEdit = undefined;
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
      const id = selection.activeConversation;
      const {
        run,
        history: { data: history },
      } = runs.get();
      const owner = entry();
      if (!id || !history || run?.state !== 'failed' || busy(owner)) return;
      const current = draft();
      if (current.failedRun === run.id) return send();
      if (!run.retryable) return;
      const visit = selection.signal;
      const submitted = current.content;
      await withSubmission(owner, current, async () => {
        const input = await readFailedInput(ctx, id, run.id, visit);
        if (visit.aborted) return;
        const state = runs.get();
        if (state.mutating || state.history.data?.leafId !== history.leafId || state.run?.id !== run.id)
          return;
        if (!input) return 'This run did not accept a message. Check the draft and send it again.';
        const { missing, ...retryInput } = input;
        if (missing.length) {
          if (submitted !== current.content) return;
          if (current === draft() && !submitted.text && !submitted.attachments.length && !owner.edit) {
            edit(
              current,
              {
                text: retryInput.message,
                attachments: Object.freeze(retryInput.attachments.map(identify)),
                options: Object.freeze({
                  ...(retryInput.model === undefined ? {} : { model: retryInput.model }),
                  ...(retryInput.thinkingLevel === undefined
                    ? {}
                    : { thinkingLevel: retryInput.thinkingLevel }),
                  ...submitted.options,
                }),
              },
              true,
            );
          }
          current.submissionError = 'Reattach ' + missing.join(', ') + ' before sending this message again.';
          return;
        }
        return sendMessage(owner, submission(retryInput, current.content.options));
      });
    },
  };
}
