// Storage scan state. Lives above the screens so a scan keeps running (and
// its results stay) while the user visits other screens.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import { errorText } from './api';
import type { SpaceProgress, SpaceSummary } from './spaceTypes';
import { SpaceContext, spaceApi, type SpaceState } from './spaceContext';

const idle: SpaceState = {
  running: false,
  cancelling: false,
  target: null,
  startedAt: null,
  progress: null,
  summary: null,
  error: null,
  revision: 0,
};

export function SpaceProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SpaceState>(idle);

  useEffect(() => {
    const un = listen<SpaceProgress>('space:progress', (e) => setState((s) => (s.running ? { ...s, progress: e.payload } : s)));
    return () => void un.then((f) => f());
  }, []);

  const startScan = useCallback(async (path: string) => {
    setState((s) => ({ ...idle, revision: s.revision, running: true, target: path, startedAt: Date.now() }));
    try {
      const summary = await spaceApi.scan(path);
      setState((s) => ({
        ...s,
        running: false,
        cancelling: false,
        summary: summary ?? s.summary,
        revision: s.revision + 1,
      }));
    } catch (e) {
      setState((s) => ({ ...s, running: false, cancelling: false, error: errorText(e) }));
    }
  }, []);

  const cancelScan = useCallback(async () => {
    setState((s) => ({ ...s, cancelling: true }));
    await spaceApi.cancel();
  }, []);

  const updateSummary = useCallback((summary: SpaceSummary | null) => {
    setState((s) => ({ ...s, summary: summary ?? s.summary, revision: s.revision + 1 }));
  }, []);

  const value = useMemo(() => ({ ...state, startScan, cancelScan, updateSummary }), [state, startScan, cancelScan, updateSummary]);
  return <SpaceContext.Provider value={value}>{children}</SpaceContext.Provider>;
}
