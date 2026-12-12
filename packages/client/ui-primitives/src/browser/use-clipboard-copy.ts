import { useCallback, useEffect, useRef, useState } from 'react';

/** Clipboard feedback is owned by the mounted control, including late writes and timer disposal. */
export function useClipboardCopy(text: string) {
  const [status, setStatus] = useState<'idle' | 'pending' | 'copied' | 'error'>('idle');
  const epoch = useRef(0);
  const pending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      epoch.current++;
      pending.current = false;
      clearTimeout(timer.current);
    },
    [],
  );
  const onCopy = useCallback(async () => {
    if (pending.current || status === 'copied') return;
    const current = epoch.current;
    pending.current = true;
    setStatus('pending');
    try {
      await navigator.clipboard.writeText(text);
      if (current !== epoch.current) return;
      pending.current = false;
      setStatus('copied');
      timer.current = setTimeout(() => setStatus('idle'), 1000);
    } catch {
      if (current === epoch.current) {
        pending.current = false;
        setStatus('error');
      }
    }
  }, [status, text]);
  return { status, onCopy };
}
