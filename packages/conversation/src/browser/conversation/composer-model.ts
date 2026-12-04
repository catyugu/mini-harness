import type { Context } from 'mini-harness/cordis';
import type { Attachment } from '@mini-harness/input/message';
import type { ConversationPermission } from '@mini-harness/runs/permissions';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { RunInput, RunRevision } from '@mini-harness/runs/api';
import { readFailedInput, reviseInput, sendInput } from '@mini-harness/runs/browser/client';
import type { browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { defaultMessageMode, type MessageMode } from '@mini-harness/runs/queue';
import { isRunning } from '@mini-harness/runs/run-state';
import type { Completer, ComposerDraft, ComposerModel, DraftMode } from '../composer-api.ts';
import { CommandRegistry } from './commands.ts';

interface Draft {
  text: string;
  attachments: (Attachment & { originalIndex?: number })[];
  model?: ModelChoice;
  thinkingLevel?: ThinkingLevel | null;
  revision?: DraftMode;
  cursor?: { start: number; end: number };
  version: number;
  loading: number;
  failedRun?: string;
  attachmentError?: string;
  submissionError?: string;
}

interface DraftOwner {
  input: Draft;
  edit?: Draft;
  permission?: ConversationPermission;
  mode?: MessageMode;
  submission?:
    | 'retry'
    | {
        draft: Draft;
        version: number;
        input: { text: string; attachments: Draft['attachments'] };
        runId?: string;
      };
}

export function createComposerModel(
  ctx: Context,
  settings: ReturnType<typeof browserPluginSettings>,
): ComposerModel {
  const signal = ctx.fiber.signal;
  const {
    miniConversation: control,
    miniSelection: selection,
    miniRunProjection: runs,
    miniSessions: sessions,
  } = ctx;
  const changes = new EventTarget();
  const commands = new CommandRegistry(),
    completions = new Map<string, Completer>();
  const blank = (): Draft => ({ text: '', attachments: [], version: 0, loading: 0 });
  const drafts = new Map<string, DraftOwner>();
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
  const mode = () => entry().mode ?? settings.get<MessageMode>('messageMode') ?? defaultMessageMode;
  const busy = () => runs.get().status === 'loading' || Boolean(entry().submission);
  const sending = () => {
    const submission = entry().submission;
    return submission === 'retry' || Boolean(submission && !submission.runId);
  };
  let snapshot: { owner: Draft; value: ComposerDraft } | undefined;
  function change(focus = false) {
    snapshot = undefined;
    changes.dispatchEvent(new CustomEvent('change', { detail: focus }));
  }
  function changed(current: Draft, focus = false) {
    current.version++;
    if (current === draft()) change(focus);
  }
  function edited(current: Draft, focus = false) {
    delete current.failedRun;
    delete current.submissionError;
    changed(current, focus);
  }
  async function loadPermission() {
    const id = selection.activeConversation;
    if (!id) return;
    const visit = selection.signal;
    const owner = entry();
    try {
      const permission = await sessions.permission(id, visit);
      if (visit.aborted) return;
      owner.permission = permission;
      change();
    } catch (error) {
      if (!visit.aborted) ctx.harnessBrowser.report(error as Error);
    }
  }
  void loadPermission();
  let selected = key();
  selection.subscribe(() => {
    const next = key();
    if (next !== selected) {
      selected = next;
      void loadPermission();
      change();
    }
  }, signal);
  settings.subscribe('messageMode', () => change());
  function clearAccepted(owner: DraftOwner, current: Draft, version: number) {
    if (current.version === version) {
      if (owner.edit === current) delete owner.edit;
      else if (owner.input === current) owner.input = blank();
    }
    if (entry() === owner) change();
  }
  function reconcileSubmission() {
    const { history, run } = runs.get();
    const id = selection.activeConversation;
    if (!id || !history) return;
    const owner = drafts.get(id);
    const submission = owner?.submission;
    if (!owner || !submission || submission === 'retry' || !submission.runId) return;
    const accepted = history.timeline.some(
      (message) =>
        message.type === 'message' &&
        message.role === 'user' &&
        message.submissionId === submission.runId &&
        !message.inboxId,
    );
    if (!accepted && run?.id === submission.runId && isRunning(run)) return;
    delete owner.submission;
    if (accepted) clearAccepted(owner, submission.draft, submission.version);
    else {
      if (
        submission.draft.text === submission.input.text &&
        submission.draft.attachments === submission.input.attachments &&
        run?.id === submission.runId &&
        run.state === 'failed'
      )
        submission.draft.failedRun = run.id;
      change();
    }
  }
  runs.subscribe(['history', 'run'], reconcileSubmission, signal);
  const register: ComposerModel['command'] = (command) => {
    const dispose = commands.register(command);
    change();
    return () => {
      dispose();
      change();
    };
  };
  async function submit(input: RunInput, revision?: RunRevision & { removedImages: number[] }) {
    let id = selection.activeConversation;
    let visit = selection.signal;
    const workspace = selection.selectedWorkspace;
    const running = isRunning(runs.get().run);
    if (revision && running) throw new Error('Wait for the current operation to finish.');
    const delivery = running ? mode() : undefined;
    const reason = ctx.bail('composer/before-send', input);
    if (reason !== undefined) throw new Error(reason);
    if (!id) {
      if (!workspace) throw new Error('Add a workspace before starting a conversation.');
      const origin = 'workspace:' + workspace;
      const owner = entryFor(origin);
      id = (await sessions.create(workspace)).id;
      if (owner.permission && owner.permission !== 'standard')
        await sessions.setPermission(id, owner.permission);
      drafts.set(id, owner);
      drafts.delete(origin);
      if (!visit.aborted) {
        void control.activate(id);
        visit = selection.signal;
      }
      await ctx.parallel('conversation/initialize', workspace, id);
    }
    if (revision) {
      const run = await reviseInput(ctx, id, { ...input, ...revision });
      if (!visit.aborted) await runs.refresh();
      return run;
    }
    await sendInput(ctx, id, { ...input, mode: delivery });
    if (!visit.aborted) void runs.refresh();
  }

  async function send() {
    const owner = entry();
    const current = owner.edit ?? owner.input;
    if (busy() || current.loading) return;
    const { revision, version, text } = current;
    const attachments = current.attachments
      .filter(({ originalIndex }) => originalIndex === undefined)
      .map(({ name, mimeType, data }) => ({ name, mimeType, data }));
    const originalImages = current.attachments.flatMap(({ originalIndex }) =>
      originalIndex === undefined ? [] : [originalIndex],
    );
    const removedImages =
      revision?.images?.flatMap((_, index) => (originalImages.includes(index) ? [] : [index])) ?? [];
    if (!text.trim() && !attachments.length && (revision?.images?.length ?? 0) === removedImages.length)
      return;
    const input = { message: text, attachments, model: current.model, thinkingLevel: current.thinkingLevel };
    const submission = {
      draft: current,
      version,
      input: { text, attachments: current.attachments },
      runId: undefined as string | undefined,
    };
    delete current.submissionError;
    owner.submission = submission;
    try {
      const receipt = submit(input, revision && { ...revision.revision, removedImages });
      change();
      const run = await receipt;
      if (run) {
        submission.runId = run.id;
        reconcileSubmission();
      } else {
        delete owner.submission;
        clearAccepted(owner, current, version);
      }
    } catch (error) {
      delete owner.submission;
      if (version === current.version)
        current.submissionError = error instanceof Error ? error.message : String(error);
      if (entry() === owner) change();
    }
  }

  return {
    draft(): ComposerDraft {
      const current = draft(),
        awaitingAcceptance = Boolean(entry().submission);
      if (snapshot?.owner === current) return snapshot.value;
      const value = Object.freeze({
        text: current.text,
        editTitle: current.revision?.title,
        loading: current.loading > 0,
        awaitingAcceptance,
        attachmentError: current.attachmentError,
        submissionError: current.submissionError,
        model: current.model && Object.freeze({ ...current.model }),
        thinkingLevel: current.thinkingLevel,
        attachments: Object.freeze(
          current.attachments.map(({ name, mimeType, data }) => Object.freeze({ name, mimeType, data })),
        ),
      });
      snapshot = { owner: current, value };
      return value;
    },
    subscribe(listener, signal) {
      changes.addEventListener(
        'change',
        (event) => {
          if (event instanceof CustomEvent) listener(event.detail === true);
        },
        { signal },
      );
    },
    sending,
    mode,
    chooseMode(value) {
      entry().mode = value;
      change();
    },
    permission: () => entry().permission ?? 'standard',
    async setPermission(value) {
      const id = selection.activeConversation;
      const owner = entry();
      if (id) await sessions.setPermission(id, value);
      owner.permission = value;
      if (entry() === owner) change();
    },
    choose(model) {
      const current = draft();
      if (current.model?.provider === model?.provider && current.model?.id === model?.id) return;
      current.model = model && { ...model };
      current.thinkingLevel = undefined;
      delete current.submissionError;
      changed(current);
    },
    chooseThinking(level) {
      const current = draft();
      if (current.thinkingLevel !== level) {
        current.thinkingLevel = level;
        delete current.submissionError;
        changed(current);
      }
    },
    setText(text, start = text.length, end = start) {
      const current = draft();
      current.cursor = { start, end };
      if (current.text !== text) {
        current.text = text;
        edited(current);
      }
    },
    insert(text) {
      const current = draft(),
        position = current.cursor ?? { start: current.text.length, end: current.text.length };
      const before = current.text.slice(0, position.start);
      if (text.startsWith('/') && /\S$/.test(before)) text = ' ' + text;
      current.text = before + text + current.text.slice(position.end);
      const cursor = before.length + text.length;
      current.cursor = { start: cursor, end: cursor };
      edited(current, true);
    },
    cursor() {
      const current = draft();
      return current.cursor?.start ?? current.text.length;
    },
    async addFiles(incoming) {
      if (!incoming.length) return;
      const current = draft();
      if (current.attachments.length + current.loading + incoming.length > 8) {
        current.attachmentError = 'Attach at most eight files';
        change();
        return;
      }
      delete current.attachmentError;
      current.loading += incoming.length;
      edited(current);
      try {
        const added = await Promise.all(
          incoming.map(async (file) => {
            if (file.size > 6 * 1024 * 1024) throw new Error('Files: up to 6 MiB each');
            const data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result).split(',')[1]);
              reader.onerror = () => reject(new Error('Could not read ' + file.name));
              reader.readAsDataURL(file);
            });
            signal.throwIfAborted();
            return { name: file.name, mimeType: file.type || 'application/octet-stream', data };
          }),
        );
        if (
          [...current.attachments, ...added].reduce((total, file) => total + file.data.length * 0.75, 0) >
          12 * 1024 * 1024
        )
          throw new Error('Attachments exceed 12 MiB per message');
        current.attachments = [...current.attachments, ...added];
        delete current.submissionError;
        current.version++;
      } catch (error) {
        current.attachmentError = error instanceof Error ? error.message : String(error);
      } finally {
        current.loading -= incoming.length;
        if (!signal.aborted && current === draft()) change();
      }
    },
    removeAttachment(index) {
      const current = draft();
      if (Number.isInteger(index) && index >= 0 && index < current.attachments.length) {
        current.attachments = current.attachments.filter((_, i) => i !== index);
        delete current.attachmentError;
        edited(current);
      }
    },
    cancelEdit() {
      delete entry().edit;
      change(true);
    },
    beginDraftMode(mode) {
      if (isRunning(runs.get().run) || busy() || !selection.activeConversation) return () => {};
      const owner = entry();
      const edit: Draft = {
        ...blank(),
        text: mode.text,
        revision: structuredClone(mode),
        attachments: [
          ...(mode.images ?? []).map((file, originalIndex) => ({ ...file, originalIndex })),
          ...(mode.attachments ?? []),
        ],
      };
      owner.edit = edit;
      change(true);
      return () => {
        if (owner.edit !== edit) return;
        delete owner.edit;
        if (owner === entry() && !signal.aborted) change();
      };
    },
    matchCommands: (query) => commands.match(query),
    completer: (trigger) => completions.get(trigger),
    command: register,
    completion(trigger, complete) {
      if (trigger === '/' || !/^[!#$%&*?@^~]$/.test(trigger) || completions.has(trigger))
        throw new Error('Invalid or duplicate completion trigger: ' + trigger);
      completions.set(trigger, complete);
      change();
      return () => {
        completions.delete(trigger);
        change();
      };
    },
    send,
    async retry() {
      const id = selection.activeConversation;
      const { run } = runs.get();
      if (!id || run?.state !== 'failed' || busy()) return;
      const owner = entry();
      const current = draft();
      if (run.inputEntryId === null && current.failedRun === run.id) return send();
      const visit = selection.signal;
      delete current.submissionError;
      let version = current.version;
      owner.submission = 'retry';
      change();
      try {
        const input = await readFailedInput(ctx, id, run.id, visit);
        if (visit.aborted || runs.get().run?.id !== run.id) return;
        if (!input) throw new Error('This run did not accept a message. Check the draft and send it again.');
        const { missing, ...submission } = input;
        if (missing.length) {
          if (version !== current.version) return;
          if (current === draft() && !current.text && !current.attachments.length && !current.revision) {
            current.text = submission.message;
            current.attachments = submission.attachments;
            current.model ??= submission.model;
            if (current.thinkingLevel === undefined) current.thinkingLevel = submission.thinkingLevel;
            edited(current, true);
          }
          current.submissionError = 'Reattach ' + missing.join(', ') + ' before sending this message again.';
          return;
        }
        version = current.version;
        await submit({
          ...submission,
          model: current.model ?? submission.model,
          thinkingLevel:
            current.thinkingLevel === undefined ? submission.thinkingLevel : current.thinkingLevel,
        });
      } catch (error) {
        if (version === current.version && !(error instanceof DOMException && error.name === 'AbortError'))
          current.submissionError = error instanceof Error ? error.message : String(error);
      } finally {
        delete owner.submission;
        if (entry() === owner) change();
      }
    },
  };
}
