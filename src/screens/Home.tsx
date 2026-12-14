import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  Check,
  CircleAlert,
  Files,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Layers,
  Search,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useStore } from '../lib/storeContext';
import { spaceApi, useSpace } from '../lib/spaceContext';
import type { Drive } from '../lib/spaceTypes';
import { handOffSearch } from '../lib/searchHandoff';
import { Input } from '@/components/ui/input';
import { folderPreview } from '../lib/previewCache';
import { bytes, plural } from '../lib/format';
import type { AnalyzePreview } from '../lib/types';
import { Button, Logo, Panel, Tip } from '../components/kit';
import { cx } from '../lib/cx';

type StepState = 'done' | 'current' | 'todo';

const BAR: Record<StepState, string> = { done: 'bg-ok', current: 'bg-accent', todo: 'bg-line' };

function Step({ n, title, detail, state, progress }: { n: number; title: string; detail: ReactNode; state: StepState; progress?: number }) {
  return (
    <div className="min-w-0">
      <div className="relative mb-3 h-1 overflow-hidden rounded-full bg-line">
        <div
          className={cx('absolute inset-y-0 left-0 rounded-full transition-[width]', BAR[state])}
          style={{ width: state === 'todo' ? '0%' : state === 'done' ? '100%' : `${Math.max(6, (progress ?? 0) * 100)}%` }}
        />
      </div>
      <div className="flex items-center gap-2">
        <span
          className={cx(
            'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold',
            state === 'done' && 'bg-ok/15 text-ok',
            state === 'current' && 'bg-accent/15 text-accent',
            state === 'todo' && 'bg-raised text-faint',
          )}
        >
          {state === 'done' ? <Check size={12} strokeWidth={3} /> : n}
        </span>
        <span className={cx('text-[13px] font-semibold', state === 'todo' ? 'text-dim' : 'text-text')}>{title}</span>
      </div>
      <div className="mt-1 truncate pl-7 text-[12px] text-dim">{detail}</div>
    </div>
  );
}

/** Scan → Analyze → Organize for one folder, with a single button for the next step. */
function OrganizeFlow() {
  const { folder, chooseFolder, scan, startScan, analyze, go } = useStore();
  const [preview, setPreview] = useState<{ dir: string; data: AnalyzePreview } | null>(null);

  // Re-count after choosing a folder, scanning or analyzing.
  useEffect(() => {
    if (!folder || analyze.running || scan.running) return;
    let alive = true;
    folderPreview(folder).then(
      (data) => alive && setPreview({ dir: folder, data }),
      () => alive && setPreview(null),
    );
    return () => {
      alive = false;
    };
  }, [folder, analyze.running, scan.running]);

  const counts = preview?.dir === folder ? preview.data.kinds : null;
  const total = counts?.reduce((n, k) => n + k.total, 0) ?? 0;
  const done = counts?.reduce((n, k) => n + k.analyzed, 0) ?? 0;
  const left = total - done;
  const r = scan.report;
  // A folder that already has results was scanned on an earlier visit.
  const scanned = Boolean(r) || done > 0;

  let s1: StepState = 'todo';
  let s2: StepState = 'todo';
  let s3: StepState = 'todo';
  let d1: ReactNode = 'Files and duplicates';
  let d2: ReactNode = 'AI describes files';
  const d3: ReactNode = 'Review, then apply';
  let p1 = 0;
  let p2 = 0;
  let next: { label: string; icon: LucideIcon; run: () => void; busy?: boolean };
  let hint: ReactNode = null;

  if (!folder) {
    next = { label: 'Choose a folder', icon: FolderOpen, run: () => void chooseFolder() };
    hint = 'Pick the folder you want to tidy up.';
  } else if (scan.running) {
    s1 = 'current';
    const sp = scan.progress;
    p1 = sp && sp.total ? sp.current / sp.total : 0;
    d1 = sp && sp.total ? `${sp.current.toLocaleString()} of ${sp.total.toLocaleString()}` : 'Scanning…';
    next = { label: 'Scanning…', icon: FolderSearch, run: () => {}, busy: true };
  } else if (!scanned) {
    s1 = 'current';
    next = { label: 'Scan folder', icon: FolderSearch, run: () => void startScan() };
    hint = 'Quick, no AI yet. Shows what is in the folder and any duplicates.';
  } else {
    s1 = 'done';
    d1 = r
      ? `${plural(r.files_discovered, 'file')}${r.duplicates ? ` · ${plural(r.duplicates, 'duplicate')}` : ''}`
      : plural(total, 'file');
    if (analyze.running) {
      s2 = 'current';
      const t = analyze.started?.total ?? 0;
      p2 = t ? analyze.processed / t : 0;
      d2 = t ? `Running · ${analyze.processed} of ${t}` : 'Starting…';
      next = { label: 'View progress', icon: Sparkles, run: () => go('analyze') };
    } else if (!counts) {
      s2 = 'current';
      d2 = 'Counting files…';
      next = { label: 'Analyze', icon: Sparkles, run: () => go('analyze') };
    } else if (total === 0) {
      s2 = 'current';
      d2 = 'Nothing to analyze here';
      next = { label: 'Choose another folder', icon: FolderOpen, run: () => void chooseFolder() };
    } else if (left > 0) {
      s2 = 'current';
      p2 = done / total;
      d2 = done > 0 ? `${done.toLocaleString()} of ${total.toLocaleString()} done` : `${plural(total, 'file')} to analyze`;
      next = {
        label: done > 0 ? `Analyze remaining ${left.toLocaleString()}` : `Analyze ${plural(total, 'file')}`,
        icon: Sparkles,
        run: () => go('analyze'),
      };
      hint = 'Runs on your GPU with local models. Stop and resume any time.';
    } else {
      s2 = 'done';
      s3 = 'current';
      d2 = `All ${plural(total, 'file')} analyzed`;
      next = { label: 'Review & organize', icon: Layers, run: () => go('organize') };
      hint = 'Nothing moves until you approve the plan, and every change can be undone.';
    }
  }

  return (
    <Panel className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line-soft px-5 py-3.5">
        <FolderOpen size={18} className="shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <div className="text-[11px] tracking-wider text-faint">ORGANIZE A FOLDER</div>
          <Tip content={folder}>
            <div className="truncate text-[13px]">{folder ?? <span className="text-dim">No folder chosen</span>}</div>
          </Tip>
        </div>
        {folder && (
          <Button variant="ghost" onClick={() => void chooseFolder()} disabled={analyze.running || scan.running}>
            Change
          </Button>
        )}
      </div>

      <div className="grid flex-1 grid-cols-3 content-center gap-5 px-5 py-5">
        <Step n={1} title="Scan" state={s1} detail={d1} progress={p1} />
        <Step n={2} title="Analyze" state={s2} detail={d2} progress={p2} />
        <Step n={3} title="Organize" state={s3} detail={d3} />
      </div>

      <div className="flex items-center gap-4 border-t border-line-soft bg-bg/30 px-5 py-3.5">
        <div className="min-w-0 flex-1 text-[12px] text-dim">{hint}</div>
        <Button variant="primary" icon={next.icon} onClick={next.run} busy={next.busy}>
          {next.label}
        </Button>
      </div>
    </Panel>
  );
}

function DiskCard() {
  const { go } = useStore();
  const space = useSpace();
  const [drives, setDrives] = useState<Drive[] | null>(null);
  useEffect(() => {
    void spaceApi.drives().then(setDrives, () => setDrives([]));
  }, [space.revision]);

  const s = space.summary;
  const reclaim = s ? s.insights.filter((i) => i.safety !== 'info').reduce((a, i) => a + i.bytes, 0) : 0;
  const scan = (mount: string) => {
    if (!space.running) void space.startScan(mount);
    go('storage');
  };

  return (
    <Panel className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line-soft px-5 py-3.5">
        <HardDrive size={18} className="shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <div className="text-[11px] tracking-wider text-faint">DISK SPACE</div>
          <div className="truncate text-[13px]">
            {space.running ? (
              <span className="text-dim">Scanning {space.target}…</span>
            ) : s ? (
              <>
                <span className="font-semibold text-ok">{bytes(reclaim)}</span> can be freed on {s.root.replace(/\\$/, '')}
              </>
            ) : (
              <span className="text-dim">Pick a drive to see what fills it</span>
            )}
          </div>
        </div>
      </div>
      <div className="flex-1 space-y-1 px-3 py-3">
        {(drives ?? []).slice(0, 4).map((d) => {
          const used = d.total - d.free;
          const ratio = d.total ? used / d.total : 0;
          const low = d.total && d.free / d.total < 0.1;
          return (
            <button
              key={d.mount}
              onClick={() => scan(d.mount)}
              className="group w-full rounded-lg px-2 py-2 text-left transition-colors hover:bg-raised"
            >
              <div className="mb-1.5 flex items-baseline justify-between text-[13px]">
                <span className="font-semibold">{d.mount.replace(/\\$/, '')}</span>
                <span className={cx('text-[12px]', low ? 'text-bad' : 'text-dim')}>
                  {bytes(d.free)} free of {bytes(d.total)}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-line">
                <div className={cx('h-full rounded-full', low ? 'bg-bad' : 'bg-accent')} style={{ width: `${ratio * 100}%` }} />
              </div>
            </button>
          );
        })}
        {drives?.length === 0 && <div className="px-2 py-2 text-[12px] text-dim">No drives found.</div>}
      </div>
      <div className="flex items-center gap-4 border-t border-line-soft bg-bg/30 px-5 py-3.5">
        <div className="min-w-0 flex-1 text-[12px] text-dim">Click a drive to scan it.</div>
        <Button icon={ArrowRight} onClick={() => go('storage')}>
          Open Storage
        </Button>
      </div>
    </Panel>
  );
}

function Stat({ icon: Icon, label, value, hint }: { icon: LucideIcon; label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel px-4 py-3.5">
      <div className="flex items-center gap-2 text-[12px] text-dim">
        <Icon size={14} className="text-accent" />
        {label}
      </div>
      <div className="mt-1 text-[24px] font-bold leading-tight">{value}</div>
      <div className="truncate text-[11px] text-faint">{hint}</div>
    </div>
  );
}

function SearchBox() {
  const { go } = useStore();
  const [q, setQ] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    handOffSearch(q);
    go('search');
  };
  return (
    <form onSubmit={submit} className="relative w-full max-w-[420px]">
      <Search size={16} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-dim" />
      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search your files by meaning…"
        className="h-10 rounded-xl border-line bg-panel pl-10 text-[13px] placeholder:text-faint dark:bg-panel"
        aria-label="Search your files"
      />
    </form>
  );
}

export function HomeScreen() {
  const { overview: o, go } = useStore();

  // Only speak up when something needs fixing; the details live in Settings.
  const missing = o?.models.filter((m) => !m.installed).map((m) => m.name) ?? [];
  const problem = !o
    ? null
    : !o.online
      ? "Ollama isn't running. Start it to analyze and search."
      : missing.length
        ? `Missing model${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`
        : null;

  const n = (x: number | undefined) => (x ?? 0).toLocaleString();
  const pctOf = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}% of indexed files` : 'nothing indexed yet');

  return (
    <div className="screen-in">
      <div className="mb-6 flex items-center gap-4">
        <Logo size={40} />
        <div className="min-w-0 flex-1">
          <div className="bg-gradient-to-r from-accent via-teal to-purple bg-clip-text text-[30px] font-extrabold leading-none tracking-tight text-transparent">
            zorter
          </div>
          <div className="mt-1 text-[13px] text-dim">Local AI that understands, organizes and finds your files.</div>
        </div>
        <SearchBox />
      </div>

      {problem && (
        <button
          onClick={() => go('settings')}
          className="mb-4 flex w-full items-center gap-2.5 rounded-lg border border-warn/40 bg-warn/5 px-4 py-2.5 text-left text-[13px] text-dim hover:border-warn/70"
        >
          <CircleAlert size={16} className="shrink-0 text-warn" />
          <span className="flex-1">{problem}</span>
          <span className="text-[12px] text-faint">Settings →</span>
        </button>
      )}

      <div className="grid items-stretch gap-4 lg:grid-cols-[1.55fr_1fr]">
        <OrganizeFlow />
        <DiskCard />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-4">
        <Stat icon={Files} label="Indexed" value={n(o?.files)} hint="files Zorter knows about" />
        <Stat icon={Sparkles} label="Analyzed" value={n(o?.analyzed)} hint={pctOf(o?.analyzed ?? 0, o?.files ?? 0)} />
        <Stat icon={Search} label="Searchable" value={n(o?.searchable)} hint="findable by meaning" />
        <Stat
          icon={Layers}
          label="Organized"
          value={n(o?.operations_completed)}
          hint={o?.undoable ? `last run can be undone (${plural(o.undoable.files, 'file')})` : 'files moved or renamed'}
        />
      </div>
    </div>
  );
}
