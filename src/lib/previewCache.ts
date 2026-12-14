// analyze_preview walks the whole folder on the Rust side, so Home and Analyze
// share one result per folder instead of re-walking on every visit. Anything
// that changes the index (scan, analysis, organize, undo) clears it.
import { api } from './api';
import type { AnalyzePreview } from './types';

const cache = new Map<string, Promise<AnalyzePreview>>();

export function folderPreview(dir: string): Promise<AnalyzePreview> {
  let p = cache.get(dir);
  if (!p) {
    p = api.analyzePreview(dir);
    cache.set(dir, p);
    p.catch(() => cache.delete(dir));
  }
  return p;
}

export function forgetPreviews(): void {
  cache.clear();
}
