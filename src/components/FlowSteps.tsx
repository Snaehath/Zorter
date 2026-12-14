import { Fragment } from 'react';
import { ChevronRight } from 'lucide-react';
import { useStore, type Screen } from '../lib/storeContext';
import { cx } from '../lib/cx';

const STEPS: { id: Screen; label: string }[] = [
  { id: 'scan', label: 'Scan' },
  { id: 'analyze', label: 'Analyze' },
  { id: 'organize', label: 'Organize' },
];

/** "1 Scan › 2 Analyze › 3 Organize" in the header of the three workflow screens. */
export function FlowSteps({ current }: { current: Screen }) {
  const { go } = useStore();
  const at = STEPS.findIndex((s) => s.id === current);
  return (
    <nav aria-label="Steps" className="flex items-center gap-1 text-[12px]">
      {STEPS.map((s, i) => (
        <Fragment key={s.id}>
          {i > 0 && <ChevronRight size={13} className="text-faint" />}
          <button
            onClick={() => go(s.id)}
            aria-current={i === at ? 'step' : undefined}
            className={cx(
              'flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors',
              i === at ? 'bg-accent/10 text-accent' : 'text-faint hover:text-text',
            )}
          >
            <span
              className={cx(
                'flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold',
                i === at ? 'bg-accent text-bg' : 'bg-raised text-dim',
              )}
            >
              {i + 1}
            </span>
            {s.label}
          </button>
        </Fragment>
      ))}
    </nav>
  );
}
