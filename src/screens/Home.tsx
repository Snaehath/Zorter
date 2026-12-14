import { useEffect, useState } from 'react';
import { ChevronRight, CircleAlert, HardDrive, Layers, Sparkles, FolderSearch, Search, type LucideIcon } from 'lucide-react';
import { useStore, type Screen } from '../lib/storeContext';
import { Kbd, Logo } from '../components/kit';
import { cx } from '../lib/cx';

const ACTIONS: { id: Screen; label: string; hint: string; icon: LucideIcon }[] = [
  { id: 'scan', label: 'Scan a directory', hint: 'Index files and find duplicates', icon: FolderSearch },
  { id: 'analyze', label: 'Analyze files with AI', hint: 'Describe, tag and name files', icon: Sparkles },
  { id: 'organize', label: 'Organize (rename & categorize)', hint: 'Review and apply the plan', icon: Layers },
  { id: 'search', label: 'Search files (semantic)', hint: 'Find files by meaning', icon: Search },
  { id: 'storage', label: 'Free up disk space', hint: 'See what fills your drives', icon: HardDrive },
];

export function HomeScreen() {
  const { overview, go } = useStore();
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea')) return;
      if (e.key === 'ArrowDown') setActive((a) => (a + 1) % ACTIONS.length);
      else if (e.key === 'ArrowUp') setActive((a) => (a - 1 + ACTIONS.length) % ACTIONS.length);
      else if (e.key === 'Enter') go(ACTIONS[active].id);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, go]);

  // Only speak up when something needs fixing; the details live on the Status screen.
  const missing = overview?.models.filter((m) => !m.installed).map((m) => m.name) ?? [];
  const problem = !overview
    ? null
    : !overview.online
      ? "Ollama isn't running — start it to analyze and search."
      : missing.length
        ? `Missing model${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`
        : null;

  return (
    <div className="screen-in mx-auto max-w-[720px] pt-4">
      <div className="mb-10 flex items-start justify-between">
        <div className="flex items-center gap-5">
          <Logo size={56} />
          <div>
            <div className="bg-gradient-to-r from-accent via-teal to-purple bg-clip-text text-[52px] font-extrabold leading-none tracking-tight text-transparent">
              zorter
            </div>
            <div className="mt-2 text-[13px] font-semibold tracking-[0.18em] text-accent">LOCAL AI FILE INTELLIGENCE</div>
            <div className="mt-1 text-[13px] text-dim">Understand. Organize. Discover.</div>
          </div>
        </div>
        <span className="pt-2 text-[13px] text-faint">v{overview?.version ?? ''}</span>
      </div>

      {problem && (
        <button
          onClick={() => go('status')}
          className="mb-5 flex w-full items-center gap-2.5 rounded-lg border border-warn/40 bg-warn/5 px-4 py-2.5 text-left text-[13px] text-dim hover:border-warn/70"
        >
          <CircleAlert size={16} className="shrink-0 text-warn" />
          <span className="flex-1">{problem}</span>
          <span className="text-[12px] text-faint">Status →</span>
        </button>
      )}

      <nav className="space-y-1" aria-label="Actions">
        {ACTIONS.map(({ id, label, hint, icon: Icon }, i) => (
          <button
            key={id}
            onMouseEnter={() => setActive(i)}
            onClick={() => go(id)}
            className={cx(
              'group flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left transition-colors',
              i === active ? 'bg-select text-white' : 'text-text hover:bg-raised',
            )}
          >
            <ChevronRight size={16} className={cx(i === active ? 'opacity-100' : 'opacity-0')} />
            <Icon size={17} className={i === active ? 'text-white' : 'text-accent'} />
            <span className="flex-1 text-[14px]">{label}</span>
            <span className={cx('text-[12px]', i === active ? 'text-white/70' : 'text-faint')}>{hint}</span>
          </button>
        ))}
      </nav>

      <div className="mt-6 flex items-center gap-5 text-[12px] text-dim">
        <span className="flex items-center gap-2">
          <Kbd>↑↓</Kbd> Navigate
        </span>
        <span className="flex items-center gap-2">
          <Kbd>Enter</Kbd> Select
        </span>
      </div>
    </div>
  );
}
