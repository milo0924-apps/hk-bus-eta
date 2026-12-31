import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Columns2,
  Loader2,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Navigation,
  RefreshCw,
  Route as RouteIcon,
  Star,
} from 'lucide-react';
import type {
  AppSettings,
  EtaEntry,
  FavoriteItem,
  GmbVariant,
  RouteStopItem,
  UnifiedRoute,
} from '../types/transit';
import {
  enrichGmbStopsWithCoords,
  fetchBusRouteStops,
  fetchGmbRouteStops,
  fetchGmbVariants,
  fetchKmbRouteEtas,
  fetchUnifiedStopEta,
  haversineMeters,
  sortEtaEntries,
} from '../services/transitApi';
import {
  getRouteFareAndSchedule,
  type RouteFareSchedule,
} from '../services/fareTimetable';
import {
  getSilentUserCoords,
  getUserCoords,
  watchUserCoords,
  type UserCoords,
} from '../services/location';
import { CompanyBadge, EtaRow } from './CompanyBadge';
import { RouteMap } from './RouteMap';

interface RouteDetailViewProps {
  route: UnifiedRoute;
  allRoutes: UnifiedRoute[];
  initialStopId?: string;
  favorites: FavoriteItem[];
  settings: AppSettings;
  refreshTick: number;
  showBackButton: boolean;
  canToggleSplit?: boolean;
  isFullWidthDetail?: boolean;
  onToggleFullWidthDetail?: () => void;
  onBack: () => void;
  onSelectRoute: (route: UnifiedRoute) => void;
  onToggleFavorite: (item: Omit<FavoriteItem, 'addedAt'>) => void;
}

/**
 * Estimate bus ride duration (in minutes) between two stops along a route,
 * blending official total route journeyTimeMin with segment distance + stop span.
 */
function estimateSegmentMinutes(
  stops: RouteStopItem[],
  fromIdx: number,
  toIdx: number,
  totalJourneyMin: number | null
): number {
  const startIdx = Math.min(fromIdx, toIdx);
  const endIdx = Math.max(fromIdx, toIdx);
  const span = endIdx - startIdx;
  if (span <= 0) return 0;

  const totalStopsSpan = Math.max(1, stops.length - 1);
  const stopRatio = span / totalStopsSpan;

  // Compute polyline distance ratio if stop GPS coords exist
  let segDist = 0;
  let totalDist = 0;
  let hasAllCoords = true;
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (
      a.lat === undefined ||
      a.lng === undefined ||
      b.lat === undefined ||
      b.lng === undefined
    ) {
      hasAllCoords = false;
      break;
    }
    const d = haversineMeters(a.lat, a.lng, b.lat, b.lng);
    totalDist += d;
    if (i >= startIdx && i < endIdx) segDist += d;
  }

  const ratio =
    hasAllCoords && totalDist > 100
      ? 0.55 * (segDist / totalDist) + 0.45 * stopRatio
      : stopRatio;

  if (totalJourneyMin && totalJourneyMin > 0) {
    return Math.max(2, Math.round(totalJourneyMin * ratio));
  }

  // Fallback when TD journeyTime is unavailable: distance (~20 km/h urban bus) + stop dwell
  if (hasAllCoords && segDist > 0) {
    return Math.max(2, Math.round(segDist / 330 + span * 0.7));
  }
  return Math.max(2, Math.round(span * 2.2));
}

function formatArrivalClock(minutesFromNow: number): string {
  const dt = new Date(Date.now() + minutesFromNow * 60000);
  return dt.toLocaleTimeString('zh-HK', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function RouteDetailView({
  route,
  allRoutes,
  initialStopId,
  favorites,
  settings,
  refreshTick,
  showBackButton,
  canToggleSplit,
  isFullWidthDetail,
  onToggleFullWidthDetail,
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

  // Fare & Timetable
  const [fareSchedule, setFareSchedule] = useState<RouteFareSchedule | null>(null);
  const [showTimetable, setShowTimetable] = useState(false);

  // Live Interactive Map & Real-Time User GPS tracking
  const [showMap, setShowMap] = useState(true);
  const [userCoords, setUserCoords] = useState<UserCoords | null>(null);

  // Nearest stop auto-detection
  const [nearestInfo, setNearestInfo] = useState<{
    seq: number;
    index: number;
    nameTc: string;
    distanceMeters: number;
  } | null>(null);

  // Stop ETAs: map of stopSeq -> EtaEntry[]
  const [etaBySeq, setEtaBySeq] = useState<Map<number, EtaEntry[]>>(new Map());
  const [loadingSeq, setLoadingSeq] = useState<number | null>(null);
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  const stopRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  // Opposite direction for KMB/LWB/CTB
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

  // Active header orig/dest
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

  // Watch live GPS while inspecting a route so map blue dot & nearest distance update live!
  useEffect(() => {
    const stopWatch = watchUserCoords((coords) => {
      setUserCoords(coords);
    });
    return stopWatch;
  }, []);

  // Recompute nearest stop dynamically as live GPS updates or GMB coords finish enriching
  useEffect(() => {
    if (!userCoords || stops.length === 0) return;
    let closest: { seq: number; idx: number; nameTc: string; dist: number } | null = null;
    for (let i = 0; i < stops.length; i++) {
      const st = stops[i];
      if (st.lat === undefined || st.lng === undefined) continue;
      const d = haversineMeters(userCoords.lat, userCoords.lng, st.lat, st.lng);
      if (!closest || d < closest.dist) {
        closest = { seq: st.seq, idx: i, nameTc: st.nameTc, dist: d };
      }
    }
    if (closest && closest.dist <= 25000) {
      setNearestInfo({
        seq: closest.seq,
        index: closest.idx,
        nameTc: closest.nameTc,
        distanceMeters: Math.round(closest.dist),
      });
    }
  }, [userCoords, stops]);

  // Load Fare & Timetable immediately from local bundle
  useEffect(() => {
    let cancelled = false;
    setFareSchedule(null);
    setShowTimetable(false);
    getRouteFareAndSchedule(route, {
      gmbRouteId: activeHeader.gmbRouteId,
      gmbRouteSeq: activeHeader.gmbRouteSeq,
      activeDestTc: activeHeader.destTc,
    }).then((info) => {
      if (!cancelled) setFareSchedule(info);
    });
    return () => {
      cancelled = true;
    };
  }, [route, activeHeader.gmbRouteId, activeHeader.gmbRouteSeq, activeHeader.destTc]);

  // Detect nearest stop (always runs so journey-time estimates work even when opened from Favorites!)
  const autoFocusStop = useCallback(
    async (list: RouteStopItem[]) => {
      if (list.length === 0) return;

      const coords = await getSilentUserCoords();
      let detectedNearest: {
        seq: number;
        index: number;
        nameTc: string;
        distanceMeters: number;
      } | null = null;

      if (coords) {
        let closest: { seq: number; idx: number; nameTc: string; dist: number } | null =
          null;
        for (let i = 0; i < list.length; i++) {
          const st = list[i];
          if (st.lat === undefined || st.lng === undefined) continue;
          const d = haversineMeters(coords.lat, coords.lng, st.lat, st.lng);
          if (!closest || d < closest.dist) {
            closest = { seq: st.seq, idx: i, nameTc: st.nameTc, dist: d };
          }
        }
        if (closest && closest.dist <= 25000) {
          detectedNearest = {
            seq: closest.seq,
            index: closest.idx,
            nameTc: closest.nameTc,
            distanceMeters: Math.round(closest.dist),
          };
          setNearestInfo(detectedNearest);
        }
      }

      if (initialStopId) {
        const target = list.find((s) => s.stopId === initialStopId);
        if (target) {
          setExpandedSeq(target.seq);
          setTimeout(() => {
            stopRefs.current.get(target.seq)?.scrollIntoView({
              behavior: 'smooth',
              block: 'center',
            });
          }, 150);
          return;
        }
      }

      if (detectedNearest) {
        setExpandedSeq(detectedNearest.seq);
        setTimeout(() => {
          stopRefs.current.get(detectedNearest!.seq)?.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
          });
        }, 180);
        return;
      }

      setExpandedSeq(list[0].seq);
    },
    [initialStopId]
  );

  // 1. Load route stops
  useEffect(() => {
    let cancelled = false;
    setLoadingStops(true);
    setError(null);
    setStops([]);
    setEtaBySeq(new Map());
    setExpandedSeq(null);
    setNearestInfo(null);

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
          autoFocusStop(list);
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
  }, [route, autoFocusStop]);

  // 2. For GMB: load stops when variant/direction changes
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
        autoFocusStop(list);
        // Enrich GMB stops with official WGS84 coords in background so GMB routes show live maps too!
        enrichGmbStopsWithCoords(list)
          .then((enriched) => {
            if (!cancelled) setStops(enriched);
          })
          .catch(() => {});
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
  }, [route.co, gmbVariants, selectedVariantIdx, selectedGmbDirIdx, autoFocusStop]);

  // 3. Fetch ETAs (also fetch nearest stop ETA on CTB so arrival clock estimate works!)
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

    // CTB or GMB: fetch ETA for expanded stop (and nearest stop if different)
    const seqsToFetch = new Set<number>();
    if (expandedSeq !== null) seqsToFetch.add(expandedSeq);
    if (nearestInfo) seqsToFetch.add(nearestInfo.seq);

    if (seqsToFetch.size > 0) {
      if (expandedSeq !== null) setLoadingSeq(expandedSeq);
      try {
        await Promise.all(
          Array.from(seqsToFetch).map(async (sq) => {
            const st = stops.find((s) => s.seq === sq);
            if (!st) return;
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
          })
        );
        setLastRefreshed(new Date());
      } finally {
        setLoadingSeq(null);
      }
    }
  }, [
    stops,
    route,
    expandedSeq,
    nearestInfo,
    activeHeader.gmbRouteId,
    activeHeader.gmbRouteSeq,
  ]);

  useEffect(() => {
    refreshEtas();
  }, [refreshEtas, refreshTick]);

  // Expand stop handler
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

  // Instant 1-tap favorite toggle (no group picker!)
  const handleStarClick = (e: React.MouseEvent, st: RouteStopItem) => {
    e.stopPropagation();
    onToggleFavorite({
      id: makeFavId(st),
      groupId: 'default',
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
  };

  const currentGmbVariant = gmbVariants[selectedVariantIdx];
  const isOutOfService =
    fareSchedule?.serviceStatus === 'after_last' ||
    fareSchedule?.serviceStatus === 'before_first' ||
    fareSchedule?.serviceStatus === 'no_service_today';

  // Next bus minutes at the user's nearest stop (for estimating exact arrival clock time!)
  const nearestStopNextBusMin = useMemo(() => {
    if (!nearestInfo) return null;
    const list = etaBySeq.get(nearestInfo.seq) || [];
    const first = list.find((e) => e.minutes !== null);
    return first?.minutes ?? null;
  }, [nearestInfo, etaBySeq]);

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950">
      {/* Route Header */}
      <div className="shrink-0 px-4 pt-3 pb-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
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
                {fareSchedule?.fullFare && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 tabular-nums">
                    <Coins className="w-3 h-3" />
                    全程 ${fareSchedule.fullFare}
                  </span>
                )}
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
            {canToggleSplit && onToggleFullWidthDetail && (
              <button
                onClick={onToggleFullWidthDetail}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 active:scale-95 transition"
                title={isFullWidthDetail ? '切換為左右分屏（可拖拉闊度）' : '放大至全屏顯示'}
              >
                {isFullWidthDetail ? (
                  <>
                    <Columns2 className="w-3.5 h-3.5" />
                    <span>分屏</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>全屏</span>
                  </>
                )}
              </button>
            )}
            <button
              onClick={() => setShowMap((v) => !v)}
              className={`p-2 rounded-xl transition active:scale-95 ${
                showMap
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
              title={showMap ? '隱藏即時地圖' : '顯示即時地圖'}
              aria-label={showMap ? '隱藏即時地圖' : '顯示即時地圖'}
            >
              <MapIcon className="w-4 h-4" />
            </button>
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

        {/* First/Last Bus & Timetable Summary Bar */}
        {fareSchedule && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap text-xs">
                {fareSchedule.todayFirstBus && fareSchedule.todayLastBus ? (
                  <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-amber-500" />
                    首班 <strong>{fareSchedule.todayFirstBus}</strong> · 尾班{' '}
                    <strong>{fareSchedule.todayLastBus}</strong>
                  </span>
                ) : null}
                {fareSchedule.journeyTimeMin && (
                  <span className="text-[11px] text-slate-400">
                    全程約 {fareSchedule.journeyTimeMin} 分鐘
                  </span>
                )}
              </div>

              {fareSchedule.timetableGroups.length > 0 && (
                <button
                  onClick={() => setShowTimetable((v) => !v)}
                  className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg transition ${
                    showTimetable
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-amber-500'
                  }`}
                >
                  <CalendarClock className="w-3.5 h-3.5" />
                  <span>{showTimetable ? '收起更表' : '班次更表'}</span>
                </button>
              )}
            </div>

            {/* Out-of-Service Warning Banner */}
            {isOutOfService && (
              <div className="px-3 py-2 rounded-xl bg-red-500/12 border border-red-500/35 text-red-700 dark:text-red-300 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-500" />
                <span>{fareSchedule.serviceStatusMessage}</span>
              </div>
            )}

            {/* Expandable Full Timetable */}
            {showTimetable && fareSchedule.timetableGroups.length > 0 && (
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 space-y-3 max-h-56 overflow-y-auto">
                {fareSchedule.timetableGroups.map((grp) => (
                  <div key={grp.dayCode} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        {grp.label}
                        {grp.isToday && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                            今日
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {grp.firstBus} – {grp.lastBus}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] tabular-nums">
                      {grp.slots.map((sl, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900/80 text-slate-700 dark:text-slate-200"
                        >
                          <span className="font-mono">
                            {sl.end ? `${sl.start} – ${sl.end}` : `${sl.start} 開出`}
                          </span>
                          <span className="text-amber-600 dark:text-amber-400 font-semibold">
                            {sl.headwayMin ? `每 ${sl.headwayMin} 分鐘` : '固定班次'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* GMB Variant & Direction Switcher */}
        {route.co === 'GMB' && gmbVariants.length > 0 && (
          <div className="space-y-2">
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
        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span className="truncate">
            共 {stops.length} 個分站
            {nearestInfo
              ? ` · 最近車站：${nearestInfo.nameTc}（${nearestInfo.distanceMeters}m）`
              : ' · 點擊車站查看實時班次'}
          </span>
          {lastRefreshed && (
            <span className="inline-flex items-center gap-1 font-mono shrink-0 ml-2">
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

      {/* Live Interactive Route Map (GPS Blue Dot + All Stops + Walking Distance) */}
      {showMap && !loadingStops && stops.length > 0 && (
        <RouteMap
          co={route.co}
          stops={stops}
          selectedSeq={expandedSeq}
          nearestSeq={nearestInfo?.seq ?? null}
          userCoords={userCoords}
          onSelectStop={(st) => {
            if (expandedSeq !== st.seq) {
              handleExpandStop(st);
            }
            setTimeout(() => {
              stopRefs.current.get(st.seq)?.scrollIntoView({
                behavior: 'smooth',
                block: 'center',
              });
            }, 80);
          }}
          onRequestGps={() => {
            getUserCoords(true)
              .then((c) => setUserCoords(c))
              .catch(() => {});
          }}
        />
      )}

      {/* Stops Timeline List */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        {loadingStops ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-400 gap-3">
            <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
            <span className="text-sm">正在載入沿途車站、分段收費及實時班次...</span>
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
          stops.map((st, idx) => {
            const isExpanded = expandedSeq === st.seq;
            const isNearest = nearestInfo?.seq === st.seq;
            const etas = etaBySeq.get(st.seq) || [];
            const fav = isStopFavorited(st);
            const firstEta = etas.find((x) => x.minutes !== null);
            const isLoadingThis = loadingSeq === st.seq;

            const stopFare =
              idx < stops.length - 1 ? fareSchedule?.stopFares[idx] || '' : '';
            const isDiscountedSection =
              Boolean(stopFare) &&
              Boolean(fareSchedule?.fullFare) &&
              parseFloat(stopFare) < parseFloat(fareSchedule!.fullFare!);

            // Estimated journey time from user's nearest stop to this tapped stop!
            const rideEstimate =
              isExpanded && nearestInfo
                ? (() => {
                    const diffStops = idx - nearestInfo.index;
                    const estMin = estimateSegmentMinutes(
                      stops,
                      nearestInfo.index,
                      idx,
                      fareSchedule?.journeyTimeMin ?? null
                    );
                    return {
                      diffStops,
                      estMin,
                    };
                  })()
                : null;

            return (
              <div
                key={`${st.seq}-${st.stopId}`}
                ref={(el) => {
                  if (el) stopRefs.current.set(st.seq, el);
                }}
                className={`rounded-2xl border transition-all ${
                  isExpanded
                    ? 'bg-white dark:bg-slate-900 border-amber-500/60 shadow-md shadow-amber-500/5'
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
                  className="w-full text-left px-3.5 py-3 flex items-center gap-2.5 cursor-pointer"
                >
                  {/* Sequence badge */}
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 tabular-nums ${
                      isNearest
                        ? 'bg-emerald-500 text-white'
                        : isExpanded
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {st.seq}
                  </div>

                  {/* Stop Name + Nearest Badge + Section Fare */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                        {st.nameTc}
                      </span>
                      {isNearest && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold shrink-0 tabular-nums">
                          <Navigation className="w-2.5 h-2.5" />
                          最近 {nearestInfo!.distanceMeters}m
                        </span>
                      )}
                      {route.isJoint && st.ctbStopId && (
                        <span className="text-[9px] px-1 py-0.5 rounded bg-amber-400/20 text-amber-700 dark:text-amber-300 font-semibold shrink-0">
                          聯
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 mt-0.5">
                      {stopFare && (
                        <span
                          className={`text-[11px] font-semibold tabular-nums ${
                            isDiscountedSection
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          ${stopFare}
                          {isDiscountedSection ? ' 分段' : ''}
                        </span>
                      )}
                      {settings.showEnglishName && st.nameEn && (
                        <span className="text-[11px] text-slate-400 truncate">
                          {st.nameEn}
                        </span>
                      )}
                    </div>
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

                  {/* Instant 1-Tap Favorite Star Button */}
                  <button
                    onClick={(e) => handleStarClick(e, st)}
                    className={`p-2 rounded-xl transition active:scale-90 shrink-0 ${
                      fav
                        ? 'text-amber-500 bg-amber-500/10'
                        : 'text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title={fav ? '取消最愛' : '一按加入最愛'}
                  >
                    <Star className={`w-4 h-4 ${fav ? 'fill-current' : ''}`} />
                  </button>

                  {isExpanded ? (
                    <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </div>

                {/* Expanded Panel: Nearest-Stop Ride Duration Estimate + Live ETAs */}
                {isExpanded && (
                  <div className="px-4 pb-3.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 space-y-2.5">
                    {/* Estimated Ride Time from User's Nearest Stop to Selected Stop */}
                    {rideEstimate && nearestInfo && (
                      <div
                        className={`px-3 py-2 rounded-xl border text-xs flex items-start gap-2 ${
                          rideEstimate.diffStops > 0
                            ? 'bg-blue-500/10 border-blue-500/30 text-blue-800 dark:text-blue-200'
                            : rideEstimate.diffStops === 0
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
                              : 'bg-slate-100 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <RouteIcon className="w-4 h-4 shrink-0 mt-0.5 text-blue-500 dark:text-blue-400" />
                        <div className="space-y-0.5 min-w-0">
                          {rideEstimate.diffStops > 0 ? (
                            <>
                              <div className="font-bold tabular-nums">
                                由最近車站「{nearestInfo.nameTc}」至此站：預計車程約{' '}
                                <span className="text-blue-600 dark:text-blue-300 text-sm">
                                  {rideEstimate.estMin} 分鐘
                                </span>
                                （經 {rideEstimate.diffStops} 個站）
                              </div>
                              {nearestStopNextBusMin !== null && (
                                <div className="text-[11px] opacity-85 tabular-nums">
                                  搭最近車站下班車（
                                  {nearestStopNextBusMin <= 1
                                    ? '即將到站'
                                    : `${nearestStopNextBusMin} 分鐘後到`}
                                  ），預計約{' '}
                                  <strong>
                                    {formatArrivalClock(
                                      nearestStopNextBusMin + rideEstimate.estMin
                                    )}
                                  </strong>{' '}
                                  到達此站（總需時約{' '}
                                  {nearestStopNextBusMin + rideEstimate.estMin} 分鐘）
                                </div>
                              )}
                            </>
                          ) : rideEstimate.diffStops === 0 ? (
                            <div className="font-semibold">
                              此站為目前最近你的上車站（距離 {nearestInfo.distanceMeters}
                              m）· 點擊下方任何目的地車站可即時計算預計車程
                            </div>
                          ) : (
                            <div>
                              此站位於最近車站「{nearestInfo.nameTc}」之前{' '}
                              {Math.abs(rideEstimate.diffStops)} 個站（約{' '}
                              {rideEstimate.estMin} 分鐘車程）
                              {oppositeRoute ? '，如往反方向可點右上角「往返」切換' : ''}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Real-Time ETAs at this Stop */}
                    {isLoadingThis ? (
                      <div className="flex items-center gap-2 py-1 text-xs text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                        <span>
                          {route.isJoint
                            ? '正在同步九巴及城巴實時班次...'
                            : '正在查詢實時到站時間...'}
                        </span>
                      </div>
                    ) : etas.length === 0 ? (
                      <div className="py-1 text-xs text-slate-400 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {isOutOfService
                            ? fareSchedule?.serviceStatusMessage
                            : '現時暫無實時班次資料（可能未到服務時間或尾班車已過）'}
                        </span>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                        {etas.slice(0, 6).map((entry, eIdx) => (
                          <EtaRow
                            key={`${entry.co}-${entry.etaIso}-${eIdx}`}
                            entry={entry}
                            showCompany={Boolean(route.isJoint)}
                            showRemarks={settings.showRemarks}
                            primary={eIdx === 0}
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
