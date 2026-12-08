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
  content: Readonly<DraftContent>;
  cursor: { start: number; end: number };
  failedRun?: string;
  attachmentError: string;
  submissionError: string;
}

interface EditDraft extends Draft {
  revision: Readonly<RevisionTarget & { imageCount: number; missingAttachments: readonly string[] }>;
}

interface Drafts {
  input: Draft;
  edit?: EditDraft;
  submitting?: true;
}

export function createComposerModel(ctx: Context): ComposerModel {
  const signal = ctx.fiber.signal;
  const { miniSelection: selection, miniRunProjection: runs, miniSessions: sessions } = ctx;
  const commands = new Map<string, ComposerCommand>(),
    completions = new Map<string, Completer>([['/', completeCommands]]);
  let nextAttachment = 0;
  const identify = (file: Attachment & { originalIndex?: number }) =>
    Object.freeze({ ...file, originalIndex: file.originalIndex ?? null, key: ++nextAttachment });
  const blank = (content: Partial<DraftContent> = {}): Draft => ({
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
      entry = { input: blank() };
      drafts.set(key, entry);
    }
    return entry;
  }
  const entry = () => entryFor(key());
  const draft = () => entry().edit ?? entry().input;
  const busy = () => runs.get().history.state === 'loading' || runs.get().mutating || entry().submitting;
  let pendingEdit: { controller: AbortController; leafId: string | null } | undefined;
  runs.subscribe(() => {
    if (pendingEdit && pendingEdit.leafId !== runs.get().history.data?.leafId) pendingEdit.controller.abort();
  }, signal);
  function readDraft(): ComposerDraft {
    const { input, edit, submitting } = entry();
    const current = edit ?? input;
    return Object.freeze({
      ...current.content,
      ...(edit ? { revision: edit.revision } : {}),
      loading: current.content.loading > 0,
      awaitingAcceptance: Boolean(submitting),
      attachmentError: current.attachmentError,
      submissionError: current.submissionError,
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
    if (current.content === submitted) {
      if (owner.edit === current) delete owner.edit;
      else if (owner.input === current) owner.input = blank();
    }
    if (entry() === owner) change();
  }
  async function submit(
    input: RunSubmission,
    options: ModelOptions,
    revision?: RevisionTarget & { removedImages: number[] },
  ) {
    let id = selection.activeConversation;
    const visit = selection.signal;
    const workspace = selection.selectedWorkspace;
    const {
      run,
      history: { data: history },
    } = runs.get();
    if (revision && isRunning(run)) return { rejected: 'Wait for the current operation to finish.' };
    if (revision && history?.leafId !== revision.expectedLeafId)
      return { rejected: 'History changed; copy your edits or cancel editing.' };
    if (id && !history) return { rejected: 'Conversation history is unavailable.' };
    const target = run && isRunning(run) ? { runId: run.id } : { leafId: history?.leafId ?? null };
    const mode = ctx.bail('composer/delivery') ?? input.mode;
    input = { ...input, ...options, ...(mode === undefined ? {} : { mode }) };
    const reason = ctx.bail('composer/before-send', input);
    if (reason !== undefined) return { rejected: reason };
    if (!id) {
      if (!workspace) return { rejected: 'Add a workspace before starting a conversation.' };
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
    if (revision) return runs.revise(id, { ...input, ...revision });
    await runs.submit(id, { ...input, target });
  }

  async function withSubmission(owner: Drafts, current: Draft, work: () => Promise<void>) {
    const submitted = current.content;
    current.submissionError = '';
    owner.submitting = true;
    change();
    try {
      await work();
    } catch (error) {
      if (submitted === current.content && !(error instanceof DOMException && error.name === 'AbortError'))
        current.submissionError = error instanceof Error ? error.message : String(error);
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
          id: command.name,
          kind: 'command',
          label: '/' + command.name,
          group: command.group ?? 'Plugin',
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
    const input = { message: text, attachments };
    await withSubmission(owner, current, async () => {
      const run = await submit(
        input,
        submitted.options,
        revision && {
          sourceEntryId: revision.sourceEntryId,
          expectedLeafId: revision.expectedLeafId,
          removedImages,
        },
      );
      if (run && 'rejected' in run) {
        if (submitted === current.content) current.submissionError = run.rejected;
      } else if (!run || run.inputEntryId !== null) clearAccepted(owner, current, submitted);
      else if (submitted === current.content && run.state === 'failed') current.failedRun = run.id;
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
      delete entry().edit;
      change(true);
    },
    async beginEdit({ sessionId, message, text, expectedLeafId }, caller) {
      if (selection.activeConversation !== sessionId) return;
      function canEdit() {
        const reason =
          runs.running() || busy()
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
        entry().edit = {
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
      if (!id || !history || run?.state !== 'failed' || busy()) return;
      const owner = entry();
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
        if (!input) {
          current.submissionError = 'This run did not accept a message. Check the draft and send it again.';
          return;
        }
        const { missing, ...submission } = input;
        if (missing.length) {
          if (submitted !== current.content) return;
          if (current === draft() && !submitted.text && !submitted.attachments.length && !owner.edit) {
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
          current.submissionError = 'Reattach ' + missing.join(', ') + ' before sending this message again.';
          return;
        }
        const result = await submit(submission, current.content.options);
        if (result && 'rejected' in result && submitted === current.content)
          current.submissionError = result.rejected;
      });
    },
  };
}
