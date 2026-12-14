// Mirrors the Rust payloads in src-tauri/src/commands/space.rs and src/space/.

export interface Drive {
  mount: string;
  name: string;
  file_system: string;
  total: number;
  free: number;
  removable: boolean;
  ssd: boolean;
}

export interface SpaceProgress {
  files: number;
  bytes: number;
  dirs: number;
  current: string;
}

export type Safety = 'safe' | 'review' | 'info';

export interface InsightItem {
  path: string;
  bytes: number;
  is_dir: boolean;
  /** Why Zorter won't remove this item, if it won't. */
  locked: string | null;
}

export interface Insight {
  id: string;
  title: string;
  detail: string;
  hint: string | null;
  safety: Safety;
  bytes: number;
  items: InsightItem[];
}

export interface GroupTotal {
  group: string;
  bytes: number;
  files: number;
}

export interface AgeTotal {
  label: string;
  bytes: number;
  files: number;
}

export interface SpaceSummary {
  root: string;
  size: number;
  files: number;
  dirs: number;
  elapsed_ms: number;
  scanned_at: string;
  cloud_bytes: number;
  cloud_files: number;
  denied_dirs: number;
  drive_total: number | null;
  drive_free: number | null;
  groups: GroupTotal[];
  ages: AgeTotal[];
  insights: Insight[];
}

export interface FolderEntry {
  name: string;
  path: string;
  size: number;
  files: number;
  dirs: number;
  newest_ms: number;
  denied: boolean;
  is_files: boolean;
  locked: string | null;
  /** The largest subfolders, for drawing one level deeper in the size map. */
  children: { name: string; size: number }[];
}

export interface FolderView {
  path: string;
  name: string;
  size: number;
  files: number;
  dirs: number;
  newest_ms: number;
  is_root: boolean;
  entries: FolderEntry[];
}

export interface LargeFile {
  path: string;
  size: number;
  modified_ms: number;
  locked: string | null;
}

export interface DuplicateSet {
  size: number;
  wasted: number;
  paths: string[];
}

export interface DuplicateReport {
  candidates: number;
  cancelled: boolean;
  sets: DuplicateSet[];
  wasted: number;
}

export interface RecycleResult {
  recycled: string[];
  freed: number;
  failed: { path: string; reason: string }[];
  summary: SpaceSummary | null;
}
