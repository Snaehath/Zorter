// Colour assignment for storage charts, shared so a file type has the same
// colour in the overview bar, the donut and the treemap legend.
import type { GroupTotal } from './spaceTypes';

export const SERIES = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-6', '--chart-7', '--chart-8'].map(
  (v) => `var(${v})`,
);
export const REST = 'var(--chart-rest)';

export interface Slice {
  label: string;
  bytes: number;
  files: number;
  color: string;
}

/**
 * The biggest file types get their own colour; everything else (including
 * the backend's own "Other" group) is folded into one grey "Other" slice, so
 * colours stay the same everywhere a scan is shown.
 */
export function typeSlices(groups: GroupTotal[], total: number, max = 7): Slice[] {
  const named = groups.filter((g) => g.group !== 'Other' && g.bytes > 0).slice(0, max);
  const out: Slice[] = named.map((g, i) => ({ label: g.group, bytes: g.bytes, files: g.files, color: SERIES[i] }));
  const used = named.reduce((a, g) => a + g.bytes, 0);
  const otherFiles = groups.filter((g) => !named.includes(g)).reduce((a, g) => a + g.files, 0);
  if (total - used > 0) out.push({ label: 'Other', bytes: total - used, files: otherFiles, color: REST });
  return out;
}

