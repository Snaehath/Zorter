import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ExternalLink, Folder, Images, MessageSquareText, Palette, Search, Sparkles, TriangleExclamationPoint } from 'lucide-react';
import { useStore } from '../lib/storeContext';
import { plural } from '../lib/format';
import { takeSearch } from '../lib/searchHandoff';
import { api, errorText } from '../lib/api';
import type { SearchResponse } from '../lib/types';
import { Button, EmptyState, FeatureGrid, Heading, Notice, Panel, Thumb, Tip } from '../components/kit';
import { Input } from '@/components/ui/input';
import { Button as IconButton } from '@/components/ui/button';
import { cx } from '../lib/cx';

const PAGE = 6;
const EXAMPLES = ['sunset over the sea', 'receipts and invoices', 'dark city at night', 'screenshots of code', 'people smiling outdoors'];

export function SearchScreen() {
  const { overview, go } = useStore();
  const searchable = overview?.searchable ?? 0;
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastQuery = useRef('');
  const input = useRef<HTMLInputElement>(null);

  // A query typed on Home runs as soon as the screen opens.
  useEffect(() => {
    input.current?.focus();
    const q = takeSearch();
    if (q) {
      setQuery(q);
      void run(q, PAGE);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on open
  }, []);

  const run = async (q: string, n: number) => {
    if (!q.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await api.search(q.trim(), n));
      lastQuery.current = q.trim();
      setLimit(n);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(query, PAGE);
  };

  return (
    <div className="screen-in">
      <Heading icon={Search} title="Search" description="Find files by describing what is in them." />

      <form onSubmit={submit} className="mb-5 flex gap-3">
        <div className="relative flex-1">
          <Search size={18} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-dim" />
          <Input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Describe what you're looking for, e.g. dark cyberpunk city wallpapers"
            className="h-12 rounded-xl border-line bg-panel pl-11 text-[14px] placeholder:text-faint dark:bg-panel"
            aria-label="Search query"
          />
        </div>
        <Button variant="primary" type="submit" icon={Search} busy={busy} disabled={!query.trim()} className="h-12 px-5">
          Search
        </Button>
      </form>

      {error && (
        <Notice tone="bad" title="Search failed">
          {error}
        </Notice>
      )}

      {result && (
        <>
          <div className="mb-3 flex items-center justify-between border-b border-line-soft pb-3 text-[13px]">
            {result.mode === 'semantic' ? (
              <Tip content={`Embedding model: ${result.model}`}>
                <span className="flex items-center gap-2 text-dim">
                  <Sparkles size={15} className="text-accent" /> Matched by meaning
                </span>
              </Tip>
            ) : (
              <Tip content={result.reason}>
                <span className="flex min-w-0 items-center gap-2 text-warn">
                  <TriangleExclamationPoint size={15} className="shrink-0" />
                  <span className="truncate">Keyword match — {result.reason}</span>
                </span>
              </Tip>
            )}
            <span className="flex items-center gap-2 text-dim">
              <Images size={15} /> Results:{' '}
              <span className="text-text">
                {result.total} match{result.total === 1 ? '' : 'es'}
              </span>
            </span>
          </div>

          {result.hits.length === 0 ? (
            <Panel className="px-6 py-10 text-center text-dim">No matching files. Try different words.</Panel>
          ) : (
            <div className="space-y-3">
              {result.hits.map((h) => (
                <Panel key={h.path} tone={h.rank === 1 ? 'ok' : 'default'} className="screen-in">
                  <div className="flex items-center gap-4 px-4 py-3">
                    <span className="w-7 text-center text-[16px] font-semibold text-dim">{String(h.rank).padStart(2, '0')}</span>
                    <Thumb path={h.path} hash={h.hash} className="h-[68px] w-[110px] shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{h.name}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-dim">
                        <Folder size={13} /> <span className="truncate">{h.folder}</span>
                      </div>
                      {h.description && <div className="mt-1 truncate text-[12px] text-faint">{h.description}</div>}
                    </div>
                    <div className="text-right">
                      <div
                        className={cx(
                          'text-[18px] font-semibold leading-tight',
                          h.score >= 0.75 ? 'text-ok' : h.score >= 0.5 ? 'text-accent' : 'text-dim',
                        )}
                      >
                        {Math.round(Math.min(1, Math.max(0, h.score)) * 100)}%
                      </div>
                      <div className="text-[11px] text-faint">match</div>
                    </div>
                    <Tip content="Show in folder">
                      <IconButton
                        variant="ghost"
                        size="icon"
                        onClick={() => void api.reveal(h.path)}
                        className="text-dim"
                        aria-label={`Show ${h.name} in folder`}
                      >
                        <ExternalLink />
                      </IconButton>
                    </Tip>
                  </div>
                </Panel>
              ))}
            </div>
          )}

          {result.hits.length > 0 && (
            <div className="mt-4 flex items-center justify-between text-[13px] text-dim">
              <span>
                Showing {result.hits.length} of {result.total} results
              </span>
              {result.total > result.hits.length && (
                <Button onClick={() => void run(lastQuery.current, limit + PAGE)} busy={busy}>
                  Show more
                </Button>
              )}
            </div>
          )}
        </>
      )}

      {!result && !error && (
        <>
          <Panel>
            {searchable === 0 ? (
              <EmptyState
                icon={Sparkles}
                title="Nothing to search yet"
                action={
                  <Button variant="primary" icon={Sparkles} onClick={() => go('analyze')}>
                    Analyze a folder
                  </Button>
                }
              >
                Search finds files by what is in them, so it needs AI descriptions first. Analyze a folder and its files show up here.
              </EmptyState>
            ) : (
              <div className="px-6 py-8 text-center">
                <div className="text-[15px] font-semibold">Describe the file you are looking for</div>
                <div className="mt-1.5 text-[13px] text-dim">
                  Words about what is in it work best — subjects, colours, moods, places, topics. {plural(searchable, 'file')} can be
                  searched.
                </div>
                <div className="mt-5 text-[11px] tracking-wider text-faint">TRY</div>
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  {EXAMPLES.map((q) => (
                    <button
                      key={q}
                      onClick={() => {
                        setQuery(q);
                        void run(q, PAGE);
                      }}
                      className="rounded-full border border-line bg-raised/60 px-3 py-1.5 text-[12px] text-dim transition-colors hover:border-accent/50 hover:text-text"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Panel>
          {searchable > 0 && (
            <div className="mt-4">
              <FeatureGrid
                items={[
                  {
                    icon: MessageSquareText,
                    title: 'Describe, do not name',
                    text: 'Say what is in the file: “invoice from a hotel”, not “scan_0042”.',
                  },
                  {
                    icon: Palette,
                    title: 'Add details',
                    text: 'Colours, places, moods and topics narrow it down: “blue night city rain”.',
                  },
                  {
                    icon: ExternalLink,
                    title: 'Jump to the file',
                    text: 'Each result opens its folder in Explorer with the file selected.',
                  },
                ]}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
