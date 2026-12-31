import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  FolderPlus,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AppSettings,
  EtaEntry,
  FavoriteGroup,
  FavoriteItem,
} from '../types/transit';
import { fetchUnifiedStopEta } from '../services/transitApi';
import { CompanyBadge, EtaRow } from './CompanyBadge';

interface FavoritesViewProps {
  favorites: FavoriteItem[];
  groups: FavoriteGroup[];
  activeGroupId: string;
  settings: AppSettings;
  refreshTick: number;
  isWideGrid: boolean;
  onSelectGroup: (groupId: string) => void;
  onAddGroup: (name: string) => void;
  onOpenFavorite: (fav: FavoriteItem) => void;
  onRemoveFavorite: (id: string) => void;
  onMoveFavorite: (id: string, dir: 'up' | 'down') => void;
  onChangeFavoriteGroup: (id: string, groupId: string) => void;
  onGoSearch: (prefill?: string) => void;
}

export function FavoritesView({
  favorites,
  groups,
  activeGroupId,
  settings,
  refreshTick,
  isWideGrid,
  onSelectGroup,
  onAddGroup,
  onOpenFavorite,
  onRemoveFavorite,
  onMoveFavorite,
  onChangeFavoriteGroup,
  onGoSearch,
}: FavoritesViewProps) {
  const [etaMap, setEtaMap] = useState<Map<string, EtaEntry[]>>(new Map());
  const [loadingMap, setLoadingMap] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState(false);
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');

  const visibleFavorites = useMemo(() => {
    if (activeGroupId === 'ALL') return favorites;
    return favorites.filter((f) => f.groupId === activeGroupId);
  }, [favorites, activeGroupId]);

  const refreshAllVisible = useCallback(async () => {
    if (visibleFavorites.length === 0) return;
    setLoadingMap(new Set(visibleFavorites.map((f) => f.id)));

    await Promise.all(
      visibleFavorites.map(async (fav) => {
        try {
          const list = await fetchUnifiedStopEta({
            co: fav.co,
            isJoint: fav.isJoint,
            route: fav.route,
            bound: fav.bound,
            serviceType: fav.serviceType,
            stopId: fav.stopId,
            stopSeq: fav.stopSeq,
            ctbStopId: fav.ctbStopId,
            ctbDir: fav.ctbDir,
            gmbRouteId: fav.gmbRouteId,
            gmbRouteSeq: fav.gmbRouteSeq,
          });
          setEtaMap((prev) => {
            const next = new Map(prev);
            next.set(fav.id, list);
            return next;
          });
        } catch {
          // keep old eta on error
        } finally {
          setLoadingMap((prev) => {
            const next = new Set(prev);
            next.delete(fav.id);
            return next;
          });
        }
      })
    );
  }, [visibleFavorites]);

  useEffect(() => {
    refreshAllVisible();
  }, [refreshAllVisible, refreshTick]);

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newGroupName.trim();
    if (!clean) return;
    onAddGroup(clean);
    setNewGroupName('');
    setAddingGroup(false);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Group Filter Bar */}
      <div className="shrink-0 px-3.5 pt-2.5 pb-2 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/70 backdrop-blur">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            <button
              onClick={() => onSelectGroup('ALL')}
              className={`shrink-0 text-xs px-3 py-1.5 rounded-full font-semibold transition ${
                activeGroupId === 'ALL'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              全部 ({favorites.length})
            </button>
            {groups.map((g) => {
              const count = favorites.filter((f) => f.groupId === g.id).length;
              return (
                <button
                  key={g.id}
                  onClick={() => onSelectGroup(g.id)}
                  className={`shrink-0 text-xs px-3 py-1.5 rounded-full font-semibold transition ${
                    activeGroupId === g.id
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {g.name}
                  {count > 0 ? ` (${count})` : ''}
                </button>
              );
            })}
            <button
              onClick={() => setAddingGroup((v) => !v)}
              className="shrink-0 p-1.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-amber-500 transition"
              title="新增分組"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {favorites.length > 0 && (
            <button
              onClick={() => setEditing((v) => !v)}
              className={`shrink-0 text-xs px-2.5 py-1 rounded-lg font-medium transition ${
                editing
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {editing ? '完成' : '編輯'}
            </button>
          )}
        </div>

        {addingGroup && (
          <form onSubmit={handleCreateGroup} className="mt-2 flex items-center gap-2">
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="例如：週末、屋企、地鐵轉乘..."
              maxLength={12}
              autoFocus
              className="flex-1 text-xs px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-amber-500"
            />
            <button
              type="submit"
              className="text-xs px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-bold"
            >
              新增
            </button>
          </form>
        )}
      </div>

      {/* Favorite Cards */}
      <div className="flex-1 overflow-y-auto p-3.5">
        {visibleFavorites.length === 0 ? (
          <div className="max-w-md mx-auto mt-10 text-center space-y-5">
            <div className="w-16 h-16 mx-auto rounded-3xl bg-gradient-to-br from-red-500/20 via-amber-500/20 to-emerald-500/20 border border-amber-500/30 flex items-center justify-center">
              <Sparkles className="w-8 h-8 text-amber-500" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                {favorites.length === 0
                  ? '仲未收藏常用車站'
                  : '呢個分組暫時未有車站'}
              </h2>
              <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                搵一條你每日搭嘅九巴、城巴或專線小巴路線，撳車站隔離粒星{' '}
                <span className="text-amber-500 font-bold">★</span>{' '}
                收藏，下次一開 App 即刻睇到站時間，完全零廣告！
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
              <button
                onClick={() => onGoSearch()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-amber-500 text-slate-950 font-bold text-sm hover:bg-amber-400 active:scale-95 transition shadow-lg shadow-amber-500/20"
              >
                <Search className="w-4 h-4" />
                搜尋巴士／小巴路線
              </button>
            </div>
            <div className="pt-2">
              <div className="text-xs text-slate-400 mb-2">熱門路線快速試睇：</div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {['104', '968', '1A', 'A21', 'E23', '118'].map((rt) => (
                  <button
                    key={rt}
                    onClick={() => onGoSearch(rt)}
                    className="text-xs font-bold px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-amber-500 transition tabular-nums"
                  >
                    {rt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div
            className={`grid gap-3 ${
              isWideGrid ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3' : 'grid-cols-1'
            }`}
          >
            {visibleFavorites.map((fav) => {
              const etas = etaMap.get(fav.id) || [];
              const isLoading = loadingMap.has(fav.id) && etas.length === 0;
              const groupObj = groups.find((g) => g.id === fav.groupId);

              return (
                <div
                  key={fav.id}
                  onClick={() => !editing && onOpenFavorite(fav)}
                  className={`rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-3.5 shadow-sm transition ${
                    editing
                      ? ''
                      : 'cursor-pointer hover:border-amber-500/50 active:scale-[0.99]'
                  }`}
                >
                  {/* Card Top Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center flex-wrap gap-1.5">
                        <span className="text-2xl font-black tracking-tight tabular-nums text-slate-900 dark:text-white leading-none">
                          {fav.route}
                        </span>
                        <CompanyBadge
                          co={fav.co}
                          isJoint={fav.isJoint}
                          gmbRegion={fav.gmbRegion}
                          compact
                        />
                        {activeGroupId === 'ALL' && groupObj && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                            {groupObj.name}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                        {fav.stopNameTc}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        往 {fav.destTc}
                      </div>
                    </div>

                    {/* Primary big ETA pill on right */}
                    {!editing && (
                      <div className="text-right shrink-0 pl-2">
                        {isLoading ? (
                          <Loader2 className="w-5 h-5 animate-spin text-amber-500 mt-1" />
                        ) : etas.length > 0 && etas[0].minutes !== null ? (
                          <div className="tabular-nums">
                            {etas[0].minutes <= 1 ? (
                              <div className="text-base font-black text-emerald-600 dark:text-emerald-400">
                                即將抵達
                              </div>
                            ) : (
                              <div className="flex items-baseline justify-end gap-0.5">
                                <span className="text-2xl font-black text-amber-600 dark:text-amber-400 leading-none">
                                  {etas[0].minutes}
                                </span>
                                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                                  分
                                </span>
                              </div>
                            )}
                            {fav.isJoint && (
                              <div className="mt-1 flex justify-end">
                                <CompanyBadge co={etas[0].co} compact />
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">暫無班次</span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Secondary upcoming buses */}
                  {!editing && etas.length > 1 && (
                    <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-0.5">
                      {etas.slice(1, 3).map((entry, idx) => (
                        <EtaRow
                          key={`${entry.co}-${entry.etaIso}-${idx}`}
                          entry={entry}
                          showCompany={Boolean(fav.isJoint)}
                          showRemarks={settings.showRemarks}
                        />
                      ))}
                    </div>
                  )}

                  {/* Edit Controls */}
                  {editing && (
                    <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                      <select
                        value={fav.groupId}
                        onChange={(e) =>
                          onChangeFavoriteGroup(fav.id, e.target.value)
                        }
                        className="text-xs px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                      >
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            分組：{g.name}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => onMoveFavorite(fav.id, 'up')}
                          className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                          title="上移"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => onMoveFavorite(fav.id, 'down')}
                          className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                          title="下移"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => onRemoveFavorite(fav.id)}
                          className="p-1.5 rounded-lg bg-red-500/10 text-red-500"
                          title="移除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Quick Add Card */}
            {!editing && (
              <button
                onClick={() => onGoSearch()}
                className="rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-800 p-4 flex items-center justify-center gap-2 text-sm font-semibold text-slate-400 hover:text-amber-500 hover:border-amber-500/50 transition min-h-[88px]"
              >
                <Plus className="w-4 h-4" />
                加入更多路線／車站
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
