import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Check,
  CircleAlert,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Layers,
  Search,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useStore } from '../lib/storeContext';
import { useSpace } from '../lib/spaceContext';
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
  let d1: ReactNode = 'List files, find duplicates';
  let d2: ReactNode = 'AI describes each file';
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
    <Panel className="overflow-hidden">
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

      <div className="grid grid-cols-3 gap-5 px-5 py-5">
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

function ToolCard({ icon: Icon, title, children, onClick }: { icon: LucideIcon; title: string; children: ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="group flex items-center gap-4 rounded-xl border border-line bg-panel px-5 py-4 text-left transition-colors hover:border-accent/50 hover:bg-raised"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
        <Icon size={19} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold">{title}</span>
        <span className="mt-0.5 block truncate text-[12px] text-dim">{children}</span>
      </span>
      <ArrowRight size={16} className="shrink-0 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
    </button>
  );
}

function SpaceLine() {
  const space = useSpace();
  if (space.running) return <>Scanning {space.target ?? 'drive'}…</>;
  const s = space.summary;
  if (!s) return <>See what fills your drives</>;
  const reclaim = s.insights.filter((i) => i.safety !== 'info').reduce((a, i) => a + i.bytes, 0);
  return (
    <>
      <span className="font-semibold text-ok">{bytes(reclaim)}</span> can be freed on {s.root}
    </>
  );
}

export function HomeScreen() {
  const { overview, go } = useStore();

  // Only speak up when something needs fixing; the details live in Settings.
  const missing = overview?.models.filter((m) => !m.installed).map((m) => m.name) ?? [];
  const problem = !overview
    ? null
    : !overview.online
      ? "Ollama isn't running. Start it to analyze and search."
      : missing.length
        ? `Missing model${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`
        : null;

  const searchable = overview?.searchable ?? 0;

  return (
    <div className="screen-in mx-auto max-w-[760px] pt-2">
      <div className="mb-7 flex items-center gap-4">
        <Logo size={44} />
        <div>
          <div className="bg-gradient-to-r from-accent via-teal to-purple bg-clip-text text-[36px] font-extrabold leading-none tracking-tight text-transparent">
            zorter
          </div>
          <div className="mt-1.5 text-[13px] text-dim">Local AI that understands, organizes and finds your files.</div>
        </div>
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

      <OrganizeFlow />

      <div className="mt-4 grid grid-cols-2 gap-4">
        <ToolCard icon={Search} title="Search your files" onClick={() => go('search')}>
          {searchable > 0 ? <>Find by meaning · {plural(searchable, 'file')} ready</> : 'Analyze a folder first'}
        </ToolCard>
        <ToolCard icon={HardDrive} title="Free up disk space" onClick={() => go('storage')}>
          <SpaceLine />
        </ToolCard>
      </div>
    </div>
  );
}
