import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  MapPin,
  RefreshCw,
  Star,
} from 'lucide-react';
import type {
  AppSettings,
  EtaEntry,
  FavoriteGroup,
  FavoriteItem,
  GmbVariant,
  RouteStopItem,
  UnifiedRoute,
} from '../types/transit';
import {
  fetchBusRouteStops,
  fetchGmbRouteStops,
  fetchGmbVariants,
  fetchKmbRouteEtas,
  fetchUnifiedStopEta,
  sortEtaEntries,
} from '../services/transitApi';
import { CompanyBadge, EtaRow } from './CompanyBadge';

interface RouteDetailViewProps {
  route: UnifiedRoute;
  allRoutes: UnifiedRoute[];
  initialStopId?: string;
  favorites: FavoriteItem[];
  groups: FavoriteGroup[];
  settings: AppSettings;
  refreshTick: number;
  showBackButton: boolean;
  onBack: () => void;
  onSelectRoute: (route: UnifiedRoute) => void;
  onToggleFavorite: (item: Omit<FavoriteItem, 'addedAt'>, groupId?: string) => void;
}

export function RouteDetailView({
  route,
  allRoutes,
  initialStopId,
  favorites,
  groups,
  settings,
  refreshTick,
  showBackButton,
  onBack,
  onSelectRoute,
  onToggleFavorite,
}: RouteDetailViewProps) {
  const [stops, setStops] = useState<RouteStopItem[]>([]);
  const [loadingStops, setLoadingStops] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // GMB specific variant & direction state
  const [gmbVariants, setGmbVariants] = useState<GmbVariant[]>([]);
  const [selectedVariantIdx, setSelectedVariantIdx] = useState(0);
  const [selectedGmbDirIdx, setSelectedGmbDirIdx] = useState(0);

  // Stop ETAs: map of stopSeq -> EtaEntry[]
  const [etaBySeq, setEtaBySeq] = useState<Map<number, EtaEntry[]>>(new Map());
  const [loadingSeq, setLoadingSeq] = useState<number | null>(null);
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  // Group picker popover when bookmarking
  const [pickingStop, setPickingStop] = useState<RouteStopItem | null>(null);
  const stopRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  // Find opposite direction for KMB/LWB/CTB
  const oppositeRoute = useMemo(() => {
    if (route.co === 'GMB') return null;
    const targetBound = route.bound === 'O' ? 'I' : 'O';
    return (
      allRoutes.find(
        (r) =>
          r.route === route.route &&
          r.co === route.co &&
          r.bound === targetBound &&
          r.serviceType === route.serviceType
      ) ||
      allRoutes.find(
        (r) =>
          r.route === route.route && r.co === route.co && r.bound === targetBound
      ) ||
      null
    );
  }, [allRoutes, route]);

  // Active header orig/dest (for GMB uses selected variant & direction)
  const activeHeader = useMemo(() => {
    if (route.co === 'GMB') {
      const v = gmbVariants[selectedVariantIdx];
      const d = v?.directions[selectedGmbDirIdx];
      if (v && d) {
        return {
          origTc: d.origTc,
          destTc: d.destTc,
          descTc: v.descriptionTc,
          gmbRouteId: v.routeId,
          gmbRouteSeq: d.routeSeq,
        };
      }
    }
    return {
      origTc: route.origTc,
      destTc: route.destTc,
      descTc: route.serviceType !== '1' ? `特別班次 (${route.serviceType})` : '',
      gmbRouteId: route.gmbRouteId,
      gmbRouteSeq: route.gmbRouteSeq,
    };
  }, [route, gmbVariants, selectedVariantIdx, selectedGmbDirIdx]);

  // 1. Load route stops (or GMB variants first)
  useEffect(() => {
    let cancelled = false;
    setLoadingStops(true);
    setError(null);
    setStops([]);
    setEtaBySeq(new Map());
    setExpandedSeq(null);
    setPickingStop(null);

    if (route.co === 'GMB' && route.gmbRegion) {
      setSelectedVariantIdx(0);
      setSelectedGmbDirIdx(0);
      fetchGmbVariants(route.gmbRegion, route.route)
        .then((variants) => {
          if (cancelled) return;
          setGmbVariants(variants);
          if (variants.length === 0) {
            setError('找不到此專線小巴路線資料');
            setLoadingStops(false);
            return;
          }
          // If route already specified gmbRouteId/gmbRouteSeq (e.g. opened from Favorites)
          let vIdx = 0;
          let dIdx = 0;
          if (route.gmbRouteId) {
            const foundV = variants.findIndex((v) => v.routeId === route.gmbRouteId);
            if (foundV >= 0) {
              vIdx = foundV;
              if (route.gmbRouteSeq) {
                const foundD = variants[foundV].directions.findIndex(
                  (d) => d.routeSeq === route.gmbRouteSeq
                );
                if (foundD >= 0) dIdx = foundD;
              }
            }
          }
          setSelectedVariantIdx(vIdx);
          setSelectedGmbDirIdx(dIdx);
        })
        .catch((err) => {
          if (!cancelled) {
            setError(`無法載入小巴路線：${(err as Error).message}`);
            setLoadingStops(false);
          }
        });
    } else {
      setGmbVariants([]);
      fetchBusRouteStops(route)
        .then((list) => {
          if (cancelled) return;
          setStops(list);
          setLoadingStops(false);
          if (initialStopId) {
            const target = list.find((s) => s.stopId === initialStopId);
            if (target) {
              setExpandedSeq(target.seq);
              setTimeout(() => {
                stopRefs.current.get(target.seq)?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'center',
                });
              }, 120);
            }
          } else if (list.length > 0 && route.co === 'CTB') {
            setExpandedSeq(list[0].seq);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setError(`無法載入車站列表：${(err as Error).message}`);
            setLoadingStops(false);
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [route, initialStopId]);

  // 2. For GMB: when variant or direction changes, load its stops
  useEffect(() => {
    if (route.co !== 'GMB') return;
    const v = gmbVariants[selectedVariantIdx];
    const d = v?.directions[selectedGmbDirIdx];
    if (!v || !d) return;

    let cancelled = false;
    setLoadingStops(true);
    setEtaBySeq(new Map());
    setExpandedSeq(null);

    fetchGmbRouteStops(v.routeId, d.routeSeq)
      .then((list) => {
        if (cancelled) return;
        setStops(list);
        setLoadingStops(false);
        if (initialStopId) {
          const target = list.find((s) => s.stopId === initialStopId);
          if (target) setExpandedSeq(target.seq);
        } else if (list.length > 0) {
          setExpandedSeq(list[0].seq);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(`無法載入小巴車站：${(err as Error).message}`);
          setLoadingStops(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [route.co, gmbVariants, selectedVariantIdx, selectedGmbDirIdx, initialStopId]);

  // 3. Fetch ETAs for KMB entire route + expanded stop (Joint CTB / CTB / GMB)
  const refreshEtas = useCallback(async () => {
    if (stops.length === 0) return;

    if (route.co === 'KMB' || route.co === 'LWB') {
      try {
        const kmbMap = await fetchKmbRouteEtas(
          route.route,
          route.serviceType,
          route.bound,
          route.co
        );
        // If a joint stop is expanded, also merge its CTB ETA right away
        if (route.isJoint && expandedSeq !== null) {
          const st = stops.find((s) => s.seq === expandedSeq);
          if (st?.ctbStopId) {
            const merged = await fetchUnifiedStopEta({
              co: route.co,
              isJoint: true,
              route: route.route,
              bound: route.bound,
              serviceType: route.serviceType,
              stopId: st.stopId,
              stopSeq: st.seq,
              ctbStopId: st.ctbStopId,
              ctbDir: st.ctbDir,
            });
            kmbMap.set(st.seq, merged);
          }
        }
        setEtaBySeq(kmbMap);
        setLastRefreshed(new Date());
      } catch {
        // Keep previous ETAs on transient failure
      }
      return;
    }

    // CTB or GMB: fetch ETA for the currently expanded stop
    if (expandedSeq !== null) {
      const st = stops.find((s) => s.seq === expandedSeq);
      if (!st) return;
      setLoadingSeq(st.seq);
      try {
        const list = await fetchUnifiedStopEta({
          co: route.co,
          route: route.route,
          bound: route.bound,
          serviceType: route.serviceType,
          stopId: st.stopId,
          stopSeq: st.seq,
          gmbRouteId: st.gmbRouteId ?? activeHeader.gmbRouteId,
          gmbRouteSeq: st.gmbRouteSeq ?? activeHeader.gmbRouteSeq,
        });
        setEtaBySeq((prev) => {
          const next = new Map(prev);
          next.set(st.seq, list);
          return next;
        });
        setLastRefreshed(new Date());
      } finally {
        setLoadingSeq(null);
      }
    }
  }, [stops, route, expandedSeq, activeHeader.gmbRouteId, activeHeader.gmbRouteSeq]);

  useEffect(() => {
    refreshEtas();
  }, [refreshEtas, refreshTick]);

  // Expand stop handler (loads CTB / Joint CTB / GMB ETA on demand)
  const handleExpandStop = async (st: RouteStopItem) => {
    if (expandedSeq === st.seq) {
      setExpandedSeq(null);
      return;
    }
    setExpandedSeq(st.seq);
    if (route.co === 'CTB' || route.co === 'GMB' || (route.isJoint && st.ctbStopId)) {
      setLoadingSeq(st.seq);
      try {
        const list = await fetchUnifiedStopEta({
          co: route.co,
          isJoint: route.isJoint,
          route: route.route,
          bound: route.bound,
          serviceType: route.serviceType,
          stopId: st.stopId,
          stopSeq: st.seq,
          ctbStopId: st.ctbStopId,
          ctbDir: st.ctbDir,
          gmbRouteId: st.gmbRouteId ?? activeHeader.gmbRouteId,
          gmbRouteSeq: st.gmbRouteSeq ?? activeHeader.gmbRouteSeq,
        });
        setEtaBySeq((prev) => {
          const next = new Map(prev);
          next.set(st.seq, list.sort(sortEtaEntries));
          return next;
        });
        setLastRefreshed(new Date());
      } finally {
        setLoadingSeq(null);
      }
    }
  };

  const makeFavId = (st: RouteStopItem) => {
    if (route.co === 'GMB') {
      return `GMB|${route.gmbRegion}|${route.route}|${st.gmbRouteId}|${st.gmbRouteSeq}|${st.seq}`;
    }
    return `${route.co}|${route.route}|${route.bound}|${route.serviceType}|${st.stopId}`;
  };

  const isStopFavorited = (st: RouteStopItem) =>
    favorites.some((f) => f.id === makeFavId(st));

  const buildFavoritePayload = (
    st: RouteStopItem,
    groupId: string
  ): Omit<FavoriteItem, 'addedAt'> => ({
    id: makeFavId(st),
    groupId,
    co: route.co,
    isJoint: route.isJoint,
    route: route.route,
    bound: route.bound,
    serviceType: route.serviceType,
    stopId: st.stopId,
    stopSeq: st.seq,
    stopNameTc: st.nameTc,
    stopNameEn: st.nameEn,
    destTc: activeHeader.destTc,
    origTc: activeHeader.origTc,
    ctbStopId: st.ctbStopId,
    ctbDir: st.ctbDir,
    gmbRegion: route.gmbRegion,
    gmbRouteId: st.gmbRouteId ?? activeHeader.gmbRouteId,
    gmbRouteSeq: st.gmbRouteSeq ?? activeHeader.gmbRouteSeq,
    gmbDescriptionTc: activeHeader.descTc,
  });

  const handleStarClick = (e: React.MouseEvent, st: RouteStopItem) => {
    e.stopPropagation();
    if (isStopFavorited(st)) {
      onToggleFavorite(buildFavoritePayload(st, groups[0]?.id || 'other'));
      setPickingStop(null);
      return;
    }
    if (groups.length <= 1) {
      onToggleFavorite(buildFavoritePayload(st, groups[0]?.id || 'other'));
    } else {
      setPickingStop((prev) => (prev?.seq === st.seq ? null : st));
    }
  };

  const currentGmbVariant = gmbVariants[selectedVariantIdx];

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950">
      {/* Route Header */}
      <div className="shrink-0 px-4 pt-3 pb-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            {showBackButton && (
              <button
                onClick={onBack}
                className="mt-0.5 p-2 -ml-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition"
                aria-label="返回"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <div className="min-w-0">
              <div className="flex items-center flex-wrap gap-2">
                <span className="text-2xl font-black tracking-tight tabular-nums text-slate-900 dark:text-white">
                  {route.route}
                </span>
                <CompanyBadge
                  co={route.co}
                  isJoint={route.isJoint}
                  gmbRegion={route.gmbRegion}
                />
                {activeHeader.descTc && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    {activeHeader.descTc}
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300">
                <span className="truncate">{activeHeader.origTc}</span>
                <span className="text-slate-400 shrink-0">→</span>
                <span className="font-bold text-slate-900 dark:text-white truncate">
                  {activeHeader.destTc}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Bus direction swap button */}
            {oppositeRoute && (
              <button
                onClick={() => onSelectRoute(oppositeRoute)}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 active:scale-95 transition"
                title="切換往返方向"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>往返</span>
              </button>
            )}
            <button
              onClick={refreshEtas}
              className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 active:scale-95 transition"
              title="立即更新到站時間"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* GMB Variant & Direction Switcher */}
        {route.co === 'GMB' && gmbVariants.length > 0 && (
          <div className="mt-2.5 space-y-2">
            {gmbVariants.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {gmbVariants.map((v, idx) => (
                  <button
                    key={v.routeId}
                    onClick={() => {
                      setSelectedVariantIdx(idx);
                      setSelectedGmbDirIdx(0);
                    }}
                    className={`shrink-0 text-xs px-2.5 py-1 rounded-lg font-medium transition ${
                      idx === selectedVariantIdx
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {v.descriptionTc}
                  </button>
                ))}
              </div>
            )}
            {currentGmbVariant && currentGmbVariant.directions.length > 1 && (
              <div className="grid grid-cols-2 gap-1.5">
                {currentGmbVariant.directions.map((d, idx) => (
                  <button
                    key={d.routeSeq}
                    onClick={() => setSelectedGmbDirIdx(idx)}
                    className={`text-xs px-2.5 py-1.5 rounded-lg font-semibold truncate transition ${
                      idx === selectedGmbDirIdx
                        ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-transparent'
                    }`}
                  >
                    往 {d.destTc}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Info bar */}
        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            共 {stops.length} 個分站
            {route.isJoint ? ' · 點擊車站即合併九巴＋城巴班次' : ' · 點擊車站查看詳細班次'}
          </span>
          {lastRefreshed && (
            <span className="inline-flex items-center gap-1 font-mono">
              <Clock className="w-3 h-3" />
              {lastRefreshed.toLocaleTimeString('zh-HK', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
              })}
            </span>
          )}
        </div>
      </div>

      {/* Stops Timeline List */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        {loadingStops ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-400 gap-3">
            <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
            <span className="text-sm">正在載入沿途車站及實時班次...</span>
          </div>
        ) : error ? (
          <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm text-center">
            {error}
          </div>
        ) : stops.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">
            此方向暫無分站資料，請嘗試切換往返方向。
          </div>
        ) : (
          stops.map((st) => {
            const isExpanded = expandedSeq === st.seq;
            const etas = etaBySeq.get(st.seq) || [];
            const fav = isStopFavorited(st);
            const firstEta = etas.find((x) => x.minutes !== null);
            const isLoadingThis = loadingSeq === st.seq;

            return (
              <div
                key={`${st.seq}-${st.stopId}`}
                ref={(el) => {
                  if (el) stopRefs.current.set(st.seq, el);
                }}
                className={`rounded-2xl border transition-all ${
                  isExpanded
                    ? 'bg-white dark:bg-slate-900 border-amber-500/50 shadow-md shadow-amber-500/5'
                    : 'bg-white/90 dark:bg-slate-900/70 border-slate-200/80 dark:border-slate-800/90 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => handleExpandStop(st)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') handleExpandStop(st);
                  }}
                  className="w-full text-left px-3.5 py-3 flex items-center gap-3 cursor-pointer"
                >
                  {/* Sequence badge */}
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 tabular-nums ${
                      isExpanded
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {st.seq}
                  </div>

                  {/* Stop Name */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                        {st.nameTc}
                      </span>
                      {route.isJoint && st.ctbStopId && (
                        <span className="text-[9px] px-1 py-0.5 rounded bg-amber-400/20 text-amber-700 dark:text-amber-300 font-semibold shrink-0">
                          聯
                        </span>
                      )}
                    </div>
                    {settings.showEnglishName && st.nameEn && (
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {st.nameEn}
                      </div>
                    )}
                  </div>

                  {/* Preview ETA (when collapsed) */}
                  {!isExpanded && firstEta && (
                    <div className="text-right shrink-0 tabular-nums">
                      <span
                        className={`text-sm font-extrabold ${
                          firstEta.minutes! <= 1
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {firstEta.minutes! <= 1 ? '即將' : `${firstEta.minutes}分`}
                      </span>
                    </div>
                  )}

                  {/* Favorite Star Button */}
                  <button
                    onClick={(e) => handleStarClick(e, st)}
                    className={`p-2 rounded-xl transition active:scale-90 shrink-0 ${
                      fav
                        ? 'text-amber-500 bg-amber-500/10'
                        : 'text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title={fav ? '取消收藏' : '加入常用車站'}
                  >
                    <Star className={`w-4 h-4 ${fav ? 'fill-current' : ''}`} />
                  </button>

                  {isExpanded ? (
                    <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </div>

                {/* Group Picker Strip (when adding favorite with multiple groups) */}
                {pickingStop?.seq === st.seq && (
                  <div className="px-3.5 pb-3 pt-1 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1.5 flex-wrap bg-amber-500/5">
                    <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">
                      收藏到分組：
                    </span>
                    {groups.map((g) => (
                      <button
                        key={g.id}
                        onClick={() => {
                          onToggleFavorite(buildFavoritePayload(st, g.id), g.id);
                          setPickingStop(null);
                        }}
                        className="text-xs px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold hover:bg-amber-400 active:scale-95 transition"
                      >
                        {g.name}
                      </button>
                    ))}
                    <button
                      onClick={() => setPickingStop(null)}
                      className="text-xs px-2 py-1 text-slate-400 hover:text-slate-600"
                    >
                      取消
                    </button>
                  </div>
                )}

                {/* Expanded Real-Time ETAs */}
                {isExpanded && (
                  <div className="px-4 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                    {isLoadingThis ? (
                      <div className="flex items-center gap-2 py-2 text-xs text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                        <span>
                          {route.isJoint
                            ? '正在同步九巴及城巴實時班次...'
                            : '正在查詢實時到站時間...'}
                        </span>
                      </div>
                    ) : etas.length === 0 ? (
                      <div className="py-2 text-xs text-slate-400 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5" />
                        <span>現時暫無實時班次資料（可能未到服務時間或尾班車已過）</span>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                        {etas.slice(0, 6).map((entry, idx) => (
                          <EtaRow
                            key={`${entry.co}-${entry.etaIso}-${idx}`}
                            entry={entry}
                            showCompany={Boolean(route.isJoint)}
                            showRemarks={settings.showRemarks}
                            primary={idx === 0}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
