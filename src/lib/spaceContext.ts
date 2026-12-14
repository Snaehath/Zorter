// Storage scan API and context, kept apart from the provider component so
// fast refresh works.
import { createContext, useContext } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type {
  Drive,
  DuplicateReport,
  FolderView,
  LargeFile,
  RecycleResult,
  SpaceProgress,
  SpaceSummary,
} from './spaceTypes';

export const spaceApi = {
  drives: () => invoke<Drive[]>('space_drives'),
  scan: (path: string) => invoke<SpaceSummary | null>('space_scan', { path }),
  cancel: () => invoke<boolean>('space_cancel'),
  folder: (path: string | null) => invoke<FolderView>('space_folder', { path }),
  largeFiles: (limit: number) => invoke<LargeFile[]>('space_large_files', { limit }),
  duplicates: () => invoke<DuplicateReport>('space_duplicates'),
  recycle: (paths: string[]) => invoke<RecycleResult>('space_recycle', { paths }),
  restore: (paths: string[]) => invoke<{ restored: number; missing: number }>('space_restore', { paths }),
};

export interface SpaceState {
  running: boolean;
  cancelling: boolean;
  target: string | null;
  startedAt: number | null;
  progress: SpaceProgress | null;
  summary: SpaceSummary | null;
  error: string | null;
  /** Bumped after every scan or cleanup so views reload their data. */
  revision: number;
}

export interface SpaceStore extends SpaceState {
  startScan: (path: string) => Promise<void>;
  cancelScan: () => Promise<void>;
  /** Apply the new totals returned by a cleanup. */
  updateSummary: (s: SpaceSummary | null) => void;
}

export const SpaceContext = createContext<SpaceStore | null>(null);

export function useSpace(): SpaceStore {
  const s = useContext(SpaceContext);
  if (!s) throw new Error('useSpace must be used inside <SpaceProvider>');
  return s;
}
