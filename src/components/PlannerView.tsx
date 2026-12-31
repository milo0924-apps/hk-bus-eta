import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Bus,
  ChevronRight,
  Clock,
  ExternalLink,
  Footprints,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Navigation,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import type { UnifiedRoute } from '../types/transit';
import {
  buildGoogleMapsEmbedUrl,
  buildGoogleMapsTransitUrl,
  extractMatchingRoutesFromText,
  planPointToPointRoutes,
  QUICK_HK_PLACES,
  searchHkPlaces,
  type PlaceSuggestion,
  type PointToPointRecommendation,
} from '../services/plannerApi';
import {
  loadLastPlannerState,
  saveLastPlannerState,
} from '../services/storage';
import { CompanyBadge } from './CompanyBadge';

interface PlannerViewProps {
  allRoutes: UnifiedRoute[];
  sharedText: string;
  onClearSharedText: () => void;
  onOpenRoute: (route: UnifiedRoute, stopId?: string) => void;
}

export function PlannerView({
  allRoutes,
  sharedText,
  onClearSharedText,
  onOpenRoute,
}: PlannerViewProps) {
  const savedInitial = useMemo(() => loadLastPlannerState(), []);
  const [originQuery, setOriginQuery] = useState(savedInitial?.originQuery || '');
  const [destQuery, setDestQuery] = useState(savedInitial?.destQuery || '');
  const [originPlace, setOriginPlace] = useState<PlaceSuggestion | null>(
    savedInitial?.originPlace || null
  );
  const [destPlace, setDestPlace] = useState<PlaceSuggestion | null>(
    savedInitial?.destPlace || null
  );

  // Persist last point-to-point inputs & coordinates so user never has to re-enter them
  useEffect(() => {
    saveLastPlannerState({
      originQuery,
      destQuery,
      originPlace,
      destPlace,
    });
  }, [originQuery, destQuery, originPlace, destPlace]);

  const [activeField, setActiveField] = useState<'origin' | 'dest' | null>(null);
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>(QUICK_HK_PLACES);
  const [searchingPlaces, setSearchingPlaces] = useState(false);

  const [locatingGps, setLocatingGps] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [recommendations, setRecommendations] = useState<PointToPointRecommendation[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [showMapPreview, setShowMapPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Google Maps shared/pasted transit extractor
  const [gmapsInput, setGmapsInput] = useState('');
  const [showGmapsImport, setShowGmapsImport] = useState(false);

  // Sync incoming Android Share Intent text from Google Maps
  useEffect(() => {
    if (sharedText.trim()) {
      setGmapsInput(sharedText);
      setShowGmapsImport(true);
    }
  }, [sharedText]);

  const extractedRoutes = useMemo(() => {
    if (!gmapsInput.trim()) return [];
    return extractMatchingRoutesFromText(gmapsInput, allRoutes);
  }, [gmapsInput, allRoutes]);

  // Debounced place search
  useEffect(() => {
    if (!activeField) return;
    const q = activeField === 'origin' ? originQuery : destQuery;
    if (!q.trim() || q === '目前 GPS 位置') {
      setSuggestions(QUICK_HK_PLACES);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearchingPlaces(true);
      try {
        const res = await searchHkPlaces(q);
        if (!cancelled) setSuggestions(res);
      } finally {
        if (!cancelled) setSearchingPlaces(false);
      }
    }, 320);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeField, originQuery, destQuery]);

  const useCurrentGpsAsOrigin = useCallback(async () => {
    setLocatingGps(true);
    setError(null);
    try {
      let lat: number;
      let lng: number;
      if (Capacitor.isNativePlatform()) {
        const perm = await Geolocation.requestPermissions();
        if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
          throw new Error('未授權定位權限');
        }
        const pos = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 12000,
        });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
      } else {
        if (!navigator.geolocation) throw new Error('瀏覽器不支援 GPS');
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 10000,
          });
        });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
      }
      const gpsPlace: PlaceSuggestion = {
        id: 'gps_now',
        name: '目前 GPS 位置',
        subtitle: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        lat,
        lng,
        source: 'gps',
      };
      setOriginPlace(gpsPlace);
      setOriginQuery('目前 GPS 位置');
      setActiveField(null);
    } catch (err) {
      setError(`GPS 定位失敗（${(err as Error).message}），請直接輸入起點或揀選熱門地點。`);
    } finally {
      setLocatingGps(false);
    }
  }, []);

  const handleSelectPlace = (place: PlaceSuggestion) => {
    if (activeField === 'origin') {
      setOriginPlace(place);
      setOriginQuery(place.name);
    } else if (activeField === 'dest') {
      setDestPlace(place);
      setDestQuery(place.name);
    }
    setActiveField(null);
  };

  const handleSwap = () => {
    const tmpP = originPlace;
    const tmpQ = originQuery;
    setOriginPlace(destPlace);
    setOriginQuery(destQuery);
    setDestPlace(tmpP);
    setDestQuery(tmpQ);
  };

  const runRouteSearch = useCallback(async () => {
    if (!originPlace || !destPlace) {
      setError('請先揀選起點同終點（可撳 GPS 定位或輸入香港地點）');
      return;
    }
    setPlanning(true);
    setError(null);
    setHasSearched(true);
    setActiveField(null);
    try {
      const recs = await planPointToPointRoutes(
        { lat: originPlace.lat, lng: originPlace.lng },
        { lat: destPlace.lat, lng: destPlace.lng },
        allRoutes,
        650
      );
      setRecommendations(recs);
    } catch (err) {
      setError(`路線搜尋失敗：${(err as Error).message}`);
    } finally {
      setPlanning(false);
    }
  }, [originPlace, destPlace, allRoutes]);

  // Auto-run search once both origin & dest are selected
  useEffect(() => {
    if (originPlace && destPlace) {
      runRouteSearch();
    }
  }, [originPlace, destPlace, runRouteSearch]);

  const gmapsTransitUrl =
    originPlace && destPlace
      ? buildGoogleMapsTransitUrl(originPlace, destPlace)
      : null;

  return (
    <div className="flex flex-col h-full">
      {/* Point-to-Point Input Header */}
      <div className="shrink-0 p-3.5 bg-white/90 dark:bg-slate-900/85 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="flex-1 space-y-2">
            {/* Origin input */}
            <div className="relative flex items-center">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 absolute left-3" />
              <input
                type="text"
                value={originQuery}
                onFocus={() => setActiveField('origin')}
                onChange={(e) => {
                  setOriginQuery(e.target.value);
                  setOriginPlace(null);
                  setActiveField('origin');
                }}
                placeholder="輸入起點（例如：旺角、銅鑼灣）"
                className="w-full pl-8 pr-16 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 border border-transparent focus:border-amber-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
              />
              <button
                onClick={useCurrentGpsAsOrigin}
                disabled={locatingGps}
                className="absolute right-1.5 px-2 py-1 rounded-lg text-[11px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 inline-flex items-center gap-1"
                title="使用目前 GPS 位置作起點"
              >
                {locatingGps ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <LocateFixed className="w-3 h-3" />
                )}
                GPS
              </button>
            </div>

            {/* Destination input */}
            <div className="relative flex items-center">
              <MapPin className="w-3.5 h-3.5 text-red-500 absolute left-2.5" />
              <input
                type="text"
                value={destQuery}
                onFocus={() => setActiveField('dest')}
                onChange={(e) => {
                  setDestQuery(e.target.value);
                  setDestPlace(null);
                  setActiveField('dest');
                }}
                placeholder="輸入目的地（例如：中環、機場、新城市廣場）"
                className="w-full pl-8 pr-8 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 border border-transparent focus:border-amber-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
              />
              {destQuery && (
                <button
                  onClick={() => {
                    setDestQuery('');
                    setDestPlace(null);
                  }}
                  className="absolute right-2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Swap origin & destination */}
          <button
            onClick={handleSwap}
            className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-amber-500 active:scale-95 transition shrink-0"
            title="對調起點與終點"
          >
            <ArrowUpDown className="w-4 h-4" />
          </button>
        </div>

        {/* Action Row: Google Maps Transit & Share Extractor Toggle */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {gmapsTransitUrl && (
            <a
              href={gmapsTransitUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold whitespace-nowrap hover:bg-blue-500 active:scale-[0.99] transition"
            >
              <Navigation className="w-3.5 h-3.5 shrink-0" />
              Google Maps 導航
              <ExternalLink className="w-3 h-3 opacity-80 shrink-0" />
            </a>
          )}
          {originPlace && destPlace && (
            <button
              onClick={() => setShowMapPreview((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1 transition ${
                showMapPreview
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5 shrink-0" />
              地圖
            </button>
          )}
          <button
            onClick={() => setShowGmapsImport((v) => !v)}
            className={`px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1 transition ${
              showGmapsImport
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Share2 className="w-3.5 h-3.5 shrink-0" />
            貼上查車
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {error && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
            {error}
          </div>
        )}

        {/* Place Autocomplete Dropdown */}
        {activeField && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-amber-500/40 overflow-hidden shadow-lg">
            <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-800/70 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <span>
                {activeField === 'origin' ? '揀選起點位置' : '揀選目的地位置'}
              </span>
              {searchingPlaces && <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />}
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
              {suggestions.length === 0 ? (
                <div className="p-4 text-xs text-center text-slate-400">
                  找不到此香港地點，請嘗試輸入商場、港鐵站或街道名稱。
                </div>
              ) : (
                suggestions.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => handleSelectPlace(p)}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-amber-500/10 flex items-center gap-2.5 transition"
                  >
                    <MapPin className="w-4 h-4 text-amber-500 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {p.name}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {p.subtitle}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {/* Google Maps Share / Paste Transit Bar */}
        {showGmapsImport && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-emerald-500/40 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Google Maps 推薦交通工具一鍵查到站
              </div>
              {gmapsInput && (
                <button
                  onClick={() => {
                    setGmapsInput('');
                    onClearSharedText();
                  }}
                  className="text-[11px] text-slate-400 hover:text-slate-600"
                >
                  清除
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              喺 Google Maps 睇到推薦路線後，按「分享 → 巴士到站」或直接貼上／輸入推薦巴士或小巴號碼（例如 <code className="px-1 rounded bg-slate-100 dark:bg-slate-800">104 968 E23 1A</code>），即刻自動變身一鍵到站工具欄！
            </p>
            <textarea
              rows={2}
              value={gmapsInput}
              onChange={(e) => setGmapsInput(e.target.value)}
              placeholder="貼上 Google Maps 分享文字，或直接輸入推薦號碼如：104, 968, A21, 40M..."
              className="w-full p-2.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-emerald-500"
            />
            {extractedRoutes.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  已自動辨識 {extractedRoutes.length} 條香港巴士／小巴路線，點擊一鍵查到站：
                </div>
                <div className="space-y-1.5">
                  {extractedRoutes.map(({ token, matches }) =>
                    matches.slice(0, 2).map((rt) => (
                      <button
                        key={`${token}-${rt.id}`}
                        onClick={() => onOpenRoute(rt)}
                        className="w-full text-left px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/80 hover:bg-amber-500/15 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-2 transition"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-base font-black tabular-nums text-slate-900 dark:text-white w-12 shrink-0">
                            {rt.route}
                          </span>
                          <CompanyBadge
                            co={rt.co}
                            isJoint={rt.isJoint}
                            gmbRegion={rt.gmbRegion}
                            compact
                          />
                          <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                            往 {rt.destTc}
                          </span>
                        </div>
                        <ChevronRight className="w-4 h-4 text-amber-500 shrink-0" />
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Optional Embedded Google Maps Overview */}
        {showMapPreview && originPlace && destPlace && (
          <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900">
            <iframe
              title="Google Maps 點到點預覽"
              src={buildGoogleMapsEmbedUrl(originPlace, destPlace)}
              className="w-full h-56 border-0"
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
          </div>
        )}

        {/* Point-to-Point Direct Bus Recommendations */}
        {planning ? (
          <div className="py-12 flex flex-col items-center gap-2.5 text-slate-400">
            <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
            <span className="text-sm">正在分析直達巴士路線及查詢實時班次...</span>
          </div>
        ) : hasSearched && recommendations.length > 0 ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <Bus className="w-3.5 h-3.5 text-amber-500" />
                推薦直達巴士工具欄（共 {recommendations.length} 條，一鍵查到站）
              </span>
            </div>

            {recommendations.map((rec) => {
              const firstEta = rec.etas?.[0];
              return (
                <button
                  key={rec.id}
                  onClick={() => onOpenRoute(rec.route, rec.boardStopId)}
                  className="w-full text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 hover:border-amber-500/60 p-3.5 shadow-sm transition active:scale-[0.99] space-y-2"
                >
                  {/* Top Row: Route + Badges + Live ETA */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center flex-wrap gap-1.5">
                        <span className="text-2xl font-black tabular-nums text-slate-900 dark:text-white leading-none">
                          {rec.route.route}
                        </span>
                        <CompanyBadge
                          co={rec.route.co}
                          isJoint={rec.route.isJoint}
                          compact
                        />
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                          {rec.stopCount} 個站 · 約 {rec.estMinutes} 分鐘
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                        往 {rec.route.destTc}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      {firstEta && firstEta.minutes !== null ? (
                        <div className="tabular-nums">
                          <span
                            className={`text-lg font-black ${
                              firstEta.minutes <= 1
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {firstEta.minutes <= 1
                              ? '即將抵達'
                              : `${firstEta.minutes} 分鐘`}
                          </span>
                          <div className="text-[10px] text-slate-400">
                            {rec.etas!.length > 1
                              ? `下班 ${rec.etas![1].minutes} 分`
                              : '上車站實時'}
                          </div>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400">
                          <Clock className="w-3.5 h-3.5" />
                          查到站
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Boarding -> Alighting details */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 grid grid-cols-2 gap-2 text-[11px]">
                    <div className="min-w-0">
                      <div className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                        <Footprints className="w-3 h-3 shrink-0" />
                        上車（步 {rec.boardWalkMeters}m）
                      </div>
                      <div className="text-slate-700 dark:text-slate-200 font-medium truncate mt-0.5">
                        {rec.boardStopNameTc}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-red-500 font-semibold flex items-center gap-1">
                        <Footprints className="w-3 h-3 shrink-0" />
                        落車（步 {rec.alightWalkMeters}m）
                      </div>
                      <div className="text-slate-700 dark:text-slate-200 font-medium truncate mt-0.5">
                        {rec.alightStopNameTc}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : hasSearched ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 text-center space-y-3">
            <div className="text-sm font-bold text-slate-800 dark:text-slate-200">
              此兩點之間未有九巴／聯營直達車（可能需要轉車或搭港鐵／城巴／小巴）
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              立即撳下方按鈕用 Google Maps 睇包含轉車、城巴、小巴及港鐵嘅完整推薦，然後按「分享 → 巴士到站」或貼上號碼即可一鍵查到站！
            </p>
            {gmapsTransitUrl && (
              <a
                href={gmapsTransitUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-500 transition"
              >
                <Navigation className="w-4 h-4" />
                喺 Google Maps 開啟公共交通導航
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        ) : (
          !activeField && (
            <div className="py-10 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center">
                <Navigation className="w-7 h-7 text-blue-500" />
              </div>
              <div className="space-y-1">
                <div className="text-base font-bold text-slate-900 dark:text-white">
                  點到點搜尋 ＋ Google Maps 連動
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                  揀好起點同終點，即刻列出推薦巴士工具欄及上車站實時到站時間；亦可一鍵開啟 Google Maps 交通導航，再分享返入 App 查即時班次！
                </p>
              </div>
              <div className="pt-1">
                <div className="text-[11px] text-slate-400 mb-2">一鍵試用熱門行程：</div>
                <div className="flex flex-wrap justify-center gap-2">
                  {[
                    { from: QUICK_HK_PLACES[0], to: QUICK_HK_PLACES[2], label: '旺角 → 中環' },
                    { from: QUICK_HK_PLACES[0], to: QUICK_HK_PLACES[1], label: '旺角 → 銅鑼灣' },
                    { from: QUICK_HK_PLACES[4], to: QUICK_HK_PLACES[3], label: '沙田 → 尖沙咀' },
                    { from: QUICK_HK_PLACES[0], to: QUICK_HK_PLACES[7], label: '旺角 → 機場' },
                  ].map((demo) => (
                    <button
                      key={demo.label}
                      onClick={() => {
                        setOriginPlace(demo.from);
                        setOriginQuery(demo.from.name);
                        setDestPlace(demo.to);
                        setDestQuery(demo.to.name);
                      }}
                      className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-500 transition"
                    >
                      {demo.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
