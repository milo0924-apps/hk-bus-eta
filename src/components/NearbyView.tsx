import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Compass,
  Loader2,
  LocateFixed,
  Navigation,
} from 'lucide-react';
import type {
  AppSettings,
  EtaEntry,
  NearbyStopItem,
  UnifiedRoute,
} from '../types/transit';
import {
  fetchJointCtbEtaAtNearbyStop,
  fetchKmbMergedStopsEtas,
  findNearbyStops,
  HK_PRESET_LOCATIONS,
  sortEtaEntries,
} from '../services/transitApi';
import { getUserCoords } from '../services/location';
import { CompanyBadge, EtaRow } from './CompanyBadge';

interface NearbyViewProps {
  allRoutes: UnifiedRoute[];
  settings: AppSettings;
  refreshTick: number;
  onOpenRouteAtStop: (route: UnifiedRoute, stopId: string) => void;
}

export function NearbyView({
  allRoutes,
  settings,
  refreshTick,
  onOpenRouteAtStop,
}: NearbyViewProps) {
  const [coords, setCoords] = useState<{ lat: number; lng: number; label: string } | null>(
    null
  );
  const [radius, setRadius] = useState(450);
  const [locating, setLocating] = useState(false);
  const [loadingStops, setLoadingStops] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stops, setStops] = useState<NearbyStopItem[]>([]);
  const [expandedStopId, setExpandedStopId] = useState<string | null>(null);
  const [stopEtas, setStopEtas] = useState<
    Map<string, Map<string, { stopId: string; etas: EtaEntry[] }>>
  >(new Map());
  const [loadingEtaStopId, setLoadingEtaStopId] = useState<string | null>(null);
  const didAutoLocate = useRef(false);

  const loadStopEta = useCallback(async (stop: NearbyStopItem) => {
    if (stop.co !== 'KMB' && stop.co !== 'LWB') return;
    setLoadingEtaStopId(stop.stopId);
    try {
      const grouped = await fetchKmbMergedStopsEtas(
        stop.stopIds?.length ? stop.stopIds : [stop.stopId]
      );
      setStopEtas((prev) => {
        const next = new Map(prev);
        next.set(stop.stopId, grouped);
        return next;
      });
      setLoadingEtaStopId(null);

      // Background enrichment: for any joint-operated route (like 103, 113, 170, 182),
      // also merge live Citybus ETAs so Citybus departure slots appear right in NearbyView!
      const jointRoutes = stop.routes.filter(
        (r) => r.isJoint && !r.route.startsWith('N')
      );
      if (jointRoutes.length > 0) {
        const ctbResults = await Promise.all(
          jointRoutes.slice(0, 8).map(async (r) => ({
            dirKey: `${r.route}|${r.bound}`,
            stopId: r.stopId,
            ctbEtas: await fetchJointCtbEtaAtNearbyStop({
              route: r.route,
              kmbBound: r.bound,
              destTc: r.destTc,
              stopLat: stop.lat,
              stopLng: stop.lng,
              stopNameTc: stop.nameTc,
            }).catch(() => []),
          }))
        );

        let anyAdded = false;
        const enriched = new Map(grouped);
        for (const { dirKey, stopId: bayStopId, ctbEtas } of ctbResults) {
          if (ctbEtas.length === 0) continue;
          anyAdded = true;
          const prev = enriched.get(dirKey);
          const prevTimed = (prev?.etas || []).filter((e) => e.minutes !== null);
          const mergedEtas = [...prevTimed, ...ctbEtas].sort(sortEtaEntries);
          enriched.set(dirKey, {
            stopId: prev?.stopId || bayStopId,
            etas: mergedEtas,
          });
        }
        if (anyAdded) {
          setStopEtas((prev) => {
            const next = new Map(prev);
            next.set(stop.stopId, enriched);
            return next;
          });
        }
      }
    } finally {
      setLoadingEtaStopId((cur) => (cur === stop.stopId ? null : cur));
    }
  }, []);

  const loadStopsForCoords = useCallback(
    async (lat: number, lng: number, r: number) => {
      setLoadingStops(true);
      setError(null);
      try {
        const list = await findNearbyStops(lat, lng, r, allRoutes);
        setStops(list);
        // Auto-expand closest stop so user sees live point-to-point buses immediately
        if (list.length > 0) {
          setExpandedStopId(list[0].stopId);
          loadStopEta(list[0]);
        } else {
          setExpandedStopId(null);
        }
      } catch (err) {
        setError(`搜尋附近車站失敗：${(err as Error).message}`);
      } finally {
        setLoadingStops(false);
      }
    },
    [allRoutes, loadStopEta]
  );

  const requestGps = useCallback(async (forceRefresh = true) => {
    setLocating(true);
    setError(null);
    try {
      const pos = await getUserCoords(forceRefresh);
      setCoords({
        lat: pos.lat,
        lng: pos.lng,
        label: '目前 GPS 位置',
      });
    } catch (err) {
      setError(
        `無法取得 GPS 定位（${(err as Error).message || '權限被拒或逾時'}），可點選下方香港地區快速瀏覽。`
      );
    } finally {
      setLocating(false);
    }
  }, []);

  // Automatically locate nearby buses as soon as Nearby tab opens!
  useEffect(() => {
    if (didAutoLocate.current) return;
    didAutoLocate.current = true;
    requestGps(false);
  }, [requestGps]);

  useEffect(() => {
    if (coords) {
      loadStopsForCoords(coords.lat, coords.lng, radius);
    }
  }, [coords, radius, loadStopsForCoords]);

  // Auto-refresh expanded nearby stop
  useEffect(() => {
    if (!expandedStopId) return;
    const st = stops.find((s) => s.stopId === expandedStopId);
    if (st) loadStopEta(st);
  }, [expandedStopId, refreshTick, stops, loadStopEta]);

  const handleToggleStop = (stop: NearbyStopItem) => {
    if (expandedStopId === stop.stopId) {
      setExpandedStopId(null);
      return;
    }
    setExpandedStopId(stop.stopId);
    loadStopEta(stop);
  };

  return (
    <div className="flex flex-col h-full">
      {/* GPS Control Header */}
      <div className="shrink-0 p-3.5 bg-white/85 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="flex items-center gap-2">
          <button
            onClick={() => requestGps(true)}
            disabled={locating}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-amber-500 text-slate-950 font-bold text-sm hover:bg-amber-400 active:scale-[0.99] transition disabled:opacity-60"
          >
            {locating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LocateFixed className="w-4 h-4" />
            )}
            <span>{locating ? '正在自動定位...' : '重新 GPS 定位'}</span>
          </button>

          <select
            value={radius}
            onChange={(e) => setRadius(Number(e.target.value))}
            className="px-3 py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
          >
            <option value={250}>250米內</option>
            <option value={450}>450米內</option>
            <option value={800}>800米內</option>
          </select>
        </div>

        {/* Quick HK Landmark Presets */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <span className="text-[11px] text-slate-400 shrink-0 inline-flex items-center gap-1">
            <Compass className="w-3 h-3" />
            切換地區：
          </span>
          {HK_PRESET_LOCATIONS.map((loc) => (
            <button
              key={loc.name}
              onClick={() =>
                setCoords({ lat: loc.lat, lng: loc.lng, label: loc.name })
              }
              className={`shrink-0 text-xs px-2.5 py-1 rounded-full font-medium transition ${
                coords?.label === loc.name
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/40'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {loc.name}
            </button>
          ))}
        </div>

        {coords && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Navigation className="w-3 h-3 text-emerald-500" />
            <span>
              {coords.label} · 找到 {stops.length} 個附近車站（已自動展開最近車站）
            </span>
          </div>
        )}
      </div>

      {/* Nearby Stops List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {error && (
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs">
            {error}
          </div>
        )}

        {(locating || loadingStops) && stops.length === 0 ? (
          <div className="py-16 flex flex-col items-center gap-2.5 text-slate-400">
            <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
            <span className="text-sm">
              {locating ? '正在自動取得 GPS 位置...' : '正在搜尋附近巴士及實時班次...'}
            </span>
          </div>
        ) : stops.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-400">
            方圓 {radius} 米內未找到車站，請嘗試擴大搜尋範圍或點選上方香港地區。
          </div>
        ) : (
          stops.map((stop) => {
            const isExpanded = expandedStopId === stop.stopId;
            const grouped = stopEtas.get(stop.stopId);
            const isLoadingEta = loadingEtaStopId === stop.stopId;

            return (
              <div
                key={`${stop.co}-${stop.stopId}`}
                className={`rounded-2xl border transition ${
                  isExpanded
                    ? 'bg-white dark:bg-slate-900 border-amber-500/50 shadow-sm'
                    : 'bg-white/90 dark:bg-slate-900/75 border-slate-200/80 dark:border-slate-800'
                }`}
              >
                <button
                  onClick={() => handleToggleStop(stop)}
                  className="w-full text-left px-3.5 py-3 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                        {stop.nameTc}
                      </span>
                      <CompanyBadge co={stop.co} compact />
                      {stop.stopIds.length > 1 && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-medium">
                          {stop.stopIds.length} 個站位
                        </span>
                      )}
                    </div>
                    {settings.showEnglishName && stop.nameEn && (
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {stop.nameEn}
                      </div>
                    )}

                    {/* Collapsed point-to-point route preview */}
                    {!isExpanded && stop.routes.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {stop.routes.slice(0, 5).map((r) => (
                          <div
                            key={`${r.route}-${r.bound}-${r.serviceType}`}
                            className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"
                          >
                            <span className="font-black px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white tabular-nums shrink-0">
                              {r.route}
                            </span>
                            <span className="truncate">
                              {r.origTc ? `${r.origTc} → ${r.destTc}` : `往 ${r.destTc}`}
                            </span>
                          </div>
                        ))}
                        {stop.routes.length > 5 && (
                          <div className="text-[11px] text-amber-600 dark:text-amber-400 font-medium pt-0.5">
                            還有 {stop.routes.length - 5} 條途經路線，點擊查看全部即時到站
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs font-bold px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 tabular-nums">
                      {stop.distanceMeters}m
                    </span>
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                </button>

                {isExpanded && (
                  <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    {isLoadingEta && !grouped ? (
                      <div className="py-2 flex items-center gap-2 text-xs text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                        <span>正在載入此站所有實時班次...</span>
                      </div>
                    ) : stop.routes.length > 0 ? (
                      (() => {
                        // Always keep EVERY route serving this stop visible (never hide 103 during Citybus slots!),
                        // showing routes with live upcoming buses first, followed by others cleanly.
                        const items = stop.routes.map((r) => {
                          const dirKey = `${r.route}|${r.bound}`;
                          const etaBundle = grouped?.get(dirKey);
                          const etas = etaBundle?.etas || [];
                          const hasLiveTimed = etas.some((e) => e.minutes !== null);
                          return {
                            routeItem: r,
                            bayStopId: etaBundle?.stopId || r.stopId,
                            etas,
                            hasLiveTimed,
                          };
                        });

                        items.sort((a, b) => {
                          if (a.hasLiveTimed !== b.hasLiveTimed) {
                            return a.hasLiveTimed ? -1 : 1;
                          }
                          return 0;
                        });

                        return items.map(({ routeItem: r, bayStopId, etas, hasLiveTimed }) => {
                          const matchedRoute = allRoutes.find(
                            (ar) =>
                              ar.route === r.route &&
                              (ar.co === 'KMB' || ar.co === 'LWB') &&
                              ar.bound === r.bound &&
                              ar.serviceType === r.serviceType
                          ) ||
                            allRoutes.find(
                              (ar) =>
                                ar.route === r.route &&
                                (ar.co === 'KMB' || ar.co === 'LWB') &&
                                ar.bound === r.bound
                            );
                          const origTc = r.origTc || matchedRoute?.origTc || '';
                          const destTc = r.destTc || matchedRoute?.destTc || etas[0]?.destTc || '';

                          return (
                            <div
                              key={`${r.route}|${r.bound}|${r.destTc}`}
                              onClick={() => {
                                if (matchedRoute) {
                                  onOpenRouteAtStop(matchedRoute, bayStopId);
                                }
                              }}
                              className={`p-2.5 rounded-xl cursor-pointer transition ${
                                hasLiveTimed
                                  ? 'bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  : 'bg-slate-50/50 dark:bg-slate-800/30 hover:bg-slate-100 dark:hover:bg-slate-800/60 opacity-80'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="font-black text-lg tabular-nums text-slate-900 dark:text-white leading-none">
                                    {r.route}
                                  </span>
                                  <CompanyBadge
                                    co={r.co}
                                    isJoint={r.isJoint ?? matchedRoute?.isJoint}
                                    compact
                                  />
                                </div>
                                {!hasLiveTimed && (
                                  <span className="text-[11px] text-slate-400 shrink-0">
                                    {etas[0]?.remarkTc ||
                                      (r.isJoint
                                        ? '點擊查九巴＋城巴班次'
                                        : '暫無即時班次')}
                                  </span>
                                )}
                              </div>
                              {/* Clear Point-to-Point Origin -> Destination */}
                              <div className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 mb-1">
                                {origTc && (
                                  <>
                                    <span className="truncate">{origTc}</span>
                                    <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                                  </>
                                )}
                                <span className="font-bold text-slate-900 dark:text-white truncate">
                                  {destTc}
                                </span>
                              </div>
                              {hasLiveTimed &&
                                etas
                                  .filter((e) => e.minutes !== null)
                                  .slice(0, 3)
                                  .map((e, i) => (
                                    <EtaRow
                                      key={`${e.co}-${e.etaIso}-${i}`}
                                      entry={e}
                                      showCompany={Boolean(r.isJoint)}
                                      showRemarks={settings.showRemarks}
                                      primary={i === 0}
                                    />
                                  ))}
                            </div>
                          );
                        });
                      })()
                    ) : (
                      <div className="py-2 text-xs text-slate-400">
                        此站現時暫無實時到站資料。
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
