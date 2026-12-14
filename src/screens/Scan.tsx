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
import { useStore } from '../lib/storeContext';
import { baseName, bytes, duration, plural } from '../lib/format';
import { FolderBar } from '../components/FolderBar';
import { Button, EmptyState, FeatureGrid, Heading, Notice, Panel, SegmentBar } from '../components/kit';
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
      <Heading icon={FolderSearch} title="Scan">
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
    </div>
  );
}
