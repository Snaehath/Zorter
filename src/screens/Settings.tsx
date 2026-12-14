import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Box, CircleCheck, Clock, Cpu, Database, Eye, FileText, RefreshCw, Settings, Undo2, type LucideIcon } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { forgetPreviews } from '../lib/previewCache';
import { useStore } from '../lib/storeContext';
import type { ModelStatus } from '../lib/types';
import { bytes, plural, relativeTime } from '../lib/format';
import { Badge, Button, Heading, Notice, Panel, SectionLabel, Tip } from '../components/kit';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const COLS = 'grid grid-cols-[150px_minmax(0,1fr)_100px_120px] gap-3 px-5';

function Row({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[22px_150px_1fr] items-center gap-2 py-1.5 text-[14px]">
      <Icon size={16} className="text-dim" />
      <span className="text-dim">{label}</span>
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

export function SettingsScreen() {
  const { overview: o, overviewError, refreshOverview, analyze } = useStore();
  const [switching, setSwitching] = useState(false);
  const analyzing = analyze.running;
  const [refreshing, setRefreshing] = useState(false);
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  const refresh = async () => {
    setRefreshing(true);
    await refreshOverview();
    setRefreshing(false);
  };

  const undo = async () => {
    setUndoing(true);
    try {
      const r = await api.undo().finally(forgetPreviews);
      toast.success(`Restored ${plural(r.restored, 'file')}`, { description: 'Back to their original names and folders.' });
    } catch (e) {
      toast.error("Couldn't undo", { description: errorText(e) });
    } finally {
      setUndoing(false);
      void refreshOverview();
    }
  };

  const chooseModel = async (kind: ModelStatus['kind'], model: string) => {
    if (model === o?.models.find((m) => m.kind === kind)?.name) return;
    const isVision = kind === 'Vision';
    setSwitching(true);
    try {
      await api.setModel(isVision ? 'vision' : 'document', model);
      toast.success(`Now using ${model} for ${isVision ? 'images' : 'documents'}`, {
        description: 'Existing results are kept; use “Re-analyze all” to refresh them.',
      });
    } catch (e) {
      toast.error("Couldn't switch model", { description: errorText(e) });
    } finally {
      setSwitching(false);
      void refreshOverview();
    }
  };

  const ready = o?.models.filter((m) => m.installed).length ?? 0;

  return (
    <div className="screen-in">
      <Heading icon={Settings} title="Settings" description="Models, index and history.">
        <Button icon={RefreshCw} onClick={() => void refresh()} busy={refreshing}>
          Refresh
        </Button>
      </Heading>

      {overviewError && (
        <Notice tone="bad" title="Couldn't load status">
          {overviewError}
        </Notice>
      )}

      <SectionLabel className="mb-2">MODELS</SectionLabel>
      <Panel className="mb-6 overflow-hidden">
        <div className={`${COLS} border-b border-line-soft py-2.5 text-[12px] text-faint`}>
          <span>TYPE</span>
          <span>MODEL</span>
          <span>SIZE</span>
          <span>STATUS</span>
        </div>
        {o &&
          o.models.map((m) => {
            const options = m.kind === 'Vision' ? o.vision_models : m.kind === 'Documents' ? o.document_models : null;
            const Icon = m.kind === 'Vision' ? Eye : m.kind === 'Documents' ? FileText : Box;
            return (
              <div key={m.kind} className={`${COLS} items-center border-b border-line-soft py-3 text-[14px] last:border-b-0`}>
                <span className="flex items-center gap-2.5">
                  <Icon size={16} className="text-accent" />
                  {m.kind}
                </span>
                {options ? (
                  <Tip content={analyzing ? 'Wait for the current analysis to finish' : null}>
                    <div className="w-fit max-w-full">
                      <Select value={m.name} onValueChange={(v) => void chooseModel(m.kind, v)} disabled={switching || analyzing}>
                        <SelectTrigger className="max-w-full border-line text-[14px]" aria-label={`${m.kind} model`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {options.map((v, i) => (
                            <SelectItem key={v.name} value={v.name} className="text-[13px]">
                              {v.name}
                              <span className="text-faint">
                                {i === 0 ? 'default' : 'alternative'}
                                {o.online && !v.installed ? ' · not installed' : ''}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </Tip>
                ) : (
                  <span className="truncate">{m.name}</span>
                )}
                <span className="text-dim">{m.size_bytes ? bytes(m.size_bytes) : '—'}</span>
                <span>
                  {!o.online ? (
                    <Badge tone="bad">Offline</Badge>
                  ) : m.installed ? (
                    <Badge tone="ok">Ready</Badge>
                  ) : (
                    <Badge tone="warn">Missing</Badge>
                  )}
                </span>
              </div>
            );
          })}
        {!o && <div className="animate-pulse px-5 py-4 text-dim">Checking…</div>}
      </Panel>
      {o?.online &&
        o.models
          .filter((m) => !m.installed)
          .map((m) => (
            <div key={m.name} className="-mt-4 mb-6 text-[13px] text-dim">
              Install {m.name} with <span className="text-text">ollama pull {m.name}</span>
              {m.kind !== 'Embedding' && `, or choose another ${m.kind === 'Vision' ? 'vision' : 'document'} model above`}
            </div>
          ))}

      <SectionLabel className="mb-2">SYSTEM</SectionLabel>
      <Panel className="mb-6 px-5 py-3">
        {o ? (
          <>
            <Row icon={FileText} label="Index">
              {plural(o.files, 'file')}{' '}
              <span className="text-dim">
                · {o.analyzed.toLocaleString()} analyzed · {o.searchable.toLocaleString()} searchable
              </span>
            </Row>
            <Row icon={Database} label="Storage">
              JSON{' '}
              <Tip content={o.storage_path}>
                <span className="text-dim">
                  ({bytes(o.storage_bytes)}, {o.storage_path})
                </span>
              </Tip>
            </Row>
            <Row icon={Clock} label="Last scan">
              {relativeTime(o.last_scan)}
            </Row>
            <Row icon={Clock} label="Last analysis">
              {relativeTime(o.last_analysis)}
            </Row>
            <Row icon={Cpu} label="Runtime">
              <span className="flex items-center gap-3">
                <Badge tone={o.online ? 'ok' : 'bad'}>{o.online ? 'Online' : 'Offline'}</Badge>
                <span className="text-dim">{o.endpoint}</span>
              </span>
            </Row>
            <Row icon={Box} label="Models">
              {o.online ? `${ready} of ${o.models.length} ready` : 'Unavailable'}
            </Row>
            <Row icon={CircleCheck} label="Operations">
              {o.operations_completed} completed{' '}
              <span className="text-dim">
                ({o.operations_failed} failed, {o.operations_undone} undone)
              </span>
            </Row>
          </>
        ) : (
          <div className="animate-pulse py-2 text-dim">Loading…</div>
        )}
      </Panel>

      <SectionLabel className="mb-2">LAST ORGANIZATION</SectionLabel>
      <Panel className="flex items-center justify-between gap-4 px-5 py-4">
        {o?.undoable ? (
          <>
            <span className="text-[14px]">
              {plural(o.undoable.files, 'file')} renamed <span className="text-dim">· {relativeTime(o.undoable.timestamp)}</span>
            </span>
            <Button icon={Undo2} onClick={() => void undo()} busy={undoing}>
              Undo
            </Button>
          </>
        ) : (
          <span className="text-dim">Nothing to undo.</span>
        )}
      </Panel>
    </div>
  );
}
