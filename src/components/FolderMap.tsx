// Size map of one folder: a squarified treemap of its entries, with each big
// tile showing its own largest subfolders inside, so you can see (and click)
// two levels at once.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, MousePointerClick } from 'lucide-react';
import { bytes, plural } from '@/lib/format';
import type { FolderNote } from '@/lib/folderNotes';
import { SERIES } from '@/lib/spaceSlices';
import type { FolderEntry, FolderView } from '@/lib/spaceTypes';
import { squarify } from '@/lib/treemap';
import { cx } from '@/lib/cx';

const HEADER = 38; // px reserved at the top of a tile for its name and size
const GAP = 3;

/** What the hover bar under the map describes. */
interface Hover {
  name: string;
  path: string;
  size: number;
  files?: number;
  note?: FolderNote;
  openable: boolean;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // Measure before the first paint so the map never flashes empty.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.floor(el.clientWidth));
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

const mix = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

export function FolderMap({
  view,
  notes,
  hovered,
  onHover,
  onOpen,
  height = 340,
}: {
  view: FolderView;
  notes: Map<string, FolderNote>;
  /** Path highlighted from outside (e.g. the table under the map). */
  hovered: string | null;
  onHover: (path: string | null) => void;
  onOpen: (path: string) => void;
  height?: number;
}) {
  const [ref, width] = useWidth();
  const [info, setInfo] = useState<Hover | null>(null);
  const tiles = useMemo(
    () => (width ? squarify(view.entries.slice(0, 80), (e) => e.size, width, height) : []),
    [view.entries, width, height],
  );

  const enter = (h: Hover | null, entryPath: string | null) => {
    setInfo(h);
    onHover(entryPath);
  };

  return (
    <div className="mb-4">
      <div
        ref={ref}
        className="relative overflow-hidden rounded-xl border border-line bg-bg"
        style={{ height }}
        onMouseLeave={() => enter(null, null)}
      >
        {tiles.map((t, i) => (
          <Tile
            key={t.item.path + t.item.name}
            e={t.item}
            x={t.x}
            y={t.y}
            w={t.w}
            h={t.h}
            color={t.item.is_files ? 'var(--chart-rest)' : SERIES[i % SERIES.length]}
            total={view.size}
            note={notes.get(t.item.path)}
            lit={hovered === t.item.path}
            onEnter={enter}
            onOpen={onOpen}
          />
        ))}
      </div>
      <HoverBar info={info} total={view.size} />
    </div>
  );
}

function Tile({
  e,
  x,
  y,
  w,
  h,
  color,
  total,
  note,
  lit,
  onEnter,
  onOpen,
}: {
  e: FolderEntry;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  total: number;
  note?: FolderNote;
  lit: boolean;
  onEnter: (h: Hover | null, entryPath: string | null) => void;
  onOpen: (path: string) => void;
}) {
  const showHeader = w >= 56 && h >= 30;
  const nested = !e.is_files && e.children.length > 0 && w >= 120 && h >= 96;
  const self: Hover = { name: e.name, path: e.path, size: e.size, files: e.is_files ? undefined : e.files, note, openable: !e.is_files };

  // Inner layout: the largest subfolders plus one "everything else" block.
  const inner = useMemo(() => {
    if (!nested) return [];
    // Only a few big subfolders, so the map stays readable; the rest is one block.
    const big = e.children.filter((c) => c.size >= e.size * 0.1).slice(0, 4);
    const shown = big.reduce((a, c) => a + c.size, 0);
    const items = [
      ...big.map((c) => ({ ...c, rest: false })),
      { name: 'Other files and folders', size: Math.max(0, e.size - shown), rest: true },
    ].filter((c) => c.size > 0);
    return squarify(items, (c) => c.size, w - GAP * 2, h - HEADER - GAP);
  }, [nested, e.children, e.size, w, h]);

  return (
    <div
      role={e.is_files ? undefined : 'button'}
      tabIndex={e.is_files ? -1 : 0}
      onClick={() => !e.is_files && onOpen(e.path)}
      onKeyDown={(k) => k.key === 'Enter' && !e.is_files && onOpen(e.path)}
      onMouseEnter={() => onEnter(self, e.path)}
      className={cx(
        'absolute overflow-hidden rounded-[5px] outline-offset-[-2px] transition-[box-shadow,filter]',
        e.is_files ? 'cursor-default' : 'cursor-pointer hover:brightness-110',
        lit && 'shadow-[inset_0_0_0_2px_var(--color-text)]',
      )}
      style={{
        left: x + 1,
        top: y + 1,
        width: Math.max(0, w - 2),
        height: Math.max(0, h - 2),
        background: e.is_files ? `repeating-linear-gradient(135deg, ${mix(color, 55)} 0 6px, ${mix(color, 35)} 6px 12px)` : mix(color, 26),
        borderTop: e.is_files ? undefined : `3px solid ${color}`,
      }}
    >
      {showHeader && (
        <div className="flex items-start gap-2 px-2 pt-1.5 text-[12px] leading-tight">
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold text-text">{e.name}</div>
            <div className="text-text/65">
              {bytes(e.size)}
              {w >= 150 && <span className="text-text/45"> · {pct(e.size, total)}</span>}
            </div>
          </div>
          {note && note.freeable > 0 && w >= 130 && (
            <span className="flex shrink-0 items-center gap-1 rounded-full bg-ok/20 px-1.5 py-0.5 text-[11px] font-semibold text-ok">
              <ArrowDownToLine size={11} />
              {bytes(note.freeable)}
            </span>
          )}
        </div>
      )}
      {inner.map((c) => {
        const childPath = `${e.path}\\${c.item.name}`;
        const label = c.w >= 64 && c.h >= 28;
        return (
          <div
            key={c.item.name}
            onClick={(ev) => {
              ev.stopPropagation();
              if (!c.item.rest) onOpen(childPath);
            }}
            onMouseEnter={() =>
              onEnter(
                c.item.rest
                  ? { name: `${e.name} · other files and folders`, path: e.path, size: c.item.size, openable: true }
                  : { name: `${e.name} › ${c.item.name}`, path: childPath, size: c.item.size, openable: true },
                e.path,
              )
            }
            onMouseLeave={() => onEnter(self, e.path)}
            className={cx(
              'absolute overflow-hidden rounded-[3px] px-1.5 py-1 text-[11px] leading-tight transition-[filter] hover:brightness-125',
              c.item.rest ? 'cursor-pointer' : 'cursor-zoom-in',
            )}
            style={{
              left: GAP + c.x + 1,
              top: HEADER + c.y + 1,
              width: Math.max(0, c.w - 2),
              height: Math.max(0, c.h - 2),
              background: c.item.rest ? mix(color, 12) : mix(color, 34),
            }}
          >
            {label && (
              <>
                <div className={cx('truncate', c.item.rest ? 'text-text/45' : 'text-text/90')}>{c.item.rest ? 'other' : c.item.name}</div>
                {c.h >= 40 && <div className="text-text/55">{bytes(c.item.size)}</div>}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

const pct = (part: number, total: number) => {
  if (!total) return '0%';
  const p = (part / total) * 100;
  return p < 1 ? '<1%' : `${Math.round(p)}%`;
};

function HoverBar({ info, total }: { info: Hover | null; total: number }) {
  return (
    <div className="mt-2 flex min-h-[22px] items-center gap-2 px-1 text-[12px] text-dim">
      {info ? (
        <>
          <span className="truncate font-semibold text-text">{info.name}</span>
          <span className="shrink-0">
            {bytes(info.size)} · {pct(info.size, total)} of this folder
            {info.files != null && ` · ${plural(info.files, 'file')}`}
          </span>
          {info.note && info.note.freeable > 0 && (
            <span className="shrink-0 text-ok">
              · {bytes(info.note.freeable)} can be freed ({info.note.reasons.slice(0, 2).join(', ')})
            </span>
          )}
          {info.note && info.note.freeable === 0 && info.note.explained.length > 0 && (
            <span className="shrink-0 text-accent">· {info.note.explained[0]}</span>
          )}
          {info.openable && <span className="ml-auto shrink-0 text-faint">click to open</span>}
        </>
      ) : (
        <span className="flex items-center gap-1.5 text-faint">
          <MousePointerClick size={13} /> Hover a block for details, click to open it. Big folders show what's inside them.
        </span>
      )}
    </div>
  );
}
