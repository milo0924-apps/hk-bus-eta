import { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import type {
  AppSettings,
  EtaEntry,
  NearbyStopItem,
  UnifiedRoute,
} from '../types/transit';
import {
  fetchKmbStopAllEtas,
  findNearbyStops,
  HK_PRESET_LOCATIONS,
} from '../services/transitApi';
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
  const [stopEtas, setStopEtas] = useState<Map<string, Map<string, EtaEntry[]>>>(
    new Map()
  );
  const [loadingEtaStopId, setLoadingEtaStopId] = useState<string | null>(null);

  const loadStopsForCoords = useCallback(
    async (lat: number, lng: number, r: number) => {
      setLoadingStops(true);
      setError(null);
      try {
        const list = await findNearbyStops(lat, lng, r, allRoutes);
        setStops(list);
      } catch (err) {
        setError(`搜尋附近車站失敗：${(err as Error).message}`);
      } finally {
        setLoadingStops(false);
      }
    },
    [allRoutes]
  );

  const requestGps = useCallback(async () => {
    setLocating(true);
    setError(null);
    try {
      if (Capacitor.isNativePlatform()) {
        const perm = await Geolocation.requestPermissions();
        if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
          throw new Error('未授權 GPS 定位權限');
        }
        const pos = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 12000,
        });
        setCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: '目前 GPS 位置',
        });
      } else {
        if (!navigator.geolocation) {
          throw new Error('此瀏覽器不支援 GPS 定位');
        }
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 30000,
          });
        });
        setCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: '目前 GPS 位置',
        });
      }
    } catch (err) {
      setError(
        `無法取得 GPS 定位（${(err as Error).message || '權限被拒或逾時'}），可點選下方香港地區快速定位。`
      );
    } finally {
      setLocating(false);
    }
  }, []);

  useEffect(() => {
    if (coords) {
      loadStopsForCoords(coords.lat, coords.lng, radius);
    }
  }, [coords, radius, loadStopsForCoords]);

  const loadStopEta = useCallback(async (stop: NearbyStopItem) => {
    if (stop.co !== 'KMB' && stop.co !== 'LWB') return;
    setLoadingEtaStopId(stop.stopId);
    try {
      const grouped = await fetchKmbStopAllEtas(stop.stopId);
      setStopEtas((prev) => {
        const next = new Map(prev);
        next.set(stop.stopId, grouped);
        return next;
      });
    } finally {
      setLoadingEtaStopId(null);
    }
  }, []);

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
            onClick={requestGps}
            disabled={locating}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-amber-500 text-slate-950 font-bold text-sm hover:bg-amber-400 active:scale-[0.99] transition disabled:opacity-60"
          >
            {locating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LocateFixed className="w-4 h-4" />
            )}
            <span>{locating ? '正在定位...' : '使用 GPS 搵附近車站'}</span>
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
            快選：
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
              定位點：{coords.label}（{coords.lat.toFixed(4)}, {coords.lng.toFixed(4)}）
              · 找到 {stops.length} 個車站
            </span>
          </div>
        )}
      </div>

      {/* Nearby Stops List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {error && (
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs">
            {error}
          </div>
        )}

        {!coords && !loadingStops ? (
          <div className="py-16 text-center space-y-3">
            <MapPin className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto" />
            <div className="text-sm font-semibold text-slate-600 dark:text-slate-300">
              撳上方「使用 GPS 搵附近車站」或揀個地區試睇
            </div>
            <p className="text-xs text-slate-400 max-w-xs mx-auto">
              自動計算你附近步行距離內嘅所有巴士站，點擊車站即時顯示所有途經路線到站時間。
            </p>
          </div>
        ) : loadingStops ? (
          <div className="py-16 flex flex-col items-center gap-2 text-slate-400">
            <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
            <span className="text-sm">正在搜尋附近車站...</span>
          </div>
        ) : stops.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-400">
            方圓 {radius} 米內未找到車站，請嘗試擴大搜尋範圍或選擇香港地區。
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
                    ? 'bg-white dark:bg-slate-900 border-amber-500/50'
                    : 'bg-white/90 dark:bg-slate-900/75 border-slate-200/80 dark:border-slate-800'
                }`}
              >
                <button
                  onClick={() => handleToggleStop(stop)}
                  className="w-full text-left px-3.5 py-3 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900 dark:text-white truncate">
                        {stop.nameTc}
                      </span>
                      <CompanyBadge co={stop.co} compact />
                    </div>
                    {settings.showEnglishName && stop.nameEn && (
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {stop.nameEn}
                      </div>
                    )}
                    {stop.routes.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {stop.routes.slice(0, 10).map((r) => (
                          <span
                            key={`${r.route}-${r.bound}-${r.serviceType}`}
                            className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 tabular-nums"
                          >
                            {r.route}
                          </span>
                        ))}
                        {stop.routes.length > 10 && (
                          <span className="text-[11px] text-slate-400 px-1">
                            +{stop.routes.length - 10}
                          </span>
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
                  <div className="px-3.5 pb-3 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    {isLoadingEta ? (
                      <div className="py-2 flex items-center gap-2 text-xs text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                        <span>正在載入此站所有實時班次...</span>
                      </div>
                    ) : grouped && grouped.size > 0 ? (
                      Array.from(grouped.entries()).map(([key, etas]) => {
                        const [routeNum, bound, serviceType] = key.split('|');
                        const dest = etas[0]?.destTc || '';
                        const matchedRoute = allRoutes.find(
                          (r) =>
                            r.route === routeNum &&
                            (r.co === 'KMB' || r.co === 'LWB') &&
                            r.bound === bound &&
                            r.serviceType === serviceType
                        );
                        return (
                          <div
                            key={key}
                            onClick={() => {
                              if (matchedRoute) {
                                onOpenRouteAtStop(matchedRoute, stop.stopId);
                              }
                            }}
                            className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition"
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-black text-base tabular-nums text-slate-900 dark:text-white">
                                  {routeNum}
                                </span>
                                <CompanyBadge
                                  co={etas[0].co}
                                  isJoint={matchedRoute?.isJoint}
                                  compact
                                />
                                <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  往 {dest}
                                </span>
                              </div>
                            </div>
                            {etas.slice(0, 2).map((e, i) => (
                              <EtaRow
                                key={i}
                                entry={e}
                                showRemarks={settings.showRemarks}
                                primary={i === 0}
                              />
                            ))}
                          </div>
                        );
                      })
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
