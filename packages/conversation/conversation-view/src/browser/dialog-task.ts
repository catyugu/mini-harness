import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

/** Work may finish after a navigation dialog unmounts. Only the opening that submitted it can publish the result. */
export function useDialogTask() {
  const lifetime = useRef<AbortController>(undefined);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<unknown>();
  useEffect(() => {
    const current = new AbortController();
    lifetime.current = current;
    return () => current.abort();
  }, []);
  async function submit<T>(action: () => Promise<T>, accept: (result: T) => void) {
    const signal = lifetime.current!.signal;
    if (signal.aborted || saving) return;
    setSaving(true);
    try {
      const result = await action();
      if (!signal.aborted) accept(result);
    } catch (error) {
      if (!signal.aborted) setStatus(error);
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }
  return { lifetime, saving, status, setStatus, submit };
}
export function keepComposing(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
}
