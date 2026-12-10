import { useCallback, useEffect, useRef, useState } from 'react';

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

export function useQuery<T>(load: (signal: AbortSignal) => Promise<T>, interval = 0) {
  const [result, setResult] = useState<{ load?: typeof load; data?: T; error?: string }>({});
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((previous) => previous + 1), []);

  useEffect(() => {
    const request = new AbortController();
    let timer: number | undefined;
    async function run() {
      try {
        const data = await load(request.signal);
        if (!request.signal.aborted) setResult({ load, data });
      } catch (error) {
        if (!request.signal.aborted) setResult((prior) => ({ ...(prior.load === load ? prior : {}), load, error: errorMessage(error) }));
      } finally {
        if (interval && !request.signal.aborted) timer = window.setTimeout(run, interval);
      }
    }
    void run();
    return () => {
      request.abort();
      window.clearTimeout(timer);
    };
  }, [load, interval, revision]);

  return { ...(result.load === load ? result : {}), refresh };
}

export function useAction() {
  const current = useRef<AbortController | null>(null);
  const [state, setState] = useState({ pending: false, error: '' });
  useEffect(() => () => current.current?.abort(), []);

  async function run<T>(action: (signal: AbortSignal) => Promise<T>, done: (value: T) => void) {
    if (current.current) return;
    const request = new AbortController();
    current.current = request;
    setState({ pending: true, error: '' });
    try {
      const value = await action(request.signal);
      if (!request.signal.aborted) done(value);
    } catch (error) {
      if (!request.signal.aborted) setState({ pending: false, error: errorMessage(error) });
    } finally {
      current.current = null;
      if (!request.signal.aborted) setState((prior) => ({ ...prior, pending: false }));
    }
  }

  return { ...state, run };
}
