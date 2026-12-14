import { createElement, useEffect, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, type LucideIcon } from 'lucide-react';
import { api } from '../lib/api';
import { cx } from '../lib/cx';
import { fileIcon, kindOfPath } from '../lib/kinds';
import { Alert, AlertDescription, AlertTitle } from './ui/alert';
import { Badge as UiBadge } from './ui/badge';
import { Button as UiButton } from './ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';

/** Nested-diamond brand mark. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="zg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#22d3ee" />
          <stop offset="1" stopColor="#a78bfa" />
        </linearGradient>
      </defs>
      <rect x="6" y="6" width="20" height="20" rx="3" transform="rotate(45 16 16)" fill="none" stroke="url(#zg)" strokeWidth="2.6" />
      <rect x="12" y="12" width="8" height="8" rx="1.5" transform="rotate(45 16 16)" fill="url(#zg)" />
    </svg>
  );
}

/** Page header: icon tile, title, one line on what the screen is for, and actions on the right. */
export function Heading({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mb-5 flex items-center gap-4">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent ring-1 ring-accent/20">
        <Icon size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <h1 className="text-[20px] font-bold leading-tight text-text">{title}</h1>
        {description && <p className="mt-0.5 truncate text-[13px] text-dim">{description}</p>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}

export function Panel({
  children,
  className,
  tone = 'default',
}: {
  children: ReactNode;
  className?: string;
  tone?: 'default' | 'ok' | 'accent';
}) {
  return (
    <section
      className={cx(
        'rounded-xl border bg-panel',
        tone === 'ok' && 'border-ok/60 shadow-[0_0_0_1px_rgba(74,222,128,0.15)]',
        tone === 'accent' && 'border-accent/50',
        tone === 'default' && 'border-line',
        className,
      )}
    >
      {children}
    </section>
  );
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('text-[12px] font-semibold tracking-wider text-accent', className)}>{children}</div>;
}

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'muted';
const toneText: Record<Tone, string> = {
  ok: 'text-ok',
  warn: 'text-warn',
  bad: 'text-bad',
  info: 'text-accent',
  muted: 'text-dim',
};

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap', toneText[tone])}>
      <span className={cx('h-2 w-2 rounded-full bg-current', tone === 'muted' && 'animate-pulse')} />
      {children}
    </span>
  );
}

/** Segmented progress bar, like the terminal mockup. */
export function SegmentBar({
  value,
  color = 'accent',
  segments = 32,
  indeterminate = false,
}: {
  value: number;
  color?: 'accent' | 'purple';
  segments?: number;
  indeterminate?: boolean;
}) {
  const filled = Math.round(Math.min(1, Math.max(0, value)) * segments);
  const on = color === 'purple' ? 'bg-purple' : 'bg-accent';
  return (
    <div
      className="flex h-3.5 flex-1 gap-[3px]"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
    >
      {Array.from({ length: segments }, (_, i) => (
        <div
          key={i}
          className={cx(
            'flex-1 rounded-[3px] transition-colors duration-300',
            indeterminate ? 'animate-pulse bg-line' : i < filled ? on : 'bg-line-soft',
          )}
          style={indeterminate ? { animationDelay: `${(i % 8) * 90}ms` } : undefined}
        />
      ))}
    </div>
  );
}

const BUTTON_LOOK = {
  primary: 'bg-accent text-bg hover:bg-accent/85',
  success: 'bg-ok text-bg hover:bg-ok/85',
  danger: 'border-bad/50 bg-transparent text-bad hover:bg-bad/10',
  ghost: 'border-line bg-transparent text-text hover:border-accent/60 hover:bg-raised',
} as const;

/** shadcn Button with Zorter's variants, a leading icon and a busy spinner. */
export function Button({
  variant = 'ghost',
  icon: Icon,
  busy,
  children,
  className,
  disabled,
  ...rest
}: Omit<ComponentProps<typeof UiButton>, 'variant'> & {
  variant?: keyof typeof BUTTON_LOOK;
  icon?: LucideIcon;
  busy?: boolean;
}) {
  return (
    <UiButton {...rest} disabled={disabled || busy} className={cx('h-9 gap-2 px-3.5 text-[13px]', BUTTON_LOOK[variant], className)}>
      {busy ? <LoaderCircle size={15} className="animate-spin" /> : Icon && <Icon size={15} />}
      {children}
    </UiButton>
  );
}

const CHIP_TEXT: Record<Tone, string> = { ok: 'text-ok', warn: 'text-warn', bad: 'text-bad', info: 'text-accent', muted: 'text-dim' };

export function Chip({ icon: Icon, tone, children }: { icon?: LucideIcon; tone: Tone; children: ReactNode }) {
  return (
    <UiBadge
      variant="outline"
      className={cx('h-auto gap-2 rounded-lg border-line bg-raised px-3 py-1.5 text-[13px] font-normal', CHIP_TEXT[tone])}
    >
      {Icon && <Icon className="size-[15px]!" />}
      <span className="text-text">{children}</span>
    </UiBadge>
  );
}

export function Tag({ children }: { children: ReactNode }) {
  return (
    <UiBadge variant="outline" className="h-auto rounded-md border-teal/40 bg-teal/10 px-2 py-0.5 text-[12px] font-normal text-teal">
      #{children}
    </UiBadge>
  );
}

const NOTICE = {
  bad: { border: 'border-bad/50', icon: CircleAlert },
  warn: { border: 'border-warn/50', icon: TriangleAlert },
  ok: { border: 'border-ok/50', icon: CircleCheck },
  info: { border: 'border-accent/50', icon: Info },
} as const;

/** shadcn Alert in Zorter's tones. */
export function Notice({ tone, title, children }: { tone: keyof typeof NOTICE; title: string; children?: ReactNode }) {
  const { border, icon: Icon } = NOTICE[tone];
  return (
    <Alert className={cx('screen-in rounded-xl bg-panel px-4 py-3', border)}>
      <Icon className={toneText[tone]} />
      <AlertTitle className={cx('font-semibold', toneText[tone])}>{title}</AlertTitle>
      {children && <AlertDescription className="text-[13px] text-dim">{children}</AlertDescription>}
    </Alert>
  );
}

// ---------------------------------------------------------------------------
// Thumbnails
// ---------------------------------------------------------------------------

const thumbCache = new Map<string, Promise<string | null>>();

function loadThumb(path: string, hash: string): Promise<string | null> {
  const key = `${hash}|${path}`;
  let p = thumbCache.get(key);
  if (!p) {
    p = kindOfPath(path) === 'image' ? api.thumbnail(path, hash).catch(() => null) : Promise.resolve(null);
    thumbCache.set(key, p);
  }
  return p;
}

export function Thumb({ path, hash, className }: { path: string; hash: string; className?: string }) {
  const key = `${hash}|${path}`;
  const [loaded, setLoaded] = useState<{ key: string; src: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    void loadThumb(path, hash).then((src) => alive && setLoaded({ key, src }));
    return () => {
      alive = false;
    };
  }, [path, hash, key]);
  // `undefined` while loading (including right after the image changes).
  const src = loaded?.key === key ? loaded.src : undefined;
  return (
    <div className={cx('overflow-hidden rounded-lg border border-line bg-raised', className)}>
      {src ? (
        <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
      ) : (
        <div className={cx('flex h-full w-full items-center justify-center text-faint', src === undefined && 'animate-pulse')}>
          {createElement(fileIcon(path), { size: 20 })}
        </div>
      )}
    </div>
  );
}

/** Hover tooltip around a single focusable or hoverable element. */
export function Tip({
  content,
  children,
  side = 'top',
}: {
  content: ReactNode;
  children: ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  if (!content) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} sideOffset={4} className="block">
        {content}
      </TooltipContent>
    </Tooltip>
  );
}

/** Centered placeholder for a screen with nothing to show yet: what it does and what to press. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-accent/10 text-accent ring-1 ring-accent/20">
        <Icon size={22} />
      </span>
      <div className="text-[15px] font-semibold">{title}</div>
      {children && <div className="mt-1.5 max-w-[460px] text-[13px] leading-relaxed text-dim">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** A row of small "what you get" cards. */
export function FeatureGrid({ items }: { items: { icon: LucideIcon; title: string; text: ReactNode }[] }) {
  return (
    <div className={cx('grid gap-3', items.length === 4 ? 'grid-cols-4' : 'grid-cols-3')}>
      {items.map(({ icon: Icon, title, text }) => (
        <div key={title} className="rounded-xl border border-line-soft bg-panel/50 p-4">
          <Icon size={17} className="mb-2.5 text-accent" />
          <div className="text-[13px] font-semibold">{title}</div>
          <div className="mt-1 text-[12px] leading-relaxed text-dim">{text}</div>
        </div>
      ))}
    </div>
  );
}
