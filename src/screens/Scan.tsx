import {
  ArrowRight,
  CircleCheck,
  Copy,
  File,
  FileText,
  Files,
  FolderOpen,
  FolderSearch,
  Image,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStore } from '../lib/storeContext';
import { folderPreview } from '../lib/previewCache';
import { estimateFor } from '../lib/estimate';
import { KINDS } from '../lib/kinds';
import type { AnalyzePreview } from '../lib/types';
import { baseName, bytes, duration, plural } from '../lib/format';
import { FolderBar } from '../components/FolderBar';
import { Button, EmptyState, FeatureGrid, Heading, Notice, Panel, SectionLabel, SegmentBar } from '../components/kit';
import { FlowSteps } from '../components/FlowSteps';
import { cx } from '../lib/cx';

function Stat({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-line-soft bg-bg/40 px-4 py-3">
      <div className="flex items-center gap-2 text-[12px] text-dim">
        <Icon size={14} />
        {label}
      </div>
      <div className={cx('mt-1 text-[22px] font-bold leading-tight', tone ?? 'text-text')}>{value}</div>
    </div>
  );
}

export function ScanScreen() {
  const { folder, chooseFolder, scan, startScan, go } = useStore();
  const r = scan.report;
  const p = scan.progress;

  return (
    <div className="screen-in">
      <Heading icon={FolderSearch} title="Scan" description="See what is in a folder and find duplicates.">
        <FlowSteps current="scan" />
      </Heading>
      <FolderBar disabled={scan.running}>
        {(r || scan.running) && (
          <Button variant="ghost" icon={FolderSearch} onClick={() => void startScan()} busy={scan.running}>
            Scan again
          </Button>
        )}
      </FolderBar>

      {scan.error && (
        <div className="mb-4">
          <Notice tone="bad" title="Scan failed">
            {scan.error}
          </Notice>
        </div>
      )}

      {!scan.running && !r && (
        <>
          <Panel className="mb-4">
            {folder ? (
              <EmptyState
                icon={FolderSearch}
                title={`Scan ${baseName(folder) || folder}`}
                action={
                  <Button variant="primary" icon={FolderSearch} onClick={() => void startScan()}>
                    Scan folder
                  </Button>
                }
              >
                Step 1 of 3. Lists every file and finds duplicates — no AI yet. Files Zorter already knows are skipped, so it is quick.
              </EmptyState>
            ) : (
              <EmptyState
                icon={FolderOpen}
                title="Choose a folder to start"
                action={
                  <Button variant="primary" icon={FolderOpen} onClick={() => void chooseFolder()}>
                    Choose folder
                  </Button>
                }
              >
                Pick any folder — Pictures, Downloads, a project. Zorter scans it, describes the files with local AI, then suggests a tidy
                structure.
              </EmptyState>
            )}
          </Panel>
          <FeatureGrid
            items={[
              { icon: Files, title: 'What is inside', text: 'How many images, documents and other files the folder holds.' },
              { icon: Copy, title: 'Duplicates', text: 'Byte-identical copies, and how much space they waste.' },
              { icon: Sparkles, title: 'What is left', text: 'How many files still need AI analysis in the next step.' },
            ]}
          />
        </>
      )}

      {scan.running && (
        <Panel className="px-6 py-5">
          <div className="mb-2 flex items-baseline justify-between text-[13px]">
            <span className="text-dim">Scanning files…</span>
            {p && p.total > 0 && (
              <span className="text-faint">
                {p.current.toLocaleString()} / {p.total.toLocaleString()}
              </span>
            )}
          </div>
          <SegmentBar value={p && p.total > 0 ? p.current / p.total : 0} indeterminate={!p} />
        </Panel>
      )}

      {r && !scan.running && (
        <Panel className="screen-in p-5">
          <div className="mb-4 flex items-center gap-2 text-[14px] font-semibold text-ok">
            <CircleCheck size={17} />
            Found {plural(r.files_discovered, 'file')}
            <span className="ml-auto text-[12px] font-normal text-faint">in {duration(r.elapsed_ms)}</span>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <Stat icon={Image} label="Images" value={r.images.toLocaleString()} />
            <Stat icon={FileText} label="Documents" value={r.documents.toLocaleString()} />
            <Stat icon={File} label="Other" value={r.other.toLocaleString()} />
            <Stat icon={Copy} label="Duplicates" value={r.duplicates.toLocaleString()} tone={r.duplicates ? 'text-warn' : 'text-dim'} />
          </div>

          <div className="mt-5 flex items-center gap-4 border-t border-line-soft pt-4">
            <div className="flex-1 text-[13px] text-dim">
              {r.needs_analysis > 0 ? (
                <>
                  <span className="font-semibold text-text">{r.needs_analysis.toLocaleString()}</span> still need analysis
                </>
              ) : (
                <span className="text-ok">Everything here is already analyzed</span>
              )}
              {r.new_files > 0 && r.already_indexed > 0 && <> · {r.new_files.toLocaleString()} new since last time</>}
              {r.wasted_bytes > 0 && <> · duplicates waste {bytes(r.wasted_bytes)}</>}
            </div>
            <Button
              variant="primary"
              icon={r.needs_analysis > 0 ? Sparkles : ArrowRight}
              onClick={() => go(r.needs_analysis > 0 ? 'analyze' : 'organize')}
            >
              {r.needs_analysis > 0 ? 'Next: Analyze' : 'Next: Organize'}
            </Button>
          </div>
        </Panel>
      )}

      {r && !scan.running && folder && <Readiness folder={folder} />}
    </div>
  );
}

/** How much of each kind is already analyzed, and roughly how long the rest takes. */
function Readiness({ folder }: { folder: string }) {
  const [data, setData] = useState<{ dir: string; p: AnalyzePreview } | null>(null);
  useEffect(() => {
    let alive = true;
    folderPreview(folder).then(
      (p) => alive && setData({ dir: folder, p }),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [folder]);
  const kinds = data?.dir === folder ? data.p.kinds.filter((k) => k.total > 0) : null;
  if (!kinds || kinds.length === 0) return null;
  const eta = estimateFor(Object.fromEntries(kinds.map((k) => [k.kind, k.total - k.analyzed])));

  return (
    <Panel className="screen-in mt-4 p-5">
      <div className="mb-4 flex items-baseline justify-between">
        <SectionLabel>READY FOR AI ANALYSIS</SectionLabel>
        {eta && <span className="text-[12px] text-dim">About {eta} for what is left</span>}
      </div>
      <div className="space-y-3.5">
        {kinds.map((k) => {
          const info = KINDS.find((i) => i.kind === k.kind)!;
          const done = k.total ? k.analyzed / k.total : 0;
          return (
            <div key={k.kind} className="grid grid-cols-[150px_1fr_120px] items-center gap-4 text-[13px]">
              <span className="flex items-center gap-2">
                <info.icon size={15} className="text-accent" />
                {info.label}
              </span>
              <div>
                <div className="h-1.5 overflow-hidden rounded-full bg-line">
                  <div className={cx('h-full rounded-full', done === 1 ? 'bg-ok' : 'bg-accent')} style={{ width: `${done * 100}%` }} />
                </div>
                <div className="mt-1 truncate text-[11px] text-faint">{info.hint}</div>
              </div>
              <span className={cx('text-right', done === 1 ? 'text-ok' : 'text-dim')}>
                {done === 1 ? 'All done' : `${k.analyzed.toLocaleString()} / ${k.total.toLocaleString()}`}
              </span>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
