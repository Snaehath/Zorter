import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Copy,
  FileStack,
  Files,
  Folder,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Info,
  Lightbulb,
  LayoutGrid,
  Lock,
  PieChart,
  RotateCcw,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  Usb,
  X,
} from 'lucide-react';
import { listen } from '@tauri-apps/api/event';
import { toast } from 'sonner';
import { api, errorText } from '../lib/api';
import { bytes, duration, plural, relativeTime } from '../lib/format';
import { cx } from '../lib/cx';
import { spaceApi, useSpace } from '../lib/spaceContext';
import { folderNotes, type FolderNote } from '../lib/folderNotes';
import type { Drive, DuplicateReport, FolderEntry, FolderView, Insight, LargeFile, Safety, SpaceSummary } from '../lib/spaceTypes';
import { Button, Heading, Notice, Panel, SectionLabel, SegmentBar, Tip, type Tone } from '../components/kit';
import { AgeBars, SliceDetail, TypeDonut } from '../components/SpaceCharts';
import { FolderMap } from '../components/FolderMap';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { typeSlices } from '../lib/spaceSlices';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

type Tab = 'insights' | 'folders' | 'breakdown' | 'large' | 'duplicates';
const TABS: { id: Tab; label: string; icon: typeof Lightbulb }[] = [
  { id: 'insights', label: 'Insights', icon: Lightbulb },
  { id: 'folders', label: 'Folders', icon: LayoutGrid },
  { id: 'breakdown', label: 'Breakdown', icon: PieChart },
  { id: 'large', label: 'Large files', icon: FileStack },
  { id: 'duplicates', label: 'Duplicates', icon: Copy },
];

const SAFETY: Record<Safety, { tone: Tone; label: string; hint: string }> = {
  safe: {
    tone: 'ok',
    label: 'Safe to remove',
    hint: 'Rebuilt or re-downloaded automatically when needed',
  },
  review: {
    tone: 'warn',
    label: 'Review first',
    hint: 'Probably removable — check before you remove it',
  },
  info: {
    tone: 'info',
    label: 'Explained',
    hint: "Zorter won't remove this; follow the tip instead",
  },
};

const msTime = (ms: number) => (ms ? relativeTime(new Date(ms).toISOString()) : '—');

function SizeBar({ value, max, className }: { value: number; max: number; className?: string }) {
  return (
    <div className={cx('h-1.5 overflow-hidden rounded-full bg-line-soft', className)}>
      <div className="h-full rounded-full bg-accent/70" style={{ width: `${max ? Math.max(1, (value / max) * 100) : 0}%` }} />
    </div>
  );
}

// ---------------------------------------------------------------- cleanup

/** Selection of paths to recycle, with their sizes. */
type Selection = Map<string, number>;

function useSelection() {
  const [sel, setSel] = useState<Selection>(new Map());
  const toggle = (path: string, size: number) =>
    setSel((s) => {
      const n = new Map(s);
      if (n.has(path)) n.delete(path);
      else n.set(path, size);
      return n;
    });
  const setMany = (items: { path: string; size: number }[], on: boolean) =>
    setSel((s) => {
      const n = new Map(s);
      for (const i of items) {
        if (on) n.set(i.path, i.size);
        else n.delete(i.path);
      }
      return n;
    });
  return { sel, toggle, setMany, clear: () => setSel(new Map()) };
}

function CleanupBar({ sel, onDone }: { sel: Selection; onDone: () => void }) {
  const space = useSpace();
  const [busy, setBusy] = useState(false);
  const total = [...sel.values()].reduce((a, b) => a + b, 0);

  const undo = async (paths: string[]) => {
    const id = toast.loading('Restoring…');
    try {
      const r = await spaceApi.restore(paths);
      toast.success(`Restored ${plural(r.restored, 'item')}`, {
        id,
        description: r.missing ? `${plural(r.missing, 'item')} were no longer in the Recycle Bin.` : 'Rescan to refresh the numbers.',
      });
    } catch (e) {
      toast.error("Couldn't restore", { id, description: errorText(e) });
    }
  };

  const recycle = async () => {
    setBusy(true);
    try {
      const r = await spaceApi.recycle([...sel.keys()]);
      space.updateSummary(r.summary);
      onDone();
      const failed = r.failed.length
        ? `${plural(r.failed.length, 'item')} couldn't be moved — ${r.failed
            .slice(0, 2)
            .map((f) => `${f.path.split('\\').pop()}: ${f.reason}`)
            .join('; ')}${r.failed.length > 2 ? '…' : ''}`
        : null;
      if (r.recycled.length) {
        toast.success(`${bytes(r.freed)} moved to the Recycle Bin`, {
          description: failed ?? 'Empty the Recycle Bin to get the space back.',
          action: { label: 'Undo', onClick: () => void undo(r.recycled) },
          duration: 15000,
        });
      } else {
        toast.error('Nothing was moved', { description: failed ?? undefined, duration: 15000 });
      }
    } catch (e) {
      toast.error("Couldn't move to the Recycle Bin", { description: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  if (sel.size === 0) return null;
  return (
    <div className="sticky bottom-0 z-10 -mx-1 mb-2 mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-accent/40 bg-panel/95 px-4 py-3 shadow-lg backdrop-blur">
      <span className="flex-1 text-[13px]">
        <b>{plural(sel.size, 'item')}</b> selected · <span className="text-ok">{bytes(total)}</span>
      </span>
      <Button icon={X} onClick={onDone} disabled={busy}>
        Clear
      </Button>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="danger" icon={Trash2} busy={busy}>
            Move to Recycle Bin
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Move {plural(sel.size, 'item')} to the Recycle Bin?</AlertDialogTitle>
            <AlertDialogDescription>
              {bytes(total)} will be moved. You can bring it back with Undo or from the Recycle Bin; the space is freed once you empty it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void recycle()}>
              <Trash2 /> Move to Recycle Bin
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Check({ on, onChange, label }: { on: boolean; onChange: () => void; label?: string }) {
  return <Checkbox checked={on} onCheckedChange={onChange} aria-label={label ?? 'Select'} className="shrink-0" />;
}

/** Shown instead of a checkbox for items Zorter won't remove. */
function Locked({ reason }: { reason: string }) {
  return (
    <Tip content={reason}>
      <span className="flex size-4 shrink-0 items-center justify-center text-faint">
        <Lock size={14} />
      </span>
    </Tip>
  );
}

function RevealButton({ path }: { path: string }) {
  return (
    <Tip content="Show in File Explorer">
      <button
        type="button"
        onClick={() => void api.reveal(path)}
        aria-label="Show in File Explorer"
        className="shrink-0 rounded-md p-1 text-faint hover:bg-raised hover:text-text"
      >
        <FolderOpen size={15} />
      </button>
    </Tip>
  );
}

// ---------------------------------------------------------------- picker

function TargetPicker() {
  const space = useSpace();
  const [drives, setDrives] = useState<Drive[] | null>(null);

  useEffect(() => {
    void spaceApi.drives().then(setDrives, () => setDrives([]));
  }, [space.revision]);

  const pickFolder = async () => {
    const dir = await api.pickDirectory();
    if (dir) void space.startScan(dir);
  };

  return (
    <div className="mb-5 flex flex-wrap gap-2.5">
      {(drives ?? []).map((d) => {
        const used = d.total - d.free;
        const full = d.free / d.total < 0.1;
        const active = space.summary?.root.toLowerCase() === d.mount.toLowerCase();
        const Icon = d.removable ? Usb : HardDrive;
        return (
          <Tip key={d.mount} content={`${d.name || 'Disk'} · ${bytes(d.free)} free of ${bytes(d.total)} · click to scan`}>
            <button
              type="button"
              disabled={space.running}
              onClick={() => void space.startScan(d.mount)}
              className={cx(
                'flex w-[210px] items-center gap-3 rounded-xl border bg-panel px-3.5 py-2.5 text-left transition-colors disabled:opacity-60',
                active ? 'border-accent/70 bg-accent/5' : 'border-line hover:border-accent/40',
              )}
            >
              <Icon size={18} className={active ? 'text-accent' : 'text-dim'} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between text-[13px]">
                  <span className="font-semibold">{d.mount.replace(/\\$/, '')}</span>
                  <span className={cx('text-[12px]', full ? 'text-bad' : 'text-dim')}>{bytes(d.free)} free</span>
                </div>
                <SizeBar value={used} max={d.total} className={cx('mt-1.5', full && '[&>div]:bg-bad')} />
              </div>
            </button>
          </Tip>
        );
      })}
      <button
        type="button"
        disabled={space.running}
        onClick={() => void pickFolder()}
        className="flex items-center gap-2 rounded-xl border border-dashed border-line px-4 text-[13px] text-dim transition-colors hover:border-accent/40 hover:text-text disabled:opacity-60"
      >
        <FolderSearch size={16} /> Folder…
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- tabs

function SmallButton({ onClick, children, active }: { onClick: () => void; children: ReactNode; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'flex items-center gap-1 rounded-md px-2 py-1 text-[12px] transition-colors hover:bg-raised hover:text-text',
        active ? 'text-ok' : 'text-dim',
      )}
    >
      {children}
    </button>
  );
}

const EDGE: Record<Safety, string> = { safe: 'bg-ok', review: 'bg-warn', info: 'bg-accent/60' };

function InsightCard({ insight, sel }: { insight: Insight; sel: ReturnType<typeof useSelection> }) {
  const [open, setOpen] = useState(false);
  const removable = insight.items.filter((i) => !i.locked).map((i) => ({ path: i.path, size: i.bytes }));
  const chosen = removable.filter((i) => sel.sel.has(i.path));
  const allOn = removable.length > 0 && chosen.length === removable.length;

  return (
    <Panel className="relative mb-2.5 overflow-hidden">
      <span className={cx('absolute inset-y-0 left-0 w-[3px]', EDGE[insight.safety])} />
      <div className="flex items-start gap-4 py-3.5 pl-5 pr-4">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{insight.title}</div>
          <p className="mt-0.5 text-[13px] leading-relaxed text-dim">{insight.detail}</p>
          {insight.hint && <p className="mt-1 text-[13px] text-accent">→ {insight.hint}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end">
          <div className="text-[18px] font-bold leading-tight">{bytes(insight.bytes)}</div>
          <div className="mt-1 flex items-center">
            {removable.length > 0 && (
              <SmallButton onClick={() => sel.setMany(removable, !allOn)} active={allOn}>
                {allOn ? <CircleCheck size={13} /> : <Square size={13} />}
                {allOn ? 'Selected' : 'Select'}
              </SmallButton>
            )}
            <SmallButton onClick={() => setOpen((o) => !o)}>
              {plural(insight.items.length, 'item')}
              <ChevronDown size={13} className={cx('transition-transform', open && 'rotate-180')} />
            </SmallButton>
          </div>
        </div>
      </div>
      {open && (
        <div className="max-h-[300px] overflow-y-auto border-t border-line-soft bg-bg/30">
          {insight.items.map((item) => (
            <div key={item.path} className="flex items-center gap-3 border-b border-line-soft px-5 py-1.5 text-[13px] last:border-b-0">
              {item.locked ? (
                <Locked reason={item.locked} />
              ) : (
                <Check on={sel.sel.has(item.path)} onChange={() => sel.toggle(item.path, item.bytes)} />
              )}
              <span className="min-w-0 flex-1 truncate text-dim" title={item.locked ?? item.path}>
                {item.path}
              </span>
              <span className="w-20 shrink-0 text-right">{bytes(item.bytes)}</span>
              <RevealButton path={item.path} />
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function InsightsTab() {
  const { summary } = useSpace();
  const sel = useSelection();
  const [filter, setFilter] = useState<Safety | 'all'>('all');
  if (!summary) return null;
  const sum = (s: Safety) => summary.insights.filter((i) => i.safety === s).reduce((a, i) => a + i.bytes, 0);
  const shown = filter === 'all' ? summary.insights : summary.insights.filter((i) => i.safety === filter);
  return (
    <>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={filter}
        onValueChange={(v) => v && setFilter(v as Safety | 'all')}
        className="mb-3"
      >
        <ToggleGroupItem value="all" className="px-3 text-[12px]">
          All
        </ToggleGroupItem>
        {(['safe', 'review', 'info'] as const).map((s) => (
          <Tip key={s} content={SAFETY[s].hint}>
            <ToggleGroupItem value={s} className="gap-2 px-3 text-[12px]">
              <span className={cx('h-2 w-2 rounded-full', EDGE[s])} />
              {SAFETY[s].label} · {bytes(sum(s))}
            </ToggleGroupItem>
          </Tip>
        ))}
      </ToggleGroup>
      {shown.length === 0 ? (
        <Panel className="px-6 py-10 text-center text-dim">Nothing worth cleaning here.</Panel>
      ) : (
        shown.map((i) => <InsightCard key={i.id} insight={i} sel={sel} />)
      )}
      <CleanupBar sel={sel.sel} onDone={sel.clear} />
    </>
  );
}

type SortKey = 'size' | 'name' | 'files' | 'newest';

function SortHead({
  label,
  k,
  sort,
  onSort,
  className,
}: {
  label: string;
  k: SortKey;
  sort: { key: SortKey; desc: boolean };
  onSort: (k: SortKey) => void;
  className?: string;
}) {
  const on = sort.key === k;
  const Arrow = on && !sort.desc ? ArrowUp : ArrowDown;
  const right = className?.includes('text-right');
  return (
    <TableHead className={cx('h-9 text-[12px] font-normal text-faint', className)}>
      <button
        type="button"
        onClick={() => onSort(k)}
        className={cx('inline-flex items-center gap-1 hover:text-text', on && 'text-text', right && 'flex-row-reverse')}
      >
        {label}
        <Arrow size={12} className={on ? 'opacity-100' : 'opacity-0'} />
      </button>
    </TableHead>
  );
}

function FoldersTab() {
  const { summary, revision } = useSpace();
  const [path, setPath] = useState<string | null>(null);
  const [view, setView] = useState<{
    key: string;
    data: FolderView | null;
    error: string | null;
  } | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'size', desc: true });
  const sel = useSelection();
  const key = `${revision}|${path ?? ''}`;

  useEffect(() => {
    let alive = true;
    spaceApi.folder(path).then(
      (data) => alive && setView({ key, data, error: null }),
      (e: unknown) => alive && setView({ key, data: null, error: errorText(e) }),
    );
    return () => {
      alive = false;
    };
  }, [path, key]);

  const current = view?.key === key ? view : null;
  const v = current?.data;
  const notes = useMemo(() => (v && summary ? folderNotes(v.entries, summary.insights) : new Map<string, FolderNote>()), [v, summary]);
  const rows = useMemo(() => {
    if (!v) return [];
    const dir = sort.desc ? -1 : 1;
    const val = (e: FolderEntry) =>
      sort.key === 'name' ? e.name.toLowerCase() : sort.key === 'files' ? e.files : sort.key === 'newest' ? e.newest_ms : e.size;
    return [...v.entries].sort((a, b) => (val(a) < val(b) ? -dir : val(a) > val(b) ? dir : 0));
  }, [v, sort]);
  if (!summary) return null;
  if (current?.error)
    return (
      <Notice tone="bad" title="Couldn't open folder">
        {current.error}
      </Notice>
    );
  if (!v) return <Panel className="animate-pulse px-6 py-8 text-dim">Loading…</Panel>;

  const root = summary.root.replace(/\\$/, '');
  const rel = v.path.slice(root.length).split('\\').filter(Boolean);
  const crumbs = [
    { name: root, path: null as string | null },
    ...rel.map((name, i) => ({ name, path: [root, ...rel.slice(0, i + 1)].join('\\') })),
  ];
  const max = v.entries.reduce((m, e) => Math.max(m, e.size), 0);
  const open = (p: string | null) => {
    setPath(p);
    setHovered(null);
    sel.clear();
  };
  const up = crumbs.length > 1 ? crumbs[crumbs.length - 2].path : undefined;
  const onSort = (k: SortKey) => setSort((s) => ({ key: k, desc: s.key === k ? !s.desc : k !== 'name' }));
  const freeableHere = [...notes.values()].reduce((a, n) => a + n.freeable, 0);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tip content="Up one folder">
          <span>
            <Button
              icon={ArrowUp}
              onClick={() => up !== undefined && open(up)}
              disabled={up === undefined}
              className="h-8 px-2.5"
              aria-label="Up one folder"
            />
          </span>
        </Tip>
        <Breadcrumb className="min-w-0 flex-1">
          <BreadcrumbList className="flex-nowrap text-[13px]">
            {crumbs.map((c, i) => (
              <Fragment key={c.path ?? 'root'}>
                {i > 0 && <BreadcrumbSeparator />}
                <BreadcrumbItem className="min-w-0">
                  {i === crumbs.length - 1 ? (
                    <BreadcrumbPage className="truncate font-semibold text-text">{c.name}</BreadcrumbPage>
                  ) : (
                    <BreadcrumbLink asChild>
                      <button type="button" onClick={() => open(c.path)} className="truncate text-dim hover:text-text">
                        {c.name}
                      </button>
                    </BreadcrumbLink>
                  )}
                </BreadcrumbItem>
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
        <span className="text-[13px] text-dim">
          <span className="font-semibold text-text">{bytes(v.size)}</span> · {plural(v.files, 'file')}
          {freeableHere > 0 && <span className="text-ok"> · {bytes(freeableHere)} can be freed</span>}
        </span>
      </div>

      <FolderMap view={v} notes={notes} hovered={hovered} onHover={setHovered} onOpen={open} />

      <Panel className="overflow-hidden">
        <Table className="text-[13px]">
          <TableHeader>
            <TableRow className="border-line-soft hover:bg-transparent">
              <TableHead className="w-10" />
              <SortHead label="Name" k="name" sort={sort} onSort={onSort} />
              <SortHead label="Size" k="size" sort={sort} onSort={onSort} className="w-[220px] text-right" />
              <SortHead label="Files" k="files" sort={sort} onSort={onSort} className="hidden w-28 text-right md:table-cell" />
              <SortHead label="Last change" k="newest" sort={sort} onSort={onSort} className="hidden w-32 text-right lg:table-cell" />
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((e) => {
              const note = notes.get(e.path);
              return (
                <TableRow
                  key={e.path + e.name}
                  onMouseEnter={() => setHovered(e.path)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() => !e.is_files && open(e.path)}
                  data-state={hovered === e.path ? 'selected' : undefined}
                  className={cx('border-line-soft data-[state=selected]:bg-raised', !e.is_files && 'cursor-pointer')}
                >
                  <TableCell onClick={(ev) => ev.stopPropagation()}>
                    {e.locked ? (
                      <Locked reason={e.locked} />
                    ) : (
                      <Check on={sel.sel.has(e.path)} onChange={() => sel.toggle(e.path, e.size)} label={`Select ${e.name}`} />
                    )}
                  </TableCell>
                  <TableCell className="max-w-0">
                    <div className="flex items-center gap-2">
                      {e.is_files ? (
                        <Files size={15} className="shrink-0 text-faint" />
                      ) : (
                        <Folder size={15} className="shrink-0 text-accent" />
                      )}
                      <span className={cx('truncate', e.is_files ? 'text-dim' : 'text-text')}>{e.name}</span>
                      {e.denied && (
                        <Tip content="Some folders inside couldn't be read without admin rights, so this size may be low.">
                          <CircleAlert size={13} className="shrink-0 text-warn" />
                        </Tip>
                      )}
                      {note && note.freeable > 0 && (
                        <Tip content={`Can be freed: ${note.reasons.join(', ')}`}>
                          <span className="shrink-0 rounded-full bg-ok/15 px-2 py-0.5 text-[11px] text-ok">
                            {bytes(note.freeable)} can be freed
                          </span>
                        </Tip>
                      )}
                      {note && note.freeable === 0 && note.explained.length > 0 && (
                        <Tip content={`Explained in Insights: ${note.explained.join(', ')}`}>
                          <span className="shrink-0 truncate rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                            {note.explained[0]}
                          </span>
                        </Tip>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-3">
                      <SizeBar value={e.size} max={max} className="hidden w-20 sm:block" />
                      <span className="w-[72px] text-right font-semibold">{bytes(e.size)}</span>
                      <span className="w-9 text-right text-[12px] text-faint">{v.size ? Math.round((e.size / v.size) * 100) : 0}%</span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-right text-[12px] text-faint md:table-cell">
                    {e.is_files ? '' : e.files.toLocaleString()}
                  </TableCell>
                  <TableCell className="hidden text-right text-[12px] text-faint lg:table-cell">
                    {e.is_files ? '' : msTime(e.newest_ms)}
                  </TableCell>
                  <TableCell onClick={(ev) => ev.stopPropagation()}>{!e.is_files && <RevealButton path={e.path} />}</TableCell>
                </TableRow>
              );
            })}
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-6 text-center text-dim">
                  Empty folder.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Panel>
      <CleanupBar sel={sel.sel} onDone={sel.clear} />
    </>
  );
}

function BreakdownTab() {
  const { summary: s } = useSpace();
  if (!s) return null;
  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
      <Panel className="px-5 py-4">
        <SectionLabel className="mb-4">WHAT'S USING THE SPACE</SectionLabel>
        <TypeDonut groups={s.groups} total={s.size} />
      </Panel>
      <Panel className="px-5 py-4">
        <SectionLabel className="mb-2">WHEN FILES LAST CHANGED</SectionLabel>
        <AgeBars ages={s.ages} total={s.size} />
        <p className="mt-2 text-[12px] text-faint">Files untouched for years are often old downloads, exports and backups.</p>
      </Panel>
    </div>
  );
}

function LargeFilesTab() {
  const { revision } = useSpace();
  const [files, setFiles] = useState<{ rev: number; list: LargeFile[] } | null>(null);
  const [filter, setFilter] = useState('');
  const sel = useSelection();

  useEffect(() => {
    let alive = true;
    void spaceApi.largeFiles(500).then((list) => alive && setFiles({ rev: revision, list }));
    return () => {
      alive = false;
    };
  }, [revision]);

  const list = files?.rev === revision ? files.list : null;
  if (!list) return <Panel className="animate-pulse px-6 py-8 text-dim">Loading…</Panel>;
  const q = filter.trim().toLowerCase();
  const shown = q ? list.filter((f) => f.path.toLowerCase().includes(q)) : list;
  const max = list[0]?.size ?? 0;

  return (
    <>
      <div className="mb-3 flex items-center gap-3">
        <label className="flex flex-1 items-center gap-2 rounded-lg border border-line bg-panel px-3 py-1.5">
          <Search size={15} className="text-faint" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by name or folder (e.g. .mp4, Downloads)"
            className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
          />
        </label>
        <span className="text-[13px] text-dim">
          {plural(shown.length, 'file')} over 50 MB · {bytes(shown.reduce((a, f) => a + f.size, 0))}
        </span>
      </div>
      <Panel className="overflow-hidden">
        {shown.slice(0, 300).map((f) => (
          <div key={f.path} className="flex items-center gap-3 border-b border-line-soft px-4 py-2 text-[13px] last:border-b-0">
            {f.locked ? <Locked reason={f.locked} /> : <Check on={sel.sel.has(f.path)} onChange={() => sel.toggle(f.path, f.size)} />}
            <span className="min-w-0 flex-1" title={f.locked ?? f.path}>
              <span className="block truncate">{f.path.split('\\').pop()}</span>
              <span className="block truncate text-[12px] text-faint">{f.path.slice(0, f.path.lastIndexOf('\\'))}</span>
            </span>
            <SizeBar value={f.size} max={max} className="hidden w-28 sm:block" />
            <span className="w-20 shrink-0 text-right font-semibold">{bytes(f.size)}</span>
            <span className="hidden w-28 shrink-0 whitespace-nowrap text-right text-[12px] text-faint md:block">
              {msTime(f.modified_ms)}
            </span>
            <RevealButton path={f.path} />
          </div>
        ))}
        {shown.length === 0 && <div className="px-4 py-6 text-center text-dim">No files over 50 MB match.</div>}
      </Panel>
      <CleanupBar sel={sel.sel} onDone={sel.clear} />
    </>
  );
}

function DuplicatesTab() {
  const { revision } = useSpace();
  const [report, setReport] = useState<{
    rev: number;
    data: DuplicateReport;
  } | null>(null);
  const [running, setRunning] = useState(false);
  const [checked, setChecked] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const sel = useSelection();

  useEffect(() => {
    if (!running) return;
    const un = listen<number>('space:duplicates', (e) => setChecked(e.payload));
    return () => void un.then((f) => f());
  }, [running]);

  const find = async () => {
    setRunning(true);
    setChecked(0);
    setError(null);
    sel.clear();
    try {
      setReport({ rev: revision, data: await spaceApi.duplicates() });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRunning(false);
    }
  };

  const data = report?.rev === revision ? report.data : null;
  // After a cleanup, hide paths that are gone.
  const sets = (data?.sets ?? []).filter((s) => s.paths.length > 1);

  return (
    <>
      <Panel className="mb-4 flex flex-wrap items-center gap-4 px-5 py-4">
        <div className="min-w-[240px] flex-1 text-[13px] text-dim">
          Finds byte-identical copies of your own files over 1 MB. Files inside apps, caches and environments are left out, and hard links
          (one file in two places) don't count.
        </div>
        {running ? (
          <>
            <span className="text-[13px] text-dim">Comparing… {checked.toLocaleString()} checked</span>
            <Button variant="danger" icon={Square} onClick={() => void spaceApi.cancel()}>
              Stop
            </Button>
          </>
        ) : (
          <Button variant="primary" icon={Copy} onClick={() => void find()}>
            {data ? 'Search again' : 'Find duplicates'}
          </Button>
        )}
      </Panel>
      {error && (
        <Notice tone="bad" title="Couldn't search for duplicates">
          {error}
        </Notice>
      )}
      {data && (
        <div className="mb-3 text-[13px] text-dim">
          {sets.length === 0 ? (
            'No duplicates found.'
          ) : (
            <>
              <b className="text-text">{plural(sets.length, 'set')}</b> of copies — <span className="text-warn">{bytes(data.wasted)}</span>{' '}
              could be freed by keeping one of each. The oldest copy is marked “keep”.
            </>
          )}
          {data.cancelled && ' (stopped early — results are partial)'}
        </div>
      )}
      {sets.slice(0, 200).map((s) => (
        <Panel key={s.paths[0]} className="mb-2 overflow-hidden">
          <div className="flex items-center gap-3 border-b border-line-soft px-4 py-2 text-[13px]">
            <span className="flex-1 truncate font-semibold">{s.paths[0].split('\\').pop()}</span>
            <span className="text-dim">
              {s.paths.length} copies × {bytes(s.size)}
            </span>
            <Button
              className="py-0.5 text-[12px]"
              onClick={() =>
                sel.setMany(
                  s.paths.slice(1).map((path) => ({ path, size: s.size })),
                  true,
                )
              }
            >
              Select extra copies
            </Button>
          </div>
          {s.paths.map((p, i) => (
            <div key={p} className="flex items-center gap-3 px-4 py-1.5 text-[13px]">
              <Check on={sel.sel.has(p)} onChange={() => sel.toggle(p, s.size)} />
              <span className="min-w-0 flex-1 truncate text-dim" title={p}>
                {p}
              </span>
              {i === 0 && <span className="shrink-0 text-[12px] text-ok">keep (oldest)</span>}
              <RevealButton path={p} />
            </div>
          ))}
        </Panel>
      ))}
      <CleanupBar sel={sel.sel} onDone={sel.clear} />
    </>
  );
}

// ---------------------------------------------------------------- screen

function Overview({ s }: { s: SpaceSummary }) {
  const reclaim = s.insights.filter((i) => i.safety !== 'info').reduce((a, i) => a + i.bytes, 0);
  const slices = typeSlices(s.groups, s.size);
  const notes = [
    s.denied_dirs > 0 && `${plural(s.denied_dirs, 'folder')} couldn't be read without admin rights`,
    s.cloud_files > 0 && `${bytes(s.cloud_bytes)} is online-only and not on this disk`,
    `Scan took ${duration(s.elapsed_ms)}`,
  ].filter(Boolean) as string[];

  return (
    <Panel className="mb-5 px-6 py-5">
      <div className="flex items-end justify-between gap-6">
        <div>
          <Tip
            side="bottom"
            content={
              <ul className="space-y-0.5">
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            }
          >
            <div className="flex w-fit cursor-default items-center gap-1.5 text-[12px] text-faint">
              {s.root} · {relativeTime(s.scanned_at)}
              <Info size={12} />
            </div>
          </Tip>
          <div className="mt-1.5 text-[30px] font-bold leading-none">{bytes(s.size)}</div>
          <div className="mt-1.5 text-[13px] text-dim">
            {s.files.toLocaleString()} files · {s.dirs.toLocaleString()} folders
          </div>
        </div>
        <div className="text-right">
          <div className="text-[12px] text-faint">Can be freed</div>
          <div className="mt-1.5 text-[30px] font-bold leading-none text-ok">{bytes(reclaim)}</div>
          {s.drive_free != null && <div className="mt-1.5 text-[13px] text-dim">{bytes(s.drive_free)} free now</div>}
        </div>
      </div>
      <div className="mt-5 flex h-3 gap-[2px] overflow-hidden rounded-full">
        {slices.map((g) => (
          <Tip key={g.label} content={<SliceDetail slice={g} total={s.size} />}>
            <div
              className="h-full min-w-[3px] transition-[filter] hover:brightness-125"
              style={{ flexGrow: g.bytes, background: g.color }}
            />
          </Tip>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[12px]">
        {slices.map((g) => (
          <span key={g.label} className="flex items-center gap-1.5 text-dim">
            <span className="h-2 w-2 rounded-full" style={{ background: g.color }} />
            {g.label} <span className="text-text">{bytes(g.bytes)}</span>
          </span>
        ))}
      </div>
    </Panel>
  );
}

export function StorageScreen() {
  const space = useSpace();
  const [tab, setTab] = useState<Tab>('insights');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!space.running) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [space.running]);

  const s = space.summary;
  const p = space.progress;

  return (
    <div className="screen-in">
      <Heading icon={HardDrive} title="Storage">
        {s && !space.running && (
          <Button icon={RotateCcw} onClick={() => void space.startScan(s.root)}>
            Rescan
          </Button>
        )}
      </Heading>

      <TargetPicker />

      {space.error && (
        <div className="mb-5">
          <Notice tone="bad" title="Scan failed">
            {space.error}
          </Notice>
        </div>
      )}

      {space.running && (
        <Panel className="mb-5 px-6 py-5">
          <div className="mb-3 flex items-center gap-3">
            <span className="font-semibold">Scanning {space.target}</span>
            <span className="text-[13px] text-dim">{space.startedAt ? duration(now - space.startedAt) : ''}</span>
            <Button variant="danger" icon={Square} onClick={() => void space.cancelScan()} busy={space.cancelling} className="ml-auto">
              {space.cancelling ? 'Stopping…' : 'Stop'}
            </Button>
          </div>
          <SegmentBar value={0} indeterminate />
          <div className="mt-3 flex flex-wrap gap-6 text-[13px] text-dim">
            <span>
              <b className="text-text">{(p?.files ?? 0).toLocaleString()}</b> files
            </span>
            <span>
              <b className="text-text">{bytes(p?.bytes ?? 0)}</b> counted
            </span>
          </div>
          <div className="mt-1 truncate text-[12px] text-faint">{p?.current}</div>
        </Panel>
      )}

      {!s && !space.running && (
        <Panel className="px-6 py-12 text-center">
          <ShieldCheck className="mx-auto mb-3 text-accent" size={28} />
          <div className="text-dim">Pick a drive to see what's using the space.</div>
          <div className="mt-1 text-[12px] text-faint">Nothing is removed unless you choose to — and then only to the Recycle Bin.</div>
        </Panel>
      )}

      {s && (
        <>
          <Overview s={s} />

          <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
            <TabsList variant="line" className="mb-3 h-auto w-full justify-start gap-1 border-b border-line-soft pb-1.5">
              {TABS.map(({ id, label, icon: Icon }) => (
                <TabsTrigger key={id} value={id} className="flex-none px-3 py-1.5 text-[13px] after:bg-accent">
                  <Icon size={15} />
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="insights">
              <InsightsTab />
            </TabsContent>
            <TabsContent value="folders">
              <FoldersTab />
            </TabsContent>
            <TabsContent value="breakdown">
              <BreakdownTab />
            </TabsContent>
            <TabsContent value="large">
              <LargeFilesTab />
            </TabsContent>
            <TabsContent value="duplicates">
              <DuplicatesTab />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
