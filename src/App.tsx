import { lazy, Suspense, type ReactNode } from 'react';
import { Activity, FolderSearch, HardDrive, House, Layers, Search, Sparkles, type LucideIcon } from 'lucide-react';
import { StoreProvider } from './lib/store';
import { SpaceProvider } from './lib/space';
import { useSpace } from './lib/spaceContext';
import { useStore, type Screen } from './lib/storeContext';
import { Logo } from './components/kit';
import { cx } from './lib/cx';
import { HomeScreen } from './screens/Home';
import { ScanScreen } from './screens/Scan';
import { AnalyzeScreen } from './screens/Analyze';
import { OrganizeScreen } from './screens/Organize';
import { SearchScreen } from './screens/Search';
import { StatusScreen } from './screens/Status';
// Storage pulls in the chart library; load it only when the screen is opened.
const StorageScreen = lazy(() => import('./screens/Storage').then((m) => ({ default: m.StorageScreen })));
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';

type NavItem = { id: Screen; label: string; icon: LucideIcon; step?: number };
const NAV: { title?: string; items: NavItem[] }[] = [
  { items: [{ id: 'home', label: 'Home', icon: House }] },
  {
    title: 'Organize files',
    items: [
      { id: 'scan', label: 'Scan', icon: FolderSearch, step: 1 },
      { id: 'analyze', label: 'Analyze', icon: Sparkles, step: 2 },
      { id: 'organize', label: 'Organize', icon: Layers, step: 3 },
    ],
  },
  {
    title: 'Tools',
    items: [
      { id: 'search', label: 'Search', icon: Search },
      { id: 'storage', label: 'Storage', icon: HardDrive },
    ],
  },
];

function NavButton({ item, active, busy, extra }: { item: NavItem; active: boolean; busy?: boolean; extra?: ReactNode }) {
  const { go } = useStore();
  const Icon = item.icon;
  return (
    <button
      onClick={() => go(item.id)}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex h-9 w-full items-center gap-3 rounded-lg px-3 text-left text-[13px] transition-colors',
        active ? 'bg-select text-white' : 'text-dim hover:bg-raised hover:text-text',
      )}
    >
      <Icon size={16} />
      <span className="flex-1">{item.label}</span>
      {busy ? (
        <span className="h-2 w-2 animate-pulse rounded-full bg-purple" title="Running" />
      ) : item.step ? (
        <span className={cx('text-[11px] tabular-nums', active ? 'text-white/60' : 'text-faint')}>{item.step}</span>
      ) : (
        extra
      )}
    </button>
  );
}

function Sidebar() {
  const { screen, analyze, scan, overview } = useStore();
  const space = useSpace();
  const busy: Partial<Record<Screen, boolean>> = {
    analyze: analyze.running,
    scan: scan.running,
    storage: space.running,
  };
  const health = overview && (
    <span
      className={cx('h-2 w-2 rounded-full', overview.online ? 'bg-ok' : 'bg-bad')}
      title={overview.online ? 'Ollama is running' : "Ollama isn't running"}
    />
  );
  return (
    <aside className="flex w-[212px] shrink-0 flex-col border-r border-line-soft bg-panel/60">
      <div className="flex items-center gap-2.5 px-5 pb-5 pt-6">
        <Logo size={26} />
        <span className="bg-gradient-to-r from-accent to-purple bg-clip-text text-[20px] font-bold tracking-tight text-transparent">
          zorter
        </span>
      </div>
      <nav className="flex flex-1 flex-col px-3" aria-label="Main">
        {NAV.map((group, g) => (
          <div key={g} className={cx(g > 0 && 'mt-5')}>
            {group.title && (
              <div className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">{group.title}</div>
            )}
            <div className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <NavButton key={item.id} item={item} active={screen === item.id} busy={busy[item.id]} />
              ))}
            </div>
          </div>
        ))}
        <div className="mt-auto border-t border-line-soft py-3">
          <NavButton item={{ id: 'status', label: 'Status', icon: Activity }} active={screen === 'status'} extra={health} />
          {overview && <div className="px-3 pt-2 text-[11px] text-faint">v{overview.version}</div>}
        </div>
      </nav>
    </aside>
  );
}

function Current() {
  const { screen, folder } = useStore();
  switch (screen) {
    case 'home':
      return <HomeScreen />;
    case 'scan':
      return <ScanScreen />;
    case 'analyze':
      return <AnalyzeScreen />;
    case 'organize':
      return <OrganizeScreen key={folder ?? 'none'} />;
    case 'search':
      return <SearchScreen />;
    case 'storage':
      return (
        <Suspense fallback={null}>
          <StorageScreen />
        </Suspense>
      );
    case 'status':
      return <StatusScreen />;
  }
}

export default function App() {
  return (
    <StoreProvider>
      <SpaceProvider>
        <TooltipProvider delayDuration={150}>
          <div className="flex h-full">
            <Sidebar />
            <main className="min-w-0 flex-1 overflow-y-auto">
              <div className="mx-auto max-w-[1080px] px-8 py-7">
                <Current />
              </div>
            </main>
          </div>
          <Toaster position="bottom-right" closeButton />
        </TooltipProvider>
      </SpaceProvider>
    </StoreProvider>
  );
}
