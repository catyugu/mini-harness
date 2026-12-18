import { composerSlot } from '../../client.ts';
import css from '../style.module.css';
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import {
  FileTypeIcon,
  Icon,
  Button,
  MenuSurface,
  MenuGroup,
  MenuItemButton,
} from '@mini-harness/ui-primitives';
import type {
  SlotViewProps,
  TranslateNS,
  PropsLocale,
  InjectFace,
  PropsRenderSlots,
} from '@mini-harness/ui-slots';
import type { Context } from '@mini-harness/cordis';
import { createComposer, emptySuggestions, type Suggestions } from './composer.ts';
import { hasPluginTask } from '@mini-harness/conversation-stream';

function SuggestionList({
  state: { entries, selected, emptyText, error },
  host,
  highlight,
  t,
  text,
  formatError,
}: {
  state: Suggestions;
  host: RefObject<HTMLDivElement | null>;
  highlight(index: number): void;
  t: TranslateNS<'conversation'>;
  text: PropsLocale<'conversation'>['text'];
  formatError: PropsLocale<'conversation'>['formatError'];
}) {
  const notice = error === undefined ? emptyText : formatError(error);
  function item(entry: Suggestions['entries'][number], index: number) {
    const description = entry.description ? text(entry.description) : '';
    const suffix =
      entry.expanded === undefined
        ? description && ' ' + description
        : t(entry.expanded ? 'collapseFolder' : 'expandFolder');
    return (
      <MenuItemButton
        key={index}
        id={'input-option-' + index}
        className={entry.icon ? css['reference-option']! : undefined}
        role="option"
        aria-selected={index === selected}
        aria-label={entry.label + suffix}
        style={entry.icon ? ({ '--file-depth': Math.min(entry.depth ?? 0, 8) } as CSSProperties) : undefined}
        onMouseDown={(event) => event.preventDefault()}
        onPointerMove={() => highlight(index)}
        onClick={() => entry.run()}
      >
        {entry.expanded !== undefined && (
          <Icon
            name="chevron"
            className={entry.expanded ? `${css['folder-chevron']!} ${css.expanded!}` : css['folder-chevron']!}
          />
        )}
        {entry.icon && <FileTypeIcon path={entry.label} kind={entry.icon} size={15} />}
        <strong title={entry.label}>{entry.name}</strong>
        {description && <small className={css['suggestion-description']!}>{description}</small>}
      </MenuItemButton>
    );
  }
  const sections = entries.flatMap((entry, index) => {
    if (!entry.group) return item(entry, index);
    if (entries[index - 1]?.section === entry.section) return [];
    let end = index + 1;
    while (entries[end]?.section === entry.section) end++;
    return (
      <MenuGroup key={index} label={text(entry.group)}>
        {entries.slice(index, end).map((row, offset) => item(row, index + offset))}
      </MenuGroup>
    );
  });
  return (
    <MenuSurface
      id="suggestions"
      className={css.suggestions!}
      role="listbox"
      aria-label={t('inputSuggestions')}
      ref={host}
      hidden={!entries.length && !notice}
    >
      {sections}
      {!entries.length && notice && (
        <p className={css['suggestions-empty']!} role="status">
          {notice}
        </p>
      )}
    </MenuSurface>
  );
}

export function registerComposer(ctx: Context) {
  const { miniComposer: model, miniSelection: selection } = ctx;
  const current = ctx.miniSelection.current;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);

  const slots = ctx.miniSlots;
  slots.inject('conversation.composer-submit', () =>
    slots.register(
      { name: 'conversation.composer-submit', key: 'send' },
      function SendButton({ disabled, label }) {
        return (
          <Button id="send" icon="send" label={label} type="submit" variant="primary" disabled={disabled} />
        );
      },
    ),
  );

  return {
    hooks: {
      draft: model,
      session: current,
      selection,
    },
    mountEditor: (
      nodes: Parameters<typeof createComposer>[1],
      update: Parameters<typeof createComposer>[2],
      signal: AbortSignal,
    ) => createComposer(ctx, nodes, update, signal),
    send: () => model.send(),
    cancelEdit: () => model.cancelEdit(),
    cancelTask: (taskId: string, signal: AbortSignal) => {
      const visit = current.signal;
      void current
        .current()
        ?.cancel(taskId)
        .catch((error) => {
          if (!signal.aborted && !visit.aborted) report(error);
        });
    },
  };
}

type ComposerProps = SlotViewProps &
  InjectFace<ReturnType<typeof registerComposer>> &
  PropsLocale<'conversation'> &
  PropsRenderSlots<
    | 'conversation.editor'
    | 'conversation.composer-body'
    | 'conversation.composer-policy'
    | typeof composerSlot.name
    | 'conversation.composer-primary'
    | 'conversation.composer-submit'
  >;

export function Composer({
  signal,
  useDraft,
  useSession,
  useSelection,
  renderSlot,
  renderSlotChain,
  mountEditor,
  send,
  cancelEdit,
  cancelTask,
  t,
  text,
  formatError,
}: ComposerProps) {
  const draft = useDraft((value) => value);
  const { revision } = draft;
  useSelection((value) => value);
  const run = useSession((value) => value);
  const task = run?.data?.summary.task;
  const showStop = Boolean(task && (hasPluginTask(run?.data) || !draft.hasInput));
  const disabled =
    !draft.hasInput ||
    draft.blocked ||
    draft.awaitingAcceptance ||
    Boolean(run && !run.data) ||
    Boolean(run?.operation) ||
    Boolean(revision && !run?.data?.timeline.some(({ id }) => id === revision.sourceEntryId));
  const form = useRef<HTMLFormElement>(null);
  const suggestions = useRef<HTMLDivElement>(null);
  const [suggestionState, setSuggestions] = useState(emptySuggestions);
  const editorHost = useRef<HTMLDivElement>(null);
  const controller = useRef<ReturnType<typeof createComposer>>(null);

  useLayoutEffect(() => {
    const lifetime = new AbortController();
    const own = AbortSignal.any([signal, lifetime.signal]);
    controller.current = mountEditor(
      { form: form.current!, suggestions: suggestions.current!, host: editorHost.current! },
      setSuggestions,
      own,
    );
    return () => {
      lifetime.abort();
      controller.current = null;
    };
  }, [signal]);
  useLayoutEffect(() => {
    controller.current?.updateSuggestions(suggestionState.selected);
  }, [suggestionState]);

  const label =
    revision &&
    (!run?.data?.timeline.some(({ id }) => id === revision.sourceEntryId)
      ? t('historyChanged')
      : t('editing'));
  return (
    <form
      id="composer"
      className={css.composer!}
      ref={form}
      onKeyDownCapture={(event) => controller.current?.keydown(event, suggestionState)}
      onSubmit={(event) => {
        event.preventDefault();
        if (!signal.aborted) void send();
      }}
    >
      <div id="draftMode" className={css['draft-mode']!} hidden={!revision}>
        <span>{label}</span>
        <button
          type="button"
          aria-label={t('cancelEditing')}
          onClick={() => {
            if (!signal.aborted) cancelEdit();
          }}
        >
          {t('cancel')}
        </button>
      </div>
      {renderSlot('conversation.composer-body', {})}
      {renderSlotChain(
        'conversation.editor',
        { running: Boolean(task), hasInput: draft.hasInput },
        {
          overlay: true,
          fallback: (
            <>
              <SuggestionList
                t={t}
                text={text}
                formatError={formatError}
                state={suggestionState}
                host={suggestions}
                highlight={(selected) =>
                  setSuggestions((previous) =>
                    previous.selected === selected ? previous : { ...previous, selected },
                  )
                }
              />
              <div id="promptEditor" ref={editorHost} />
            </>
          ),
        },
      )}
      <div className={css['composer-footer']!}>
        <div className={css['composer-controls']!}>
          <div id="composerPolicy" className={css.composerPolicy!}>
            {renderSlot('conversation.composer-policy', {})}
          </div>
          <div id="composerTools" className={css['composer-actions']!}>
            {renderSlot(composerSlot.name, {})}
          </div>
        </div>
        <div className={css['composer-secondary']!}>
          <div id="composerPrimary" className={css['composer-primary']!}>
            {renderSlot('conversation.composer-primary', {})}
          </div>
          {showStop ? (
            <Button
              id="stop"
              icon="stop"
              label={t('stop')}
              variant="primary"
              disabled={run?.operation === 'cancel' || task?.cancellationRequested}
              onClick={() => {
                if (!signal.aborted && task) cancelTask(task.id, signal);
              }}
            />
          ) : (
            <div id="composerSubmit">
              {renderSlot('conversation.composer-submit', { disabled, label: t('send') })}
            </div>
          )}
        </div>
      </div>
    </form>
  );
}
