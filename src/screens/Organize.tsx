import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  CircleCheck,
  Download,
  Folder,
  FolderOpen,
  FolderTree,
  Layers,
  ListChecks,
  RefreshCw,
  Sparkles,
  Undo2,
  TriangleExclamationPoint,
  X,
  type LucideIcon,
} from 'lucide-react';
import { api, errorText } from '../lib/api';
import { useStore } from '../lib/storeContext';
import { baseName, plural } from '../lib/format';
import { loadOptions, saveOptions } from '../lib/planOptions';
import type { PlanOptions, PlanReport, PlannedChange } from '../lib/types';
import { FolderBar } from '../components/FolderBar';
import { OrganizeOptions } from '../components/OrganizeOptions';
import { Button, Chip, EmptyState, FeatureGrid, Heading, Notice, Panel, SectionLabel, Thumb, Tip } from '../components/kit';
import { FlowSteps } from '../components/FlowSteps';
import { forgetPreviews } from '../lib/previewCache';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cx } from '../lib/cx';

type Confirm = { changes: PlannedChange[]; label: string };

function ConfirmDialog({
  c,
  busy,
  onCancel,
  onConfirm,
}: {
  c: Confirm | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const uncertain = c?.changes.filter((x) => x.uncertain).length ?? 0;
  return (
    <AlertDialog open={c !== null} onOpenChange={(open) => !open && !busy && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{c?.label}?</AlertDialogTitle>
          <AlertDialogDescription>
            {plural(c?.changes.length ?? 0, 'file')} will be renamed or moved
            {uncertain > 0 && `, including ${uncertain} unanalyzed into Needs-Review/`}. Nothing is overwritten, and you can undo this at
            any time.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          {/* A plain button, not AlertDialogAction, so the dialog stays open while applying. */}
          <Button variant="success" icon={CircleCheck} onClick={onConfirm} busy={busy} autoFocus className="h-8">
            Apply {c?.changes.length}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ActionRow({
  icon: Icon,
  label,
  detail,
  onClick,
  tone,
  primary,
}: {
  icon: LucideIcon;
  label: string;
  detail?: string;
  onClick: () => void;
  tone?: string;
  primary?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={cx(
        'flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-[14px] transition-colors',
        primary ? 'bg-ok/15 text-ok hover:bg-ok/25' : 'hover:bg-raised',
      )}
    >
      <Icon size={16} className={tone ?? (primary ? 'text-ok' : 'text-dim')} />
      <span className="flex-1">{label}</span>
      {detail && <span className="text-[12px] text-faint">{detail}</span>}
    </button>
  );
}

function Review({ plan, onBack, onApply }: { plan: PlanReport; onBack: () => void; onApply: (changes: PlannedChange[]) => void }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(plan.changes.filter((c) => !c.uncertain).map((c) => c.file_id)));
  const [filter, setFilter] = useState<'all' | 'ready' | 'uncertain'>('all');
  const rows = plan.changes.filter((c) => filter === 'all' || (filter === 'uncertain') === c.uncertain);
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const setAll = (on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      rows.forEach((r) => (on ? n.add(r.file_id) : n.delete(r.file_id)));
      return n;
    });
  const chosen = plan.changes.filter((c) => selected.has(c.file_id));

  return (
    <div className="screen-in">
      <div className="mb-3 flex items-center gap-2">
        <Button icon={ArrowLeft} onClick={onBack}>
          Back
        </Button>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={filter}
          onValueChange={(v) => v && setFilter(v as typeof filter)}
          className="ml-2"
          aria-label="Show"
        >
          {(['all', 'ready', 'uncertain'] as const).map((f) => (
            <ToggleGroupItem key={f} value={f} className="px-3 text-[12px] capitalize">
              {f === 'uncertain' ? 'Needs review' : f}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="ml-auto flex gap-2">
          <Button onClick={() => setAll(true)}>Select all</Button>
          <Button onClick={() => setAll(false)}>Select none</Button>
        </div>
      </div>

      <Panel className="overflow-hidden">
        <div className="grid grid-cols-[36px_56px_1fr_20px_1fr_minmax(0,0.8fr)] items-center gap-3 border-b border-line-soft px-4 py-2 text-[12px] text-faint">
          <span />
          <span />
          <span>Original</span>
          <span />
          <span>Proposed</span>
          <span>Folder</span>
        </div>
        <div className="max-h-[calc(100vh-300px)] overflow-y-auto">
          {rows.map((c) => {
            const on = selected.has(c.file_id);
            return (
              <Tip key={c.file_id + c.from} content={c.description || 'Not analyzed — goes to Needs-Review/'} side="bottom">
                <label
                  className={cx(
                    'grid cursor-pointer grid-cols-[36px_56px_1fr_20px_1fr_minmax(0,0.8fr)] items-center gap-3 border-b border-line-soft px-4 py-2 text-[13px] last:border-b-0 hover:bg-raised',
                    !on && 'opacity-55',
                  )}
                >
                  <Checkbox
                    checked={on}
                    onCheckedChange={() => toggle(c.file_id)}
                    aria-label={`Change ${c.original_name}`}
                    className="data-checked:border-ok data-checked:bg-ok"
                  />
                  <Thumb path={c.from} hash={c.hash} className="h-9 w-14 rounded-md" />
                  <span className="truncate text-dim">{c.original_name}</span>
                  <ArrowRight size={14} className="text-faint" />
                  <span className={cx('truncate', c.uncertain ? 'text-warn' : 'text-ok', !on && 'line-through')}>{c.proposed_name}</span>
                  <span className={cx('truncate', c.uncertain ? 'text-warn' : 'text-accent')}>{c.folder}/</span>
                </label>
              </Tip>
            );
          })}
        </div>
      </Panel>

      <div className="mt-4 flex items-center justify-between">
        <span className="text-[13px] text-dim">
          {chosen.length} of {plan.changes.length} selected
        </span>
        <Button variant="success" icon={CircleCheck} disabled={chosen.length === 0} onClick={() => onApply(chosen)}>
          Apply {chosen.length} change{chosen.length === 1 ? '' : 's'}
        </Button>
      </div>
    </div>
  );
}

export function OrganizeScreen() {
  const { folder, chooseFolder, go, refreshOverview, analyze } = useStore();
  const [plan, setPlan] = useState<PlanReport | null>(null);
  const [loading, setLoading] = useState(Boolean(folder));
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [applying, setApplying] = useState(false);
  const [options, setOptions] = useState<Required<PlanOptions>>(loadOptions);

  const load = useCallback(async () => {
    if (!folder) return;
    setLoading(true);
    setError(null);
    try {
      setPlan(await api.plan(folder, options));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [folder, options]);

  // (Re)build the plan whenever the options change. The screen is keyed by
  // folder, so choosing another folder remounts it.
  useEffect(() => {
    if (!folder) return;
    let alive = true;
    api
      .plan(folder, options)
      .then(
        (p) => alive && setPlan(p),
        (e: unknown) => alive && setError(errorText(e)),
      )
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [folder, options]);

  const changeOptions = (o: Required<PlanOptions>) => {
    saveOptions(o);
    setLoading(true);
    setError(null);
    setOptions(o);
  };

  const ready = useMemo(() => plan?.changes.filter((c) => !c.uncertain) ?? [], [plan]);

  const apply = async () => {
    if (!confirm) return;
    setApplying(true);
    try {
      const r = await api.apply(confirm.changes).finally(forgetPreviews);
      toast.success(`Organized ${plural(r.organized, 'file')}`, {
        description: 'Every change can be undone.',
        action: { label: 'Undo', onClick: () => void undo() },
        duration: 15000,
      });
      setConfirm(null);
      setReviewing(false);
      await load();
    } catch (e) {
      setConfirm(null);
      setError(errorText(e));
    } finally {
      setApplying(false);
      void refreshOverview();
    }
  };

  async function undo() {
    const id = toast.loading('Undoing…');
    try {
      const r = await api.undo().finally(forgetPreviews);
      toast.success(`Restored ${plural(r.restored, 'file')}`, { id, description: 'Back to their original names and folders.' });
      await load();
    } catch (e) {
      toast.error("Couldn't undo", { id, description: errorText(e) });
    } finally {
      void refreshOverview();
    }
  }

  const exportPlan = async () => {
    if (!plan) return;
    try {
      const path = await api.exportPlan(plan.changes, plan.root_name);
      if (path) toast.success('Plan exported', { description: path });
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <div className="screen-in">
      <Heading icon={Layers} title="Organize" description="Review the suggested names and folders, then apply.">
        <FlowSteps current="organize" />
        {folder && (
          <Button icon={RefreshCw} onClick={() => void load()} disabled={!folder || analyze.running} busy={loading}>
            Refresh
          </Button>
        )}
      </Heading>
      <FolderBar disabled={loading || applying} />

      {analyze.running && (
        <div className="mb-4">
          <Notice tone="info" title="Analysis is running">
            The plan will include more files once it finishes — press Refresh then.
          </Notice>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <Notice tone="bad" title="Something went wrong">
            {error}
          </Notice>
        </div>
      )}
      {!folder && (
        <Panel>
          <EmptyState
            icon={FolderOpen}
            title="Choose a folder to organize"
            action={
              <Button variant="primary" icon={FolderOpen} onClick={() => void chooseFolder()}>
                Choose folder
              </Button>
            }
          >
            Step 3 of 3. Zorter proposes new names and folders from the AI analysis. You review the plan first, and every change can be
            undone.
          </EmptyState>
        </Panel>
      )}
      {folder && loading && !plan && <Panel className="animate-pulse px-6 py-10 text-center text-dim">Building plan…</Panel>}

      {plan && plan.analyzed === 0 && (
        <Panel>
          <EmptyState
            icon={Sparkles}
            title="Analyze this folder first"
            action={
              <Button variant="primary" icon={Sparkles} onClick={() => go('analyze')}>
                Go to Analyze
              </Button>
            }
          >
            None of the {plural(plan.total_files, 'file')} here have AI descriptions yet. Zorter needs them to suggest names and folders.
          </EmptyState>
        </Panel>
      )}

      {(!folder || plan?.analyzed === 0) && (
        <div className="mt-4">
          <FeatureGrid
            items={[
              {
                icon: FolderTree,
                title: 'Your layout',
                text: 'Pick how folders and names look: by category, by style, or keep your folders.',
              },
              { icon: ListChecks, title: 'Review first', text: 'See every proposed change and untick anything you want left alone.' },
              { icon: Undo2, title: 'Undo any time', text: 'Files are moved, never deleted, and the last run can be undone in one click.' },
            ]}
          />
        </div>
      )}

      {folder && !reviewing && (!plan || plan.analyzed > 0) && (
        <OrganizeOptions value={options} root={plan?.root_name ?? baseName(folder)} disabled={applying} onChange={changeOptions} />
      )}

      {plan && plan.analyzed > 0 && reviewing && (
        <Review
          key={plan.changes.length + options.layout + options.naming}
          plan={plan}
          onBack={() => setReviewing(false)}
          onApply={(changes) => setConfirm({ changes, label: 'Apply selected changes' })}
        />
      )}

      {plan && plan.analyzed > 0 && !reviewing && (
        <div className={cx('transition-opacity', loading && 'opacity-50')} aria-busy={loading}>
          <div className="mb-5 flex flex-wrap gap-3 text-[13px]">
            <Chip icon={CircleCheck} tone="ok">
              {plural(plan.analyzed, 'file')} analyzed
            </Chip>
            <Chip icon={CircleCheck} tone="ok">
              {plan.ready} ready
            </Chip>
            {plan.review > 0 && (
              <Chip icon={TriangleExclamationPoint} tone="warn">
                {plan.review} need review
              </Chip>
            )}
            {plan.unchanged > 0 && (
              <Chip tone="muted">
                <span className="text-dim">{plan.unchanged} already match</span>
              </Chip>
            )}
            {plan.skipped_unanalyzed > 0 && (
              <Chip tone="muted">
                <span className="text-dim">{plan.skipped_unanalyzed} unanalyzed left in place</span>
              </Chip>
            )}
          </div>

          {plan.changes.length === 0 ? (
            <Panel className="px-6 py-8 text-center text-ok">
              <CircleCheck className="mx-auto mb-2" /> Nothing to change — every file already matches these options.
            </Panel>
          ) : (
            <>
              <Panel className="grid grid-cols-[minmax(240px,0.8fr)_1.4fr] divide-x divide-line-soft">
                <div className="p-5">
                  <SectionLabel className="mb-3">PROPOSED STRUCTURE</SectionLabel>
                  <div className="flex items-center gap-2 text-[14px]">
                    <FolderOpen size={16} className="text-accent" />
                    <span className="truncate font-semibold">{plan.root_name}/</span>
                  </div>
                  <ul className="ml-[7px] mt-1 border-l border-line pl-4">
                    {plan.folders.slice(0, 9).map((f) => (
                      <li key={f.name} className="flex items-center gap-2 py-1 text-[13px]">
                        <Folder size={15} className={f.name === 'Needs-Review' ? 'text-warn' : 'text-accent'} />
                        <span className={cx('flex-1 truncate', f.name === 'Needs-Review' && 'text-warn')}>
                          {f.name === '.' ? '(renamed in place)' : `${f.name}/`}
                        </span>
                        <span className="text-faint">({f.count})</span>
                      </li>
                    ))}
                    {plan.folders.length > 9 && <li className="py-1 text-[12px] text-faint">… {plan.folders.length - 9} more folders</li>}
                  </ul>
                </div>
                <div className="min-w-0 p-5">
                  <SectionLabel className="mb-3">
                    PREVIEW{' '}
                    <span className="font-normal text-faint">
                      (first {Math.min(5, plan.changes.length)} of {plan.changes.length})
                    </span>
                  </SectionLabel>
                  <div className="grid grid-cols-[minmax(0,1fr)_18px_minmax(0,1.3fr)] gap-x-3 gap-y-2 text-[13px]">
                    <span className="border-b border-line-soft pb-1.5 text-dim">Original</span>
                    <span className="border-b border-line-soft" />
                    <span className="border-b border-line-soft pb-1.5 text-dim">Proposed</span>
                    {plan.changes.slice(0, 5).map((c) => (
                      <div key={c.file_id + c.from} className="contents">
                        <span className="truncate">{c.original_name}</span>
                        <ArrowRight size={14} className="mt-0.5 text-faint" />
                        <Tip content={`${c.folder}/${c.proposed_name}`}>
                          <span className={cx('truncate', c.uncertain ? 'text-warn' : 'text-ok')}>{c.proposed_name}</span>
                        </Tip>
                      </div>
                    ))}
                  </div>
                </div>
              </Panel>

              <Panel className="mt-5 space-y-0.5 p-2">
                <ActionRow
                  icon={FolderOpen}
                  primary
                  label="Apply all suggested changes"
                  detail={plural(plan.changes.length, 'file')}
                  onClick={() => setConfirm({ changes: plan.changes, label: 'Apply all suggested changes' })}
                />
                <ActionRow
                  icon={ListChecks}
                  label="Review individually"
                  detail="Pick which files to change"
                  onClick={() => setReviewing(true)}
                />
                {plan.review > 0 && (
                  <ActionRow
                    icon={Ban}
                    label="Exclude uncertain files"
                    detail={`Apply ${plural(ready.length, 'ready file')}`}
                    onClick={() => setConfirm({ changes: ready, label: 'Apply changes to ready files' })}
                  />
                )}
                <ActionRow icon={Download} label="Export organization plan (JSON)" onClick={() => void exportPlan()} />
                <ActionRow icon={X} label="Cancel" tone="text-bad" onClick={() => go('home')} />
              </Panel>
            </>
          )}
        </div>
      )}

      <ConfirmDialog c={confirm} busy={applying} onCancel={() => setConfirm(null)} onConfirm={() => void apply()} />
    </div>
  );
}
