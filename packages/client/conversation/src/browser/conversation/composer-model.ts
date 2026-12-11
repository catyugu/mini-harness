import { Service, type Context } from 'mini-harness/cordis';
import { attachmentLimits, decodedSize } from '@mini-harness/input/attachment';
import type { ModelOptions } from '@mini-harness/llm/vocabulary';
import type { Attachment } from '@mini-harness/input/message';
import type { RunSubmission, RevisionTarget } from '@mini-harness/conversation/api';
import { en, zh } from '../locale.ts';
import type { ViewScope } from '@mini-harness/ui-slots/browser/api';
import type {
  Completer,
  ComposerCommand,
  ComposerCommandContext,
  ComposerDraft,
  ComposerModel,
  ComposerService,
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
  attachmentError?: unknown;
  submissionError?: unknown;
}

interface Drafts {
  input: Draft;
  edit?: Draft;
  submitting?: true;
  pendingEdit?: AbortController;
  snapshot?: ComposerDraft;
  feedback?: unknown;
}

function inputError(key: keyof typeof en, params?: Readonly<Record<string, string | number>>) {
  const interpolate = (template: string) =>
    template.replace(/\{([^{}]+)\}/g, (match, name: string) => String(params?.[name] ?? match));
  const message = { en: interpolate(en[key]), zh: interpolate(zh[key]) };
  return Object.assign(new Error(message.en), message);
}

// Private draft address shared only by the Composer owner and its identity boundaries.
export function composerIdentity(scope: ViewScope, workspaceId?: string) {
  return scope.kind === 'session' ? scope.sessionId : 'workspace:' + workspaceId;
}

export function createComposerModel(ctx: Context): ComposerService {
  const signal = ctx.fiber.signal;
  const { miniSelection: selection, miniSessions: sessions } = ctx;

  const commands = new Map<string, ComposerCommand>(),
    completions = new Map<string, Completer>();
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
  function entryFor(key: string) {
    let entry = drafts.get(key);
    if (!entry) {
      entry = { input: blank() };
      drafts.set(key, entry);
    }
    return entry;
  }
  function prune() {
    const workspaces = ctx.miniWorkspaces.getSnapshot();
    for (const id of drafts.keys()) {
      const retained = id.startsWith('workspace:')
        ? id === 'workspace:undefined' || workspaces.some((workspace) => id === 'workspace:' + workspace.id)
        : sessions.find(id);
      if (!retained) drafts.delete(id);
    }
  }
  ctx.effect(() => sessions.subscribe(prune));
  ctx.effect(() => ctx.miniWorkspaces.subscribe(prune));
  const names = (command: ComposerCommand) => [command.name, ...(command.aliases ?? [])];
  async function execute(command: ComposerCommand, invocation: ComposerCommandContext) {
    if (invocation.signal.aborted) return;
    const target = { scope: invocation.scope, workspaceId: invocation.workspaceId };
    try {
      await command.run?.(invocation);
    } catch (error) {
      if (!invocation.signal.aborted) ctx.emit('conversation/feedback', error, target);
    }
  }

  function completeCommands(
    { query, signal, show, replace }: Parameters<Completer>[0],
    invocation: ComposerCommandContext,
  ) {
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
              void execute(command, invocation);
            } else {
              replace('/' + command.name, complete ? 'complete' : undefined);
            }
          },
        })),
    );
  }

  type Target = { sessionId: string | undefined; workspaceId: string | undefined };
  function create(
    target: () => Target,
    selected: Pick<typeof sessions.current, 'getSnapshot' | 'current' | 'signal'>,
  ): ComposerModel {
    const key = () => {
      const { sessionId, workspaceId } = target();
      return composerIdentity(sessionId ? { kind: 'session', sessionId } : { kind: 'root' }, workspaceId);
    };
    const entry = () => entryFor(key());
    const draft = () => entry().edit ?? entry().input;
    function invocation(source: HTMLFormElement): ComposerCommandContext {
      const { sessionId, workspaceId } = target();
      return {
        composer: model,
        scope: sessionId ? { kind: 'session', sessionId } : { kind: 'root' },
        workspaceId,
        signal: selected.signal,
        source,
      };
    }
    const busy = () => {
      const current = selected.getSnapshot();
      return Boolean(current && !current.data) || current?.operation || entry().submitting;
    };

    function readDraft(): ComposerDraft {
      const owner = entry();
      if (owner.snapshot) return owner.snapshot;
      const current = draft();
      return (owner.snapshot = Object.freeze({
        ...current.content,
        loading: current.content.loading > 0,
        awaitingAcceptance: Boolean(entry().submitting),
        ...(current.attachmentError === undefined ? {} : { attachmentError: current.attachmentError }),
        ...(current.submissionError === undefined ? {} : { submissionError: current.submissionError }),
        ...(owner.feedback === undefined ? {} : { feedback: owner.feedback }),
      }));
    }
    function change(focus = false, owner = entry()) {
      delete owner.snapshot;
      void ctx.parallel('composer/changed', focus, key()).catch((error) => ctx.logger.error(error));
    }
    function edit(current: Draft, patch: Partial<DraftContent>, focus = false) {
      current.content = { ...current.content, ...patch };
      delete current.submissionError;
      if (current === draft()) change(focus);
    }
    function clearAccepted(owner: Drafts, current: Draft, submitted: Readonly<DraftContent>) {
      if (current.content === submitted) {
        if (owner.edit === current) delete owner.edit;
        else if (owner.input === current) owner.input = blank();
      }
      change(false, owner);
    }
    async function submit(
      input: Omit<RunSubmission, 'target'>,
      options: ModelOptions,
      revision?: RevisionTarget,
    ) {
      const id = target().sessionId;
      input = { ...input, ...options };
      if (id) return sessions.submit(id, input, revision);
      const workspace = target().workspaceId;
      if (!workspace) throw inputError('workspaceRequired');
      const visit = selected.signal;
      const origin = 'workspace:' + workspace;
      const owner = entryFor(origin);
      const created = await sessions.create(workspace, input);
      drafts.set(created.id, owner);
      drafts.delete(origin);
      if (!visit.aborted && !selection.activeConversation && selection.selectedWorkspace === workspace)
        selection.selectConversation(created.id);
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
          current.submissionError = error;
      } finally {
        delete owner.submitting;
        change(false, owner);
      }
    }

    function exactCommand() {
      const name = /^\/([\w:-]+)$/.exec(draft().content.text.trim())?.[1];
      if (!name) return;
      return [...commands.values()].find((command) =>
        command.run
          ? names(command).some((key) => key.toLowerCase() === name.toLowerCase())
          : command.name === name,
      );
    }

    async function send(source?: HTMLFormElement) {
      const owner = entry();
      const current = owner.edit ?? owner.input;
      const command = exactCommand();
      if (command?.run) {
        if (!source) {
          feedback(inputError('commandNeedsComposer'), key());
          return;
        }
        current.cursor = { start: 0, end: 0 };
        edit(current, { text: '' }, true);
        return execute(command, invocation(source));
      }
      const submitted = current.content;
      if (busy() || submitted.loading) return;
      entry().pendingEdit?.abort();
      const { revision, text } = submitted;
      const attachments = submitted.attachments.map(({ name, mimeType, data }) => ({ name, mimeType, data }));
      if (!text.trim() && !attachments.length) return;
      const input = { message: text, attachments };
      await withSubmission(owner, current, async () => {
        await submit(input, submitted.options, revision);
        clearAccepted(owner, current, submitted);
      });
    }

    const model: ComposerModel = {
      get identity() {
        return key();
      },
      getSnapshot: readDraft,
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
            attachments.reduce((total, file) => total + decodedSize(file.data), 0) >
            attachmentLimits.totalBytes
          )
            throw inputError('attachmentSize');
          current.content = { ...current.content, attachments: Object.freeze(attachments) };
          delete current.submissionError;
        } catch (error) {
          current.attachmentError = error;
        } finally {
          current.content = { ...current.content, loading: current.content.loading - incoming.length };
          if (!signal.aborted) {
            for (const owner of drafts.values())
              if (owner.input === current || owner.edit === current) change(false, owner);
          }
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
        entry().pendingEdit?.abort();
        delete entry().edit;
        change(true);
      },
      async beginEdit({ sessionId, message, expectedLeafId }, caller) {
        const owner = entry();
        if (target().sessionId !== sessionId) return;
        function assertEditable() {
          if (busy()) throw inputError('waitOperation');
          if (!selected.getSnapshot()?.data?.timeline.some(({ id }) => id === message.id))
            throw inputError('changedBeforeEdit');
        }
        assertEditable();
        owner.pendingEdit?.abort();
        const controller = new AbortController();
        owner.pendingEdit = controller;
        const request = AbortSignal.any([signal, caller, selected.signal, controller.signal]);
        try {
          const attachments = await Promise.all(
            message.attachments.map(async ({ id, name, mimeType }) => ({
              name,
              mimeType,
              data: await sessions.attachment(sessionId, id, request).read(),
            })),
          );
          if (request.aborted) return;
          assertEditable();
          owner.edit = blank({
            text: message.text,
            attachments: Object.freeze(attachments.map(identify)),
            revision: Object.freeze({ sourceEntryId: message.id, expectedLeafId }),
          });
          change(true);
        } catch (error) {
          if (!request.aborted) throw error;
        } finally {
          if (owner.pendingEdit === controller) delete owner.pendingEdit;
        }
      },
      isCommand: () => exactCommand() !== undefined,
      completer: (trigger, source) =>
        trigger === '/'
          ? (request) => completeCommands(request, invocation(source))
          : completions.get(trigger),
      send,
    };
    return model;
  }
  const current = create(
    () => ({ sessionId: selection.activeConversation, workspaceId: selection.selectedWorkspace }),
    sessions.current,
  );
  function feedback(message: unknown, identity: string) {
    const owner = entryFor(identity);
    if (message === undefined) delete owner.feedback;
    else owner.feedback = message;
    delete owner.snapshot;
    ctx.emit('composer/changed', false, identity);
  }
  ctx.on('conversation/feedback', (message, { scope, workspaceId }) =>
    feedback(message, composerIdentity(scope, workspaceId)),
  );
  ctx.on('selection/changed', () => feedback(undefined, current.identity));
  return Object.assign(current, {
    command(command: ComposerCommand) {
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
    completion(trigger: string, complete: Completer) {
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

    forScope(
      scope: import('@mini-harness/ui-slots/browser/api').ViewScope,
      consumer: AbortSignal,
      workspaceId?: string,
    ) {
      const session = scope.kind === 'session' ? sessions.acquire(scope.sessionId, consumer) : undefined;
      return create(
        () => ({
          sessionId: session?.id,
          workspaceId: session ? (sessions.find(session.id)?.workspaceId ?? undefined) : workspaceId,
        }),
        {
          getSnapshot: () => session?.getSnapshot(),
          current: () => session,
          signal: consumer,
        },
      );
    },
  });
}
