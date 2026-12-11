import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { SlotMetadata, SlotProps, SlotView } from '@mini-harness/ui-slots/browser/api';
import type { TextInteractionRequest, TextInteractionSurface } from '../history-api.tsx';

type Entry = SlotView<
  SlotProps<'conversation.chat.text-interaction'>,
  SlotMetadata<'conversation.chat.text-interaction'>
>;
interface Capture {
  source: HTMLElement;
  range: Range | null;
  value: string | null;
}
interface Active {
  entry: Entry;
  trigger: TextInteractionRequest['trigger'];
  x: number;
  y: number;
}

function sourceAt(root: HTMLElement, node: Node | null) {
  const element = node instanceof Element ? node : node?.parentElement;
  const source = element?.closest<HTMLElement>('[data-text-interaction-source]');
  return source && root.contains(source) ? source : null;
}

function selectionIn(root: HTMLElement): Capture | undefined {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const source = sourceAt(root, range.startContainer);
  if (!source || !source.contains(range.endContainer)) return;
  const value = range.toString();
  if (!value.trim()) return;
  return { source, range: range.cloneRange(), value };
}

function readCapture(root: HTMLElement | null, capture: Capture | undefined) {
  if (!root || !capture?.range || !capture.source.isConnected || !root.contains(capture.source)) return null;
  const selected = selectionIn(root);
  if (!selected?.range || selected.source !== capture.source || selected.value !== capture.value) return null;
  if (
    selected.range.compareBoundaryPoints(Range.START_TO_START, capture.range) !== 0 ||
    selected.range.compareBoundaryPoints(Range.END_TO_END, capture.range) !== 0
  )
    return null;
  return capture.value;
}

/** One Chat owns admission, a captured source, and its selected surface. No document-wide active Chat. */
export function useTextInteraction(
  root: RefObject<HTMLElement | null>,
  surface: RefObject<HTMLDivElement | null>,
  entries: readonly Entry[],
  sessionId: string,
  signal: AbortSignal,
  report: (error: unknown) => void,
) {
  const [active, setActive] = useState<Active>();
  const capture = useRef<Capture>(undefined);
  const settledSelection = useRef<Capture>(undefined);
  const dismiss = useCallback(() => {
    capture.current = undefined;
    setActive(undefined);
  }, []);
  const readText = useCallback(() => {
    if (signal.aborted) return null;
    return readCapture(root.current, capture.current);
  }, [root, signal]);
  const clearSelection = useCallback(() => {
    if (readCapture(root.current, capture.current) !== null)
      root.current?.ownerDocument.getSelection()?.removeAllRanges();
    dismiss();
  }, [root, dismiss]);

  useEffect(() => {
    const element = root.current;
    if (!element || signal.aborted) return;
    const lifetime = new AbortController();
    const own = AbortSignal.any([signal, lifetime.signal]);
    const document = element.ownerDocument;
    let selecting = false;
    function dispatch(trigger: TextInteractionRequest['trigger'], event: Event) {
      if (own.aborted || !element!.checkVisibility()) return;
      const target = event.target;
      if (target instanceof Element && surface.current?.contains(target)) return;
      let selected = selectionIn(element!);
      let source = selected?.source ?? null;
      if (trigger === 'contextmenu') {
        if (!(event instanceof MouseEvent)) return;
        source = sourceAt(element!, target instanceof Node ? target : null);
        if (!source) return;
        const interactive =
          target instanceof Element &&
          target.closest('button,a[href],input,textarea,select,[contenteditable="true"]');
        if (interactive) return;
        if (selected?.source !== source) selected = undefined;
        const keyboard = event.clientX === 0 && event.clientY === 0;
        if (
          selected &&
          !keyboard &&
          ![...selected.range!.getClientRects()].some(
            (rect) =>
              event.clientX >= rect.left &&
              event.clientX <= rect.right &&
              event.clientY >= rect.top &&
              event.clientY <= rect.bottom,
          )
        )
          selected = undefined;
      }
      if (!source || (trigger === 'selection' && !selected)) return;
      if (trigger === 'selection') {
        if (readCapture(element!, settledSelection.current) !== null) return;
        settledSelection.current = selected;
      }
      const candidate: Capture = selected ?? { source, range: null, value: null };
      let winner: Entry | undefined;
      for (const entry of [...entries].sort(
        (a, b) => b.priority - a.priority || a.identity.localeCompare(b.identity),
      )) {
        let admitting = true;
        try {
          entry.metadata.onInteraction({
            sessionId,
            trigger,
            hasSelection: selected !== undefined,
            readText: () => readCapture(element!, candidate),
            preventDefault() {
              if (admitting) event.preventDefault();
            },
            open() {
              if (admitting && !entry.signal.aborted) winner = entry;
            },
          });
        } catch (error) {
          report(error);
        } finally {
          admitting = false;
        }
        if (winner) break;
      }
      if (!winner) {
        dismiss();
        return;
      }
      const bounds = element!.getBoundingClientRect();
      const anchor = candidate.range?.getBoundingClientRect() ?? source.getBoundingClientRect();
      let x = anchor.left - bounds.left;
      let y = anchor.top - bounds.top;
      if (event instanceof MouseEvent && trigger === 'contextmenu' && (event.clientX || event.clientY)) {
        x = event.clientX - bounds.left;
        y = event.clientY - bounds.top;
      }
      capture.current = candidate;
      setActive({ entry: winner, trigger, x, y });
    }
    element.addEventListener('contextmenu', (event) => dispatch('contextmenu', event), { signal: own });
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (surface.current?.contains(event.target as Node)) return;
        settledSelection.current = undefined;
        selecting = element!.contains(event.target as Node);
        dismiss();
      },
      { signal: own },
    );
    document.addEventListener(
      'pointerup',
      (event) => {
        if (!selecting) return;
        selecting = false;
        dispatch('selection', event);
      },
      { signal: own },
    );
    element.addEventListener(
      'keyup',
      (event) => {
        if (event.key === 'Shift' || event.shiftKey) dispatch('selection', event);
      },
      { signal: own },
    );
    document.addEventListener(
      'selectionchange',
      (event) => {
        if (selecting || surface.current?.contains(document.activeElement)) return;
        if (!selectionIn(element!)) {
          settledSelection.current = undefined;
          dismiss();
          return;
        }
        dispatch('selection', event);
      },
      { signal: own },
    );
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') dismiss();
      },
      { signal: own },
    );
    element.addEventListener('scroll', dismiss, { capture: true, signal: own });
    document.defaultView?.addEventListener('resize', dismiss, { signal: own });
    document.defaultView?.addEventListener('blur', dismiss, { signal: own });
    return () => lifetime.abort();
  }, [root, surface, entries, sessionId, signal, report, dismiss]);

  useEffect(() => {
    if (!active) return;
    if (active.entry.signal.aborted) {
      dismiss();
      return;
    }
    active.entry.signal.addEventListener('abort', dismiss, { once: true });
    return () => active.entry.signal.removeEventListener('abort', dismiss);
  }, [active, dismiss]);
  const owner: TextInteractionSurface | undefined = active && {
    trigger: active.trigger,
    dismiss,
    readText,
    clearSelection,
  };
  return { active: active && !active.entry.signal.aborted ? active : undefined, owner };
}
