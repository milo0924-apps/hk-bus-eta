import { useMemo } from 'react';
import { ChevronRight, Loader2, Search, X } from 'lucide-react';
import type { CatalogStatus, UnifiedRoute } from '../types/transit';
import type { SavedSearchState } from '../services/storage';
import { CompanyBadge } from './CompanyBadge';

export type FilterMode = SavedSearchState['filter'];

interface SearchViewProps {
  routes: UnifiedRoute[];
  catalogStatus: CatalogStatus;
  loadingCatalog: boolean;
  query: string;
  filter: FilterMode;
  recentSearches: string[];
  selectedRouteId?: string;
  onQueryChange: (q: string) => void;
  onFilterChange: (f: FilterMode) => void;
  onSelectRoute: (route: UnifiedRoute) => void;
}

const FILTER_TABS: { id: FilterMode; label: string }[] = [
  { id: 'ALL', label: '全部' },
  { id: 'KMB', label: '九巴/龍運' },
  { id: 'CTB', label: '城巴' },
  { id: 'GMB', label: '專線小巴' },
  { id: 'JOINT', label: '聯營' },
];

export function SearchView({
  routes,
  catalogStatus,
  loadingCatalog,
  query,
  filter,
  recentSearches,
  selectedRouteId,
  onQueryChange,
  onFilterChange,
  onSelectRoute,
}: SearchViewProps) {

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    const list = routes.filter((r) => {
      if (filter === 'KMB' && r.co !== 'KMB' && r.co !== 'LWB') return false;
      if (filter === 'CTB' && r.co !== 'CTB' && !r.isJoint) return false;
      if (filter === 'GMB' && r.co !== 'GMB') return false;
      if (filter === 'JOINT' && !r.isJoint) return false;

      if (!q) return true;
      return (
        r.route.toUpperCase().startsWith(q) ||
        r.route.toUpperCase().includes(q) ||
        r.destTc.toUpperCase().includes(q) ||
        r.origTc.toUpperCase().includes(q) ||
        r.destEn.toUpperCase().includes(q)
      );
    });

    if (q) {
      // Rank exact route matches first, then startsWith, then destination matches
      list.sort((a, b) => {
        const aExact = a.route.toUpperCase() === q ? 0 : 1;
        const bExact = b.route.toUpperCase() === q ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        const aStart = a.route.toUpperCase().startsWith(q) ? 0 : 1;
        const bStart = b.route.toUpperCase().startsWith(q) ? 0 : 1;
        if (aStart !== bStart) return aStart - bStart;
        return 0;
      });
    }

    return list.slice(0, 120);
  }, [routes, filter, query]);

  return (
    <div className="flex flex-col h-full">
      {/* Search Input & Filter Pills */}
      <div className="shrink-0 p-3.5 pb-2.5 bg-white/85 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="輸入路線號碼或目的地（如 104、968、機場、小巴 1）"
            className="w-full pl-10 pr-9 py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 border border-transparent focus:border-amber-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none transition"
          />
          {query && (
            <button
              onClick={() => onQueryChange('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              aria-label="清除搜尋"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Company Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => onFilterChange(tab.id)}
              className={`shrink-0 text-xs px-3 py-1.5 rounded-full font-semibold transition ${
                filter === tab.id
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Recent searches strip when input empty */}
        {!query && recentSearches.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pt-0.5">
            <span className="text-[11px] text-slate-400 shrink-0">最近：</span>
            {recentSearches.map((term) => (
              <button
                key={term}
                onClick={() => onQueryChange(term)}
                className="shrink-0 text-xs font-bold px-2.5 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-amber-500/20 hover:text-amber-500 transition tabular-nums"
              >
                {term}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Live Loading Status Banner (if CTB/KMB still loading in background) */}
      {loadingCatalog && (
        <div className="shrink-0 px-3.5 py-1.5 bg-amber-500/10 border-b border-amber-500/20 flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span>
            正在同步官方路線表（九巴 {catalogStatus.kmbLoaded ? '✓' : '…'} · 城巴{' '}
            {catalogStatus.ctbLoaded ? '✓' : '…'} · 小巴{' '}
            {catalogStatus.gmbLoaded ? '✓' : '…'}）
          </span>
        </div>
      )}

      {/* Results List */}
      <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-1.5">
        {filtered.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-400">
            {loadingCatalog
              ? '載入路線清單中...'
              : '找不到相符路線，請試其他路線號碼或切換篩選。'}
          </div>
        ) : (
          filtered.map((r) => {
            const isSelected = r.id === selectedRouteId;
            return (
              <button
                key={r.id}
                onClick={() => onSelectRoute(r)}
                className={`w-full text-left px-3.5 py-3 rounded-2xl border flex items-center gap-3 transition active:scale-[0.99] ${
                  isSelected
                    ? 'bg-amber-500/10 border-amber-500/60'
                    : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {/* Route Number Column */}
                <div className="w-16 shrink-0">
                  <div className="text-xl font-black tracking-tight tabular-nums text-slate-900 dark:text-white leading-tight">
                    {r.route}
                  </div>
                  <div className="mt-1">
                    <CompanyBadge
                      co={r.co}
                      isJoint={r.isJoint}
                      gmbRegion={r.gmbRegion}
                      compact
                    />
                  </div>
                </div>

                {/* Destination Info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-slate-400 shrink-0">往</span>
                    <span className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                      {r.destTc}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {r.origTc}
                    {r.serviceType !== '1' ? ` · 特別班次` : ''}
                  </div>
                </div>

                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
