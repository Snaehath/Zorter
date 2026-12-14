// Remembers how long analysis takes per file on this machine (separately for
// images and documents), so the Analyze screen can estimate a run up front.
import type { FileKind, KindTiming } from './types';

const KEY = 'zorter.msPerFile';
const LEGACY_IMAGE_KEY = 'zorter.msPerImage';

type Speeds = Partial<Record<FileKind, number>>;

function load(): Speeds {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Speeds;
    const legacy = Number(localStorage.getItem(LEGACY_IMAGE_KEY));
    if (!v.image && legacy > 0) v.image = legacy;
    return v;
  } catch {
    return {};
  }
}

export function recordAnalysisSpeed(timing: KindTiming[]): void {
  const speeds = load();
  for (const t of timing) {
    if (t.count < 1 || t.ms <= 0) continue;
    const current = t.ms / t.count;
    const previous = speeds[t.kind];
    // Smooth across runs so one unusually fast/slow run doesn't dominate.
    speeds[t.kind] = Math.round(previous ? previous * 0.5 + current * 0.5 : current);
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(speeds));
  } catch {
    /* storage unavailable: no estimates */
  }
}

/** Human estimate for a run, e.g. "≈ 3 min", or null when a speed is unknown. */
export function estimateFor(counts: Partial<Record<FileKind, number>>): string | null {
  const speeds = load();
  let ms = 0;
  for (const [kind, n] of Object.entries(counts) as [FileKind, number][]) {
    if (!n) continue;
    if (kind === 'other') continue; // sorted by type: effectively instant
    const per = speeds[kind];
    if (!per) return null;
    ms += per * n;
  }
  if (ms <= 0) return null;
  const secs = ms / 1000;
  if (secs < 60) return '< 1 min';
  if (secs < 3600) return `≈ ${Math.round(secs / 60)} min`;
  const h = Math.floor(secs / 3600);
  const m = Math.round((secs % 3600) / 60);
  return `≈ ${h} h ${m} min`;
}
