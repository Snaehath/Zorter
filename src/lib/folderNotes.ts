// Connect the scan's insights to the folders on screen, so each folder can say
// how much of it can be freed and why ("Users · 39 GB can be freed").
import type { FolderEntry, Insight } from './spaceTypes';

export interface FolderNote {
  /** Bytes inside this folder that Zorter can move to the Recycle Bin. */
  freeable: number;
  /** Insight titles behind `freeable`, largest first. */
  reasons: string[];
  /** Explained-only insights inside this folder (Windows.old, AI models, …). */
  explained: string[];
}

const norm = (p: string) => p.toLowerCase().replace(/\\+$/, '');
/** `child` is `parent` or somewhere below it. */
const within = (child: string, parent: string) => child === parent || child.startsWith(`${parent}\\`);

export function folderNotes(entries: FolderEntry[], insights: Insight[]): Map<string, FolderNote> {
  const folders = entries.filter((e) => !e.is_files).map((e) => ({ e, p: norm(e.path) }));
  const notes = new Map<string, FolderNote & { byReason: Map<string, number> }>();

  for (const insight of insights) {
    for (const item of insight.items) {
      const ip = norm(item.path);
      for (const { e, p } of folders) {
        // The item is inside this folder, or this folder is inside the item
        // (e.g. browsing within a cache that is itself an insight).
        const bytes = within(ip, p) ? item.bytes : within(p, ip) ? e.size : 0;
        if (!bytes) continue;
        let n = notes.get(e.path);
        if (!n) {
          n = { freeable: 0, reasons: [], explained: [], byReason: new Map() };
          notes.set(e.path, n);
        }
        if (insight.safety === 'info' || item.locked) {
          if (!n.explained.includes(insight.title)) n.explained.push(insight.title);
        } else {
          n.freeable = Math.min(e.size, n.freeable + bytes);
          n.byReason.set(insight.title, (n.byReason.get(insight.title) ?? 0) + bytes);
        }
        break; // entries don't overlap: one folder per item
      }
    }
  }

  const out = new Map<string, FolderNote>();
  for (const [path, n] of notes) {
    out.set(path, {
      freeable: n.freeable,
      reasons: [...n.byReason.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t),
      explained: n.explained,
    });
  }
  return out;
}
