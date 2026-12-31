import type { BoundDir, BusCompany, EtaEntry, UnifiedRoute } from '../types/transit';
import {
  ensureKmbRouteStopsLoaded,
  ensureKmbStopsLoaded,
  fetchKmbSingleStopEta,
  haversineMeters,
} from './transitApi';

export interface PlaceSuggestion {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lng: number;
  source: 'gps' | 'osm' | 'stop' | 'preset';
}

export interface PointToPointRecommendation {
  id: string;
  route: UnifiedRoute;
  boardStopId: string;
  boardStopNameTc: string;
  boardStopSeq: number;
  boardWalkMeters: number;
  alightStopId: string;
  alightStopNameTc: string;
  alightStopSeq: number;
  alightWalkMeters: number;
  stopCount: number;
  estMinutes: number;
  etas?: EtaEntry[];
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    name?: string;
    street?: string;
    locality?: string;
    district?: string;
    city?: string;
    countrycode?: string;
  };
}

export const QUICK_HK_PLACES: PlaceSuggestion[] = [
  { id: 'mk', name: '旺角朗豪坊', subtitle: '九龍・旺角', lat: 22.3182, lng: 114.1686, source: 'preset' },
  { id: 'cwb', name: '銅鑼灣崇光百貨', subtitle: '港島・銅鑼灣', lat: 22.2803, lng: 114.1849, source: 'preset' },
  { id: 'cen', name: '中環交易廣場', subtitle: '港島・中環', lat: 22.2836, lng: 114.1581, source: 'preset' },
  { id: 'tst', name: '尖沙咀天星碼頭', subtitle: '九龍・尖沙咀', lat: 22.2938, lng: 114.1688, source: 'preset' },
  { id: 'st', name: '沙田新城市廣場', subtitle: '新界・沙田', lat: 22.3818, lng: 114.1889, source: 'preset' },
  { id: 'tm', name: '屯門市廣場', subtitle: '新界・屯門', lat: 22.3929, lng: 113.9766, source: 'preset' },
  { id: 'kt', name: '觀塘 APM', subtitle: '九龍・觀塘', lat: 22.3122, lng: 114.2251, source: 'preset' },
  { id: 'hkg', name: '香港國際機場', subtitle: '大嶼山・赤鱲角', lat: 22.3080, lng: 113.9185, source: 'preset' },
];

/**
 * Search Hong Kong places using Photon OSM geocoder (bounded to Hong Kong)
 * combined with KMB's 6,600+ official bus stop names for instant local hits.
 */
export async function searchHkPlaces(query: string): Promise<PlaceSuggestion[]> {
  const q = query.trim();
  if (!q) return QUICK_HK_PLACES;

  const results: PlaceSuggestion[] = [];
  const seen = new Set<string>();

  // 1. Photon OSM search bounded to Hong Kong (113.82,22.14 -> 114.44,22.57)
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(
      q
    )}&bbox=113.82,22.14,114.44,22.57&lat=22.3193&lon=114.1694&limit=8`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as { features?: PhotonFeature[] };
      for (const f of json.features || []) {
        const coords = f.geometry?.coordinates;
        const props = f.properties;
        if (!coords || !props?.name) continue;
        const [lng, lat] = coords;
        // Double-check within HK bounds
        if (lat < 22.14 || lat > 22.57 || lng < 113.82 || lng > 114.44) continue;
        const subParts = [props.street, props.locality, props.district].filter(Boolean);
        const key = `${props.name}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          id: `osm_${props.osm_id || key}`,
          name: props.name,
          subtitle: subParts.join(' · ') || '香港',
          lat,
          lng,
          source: 'osm',
        });
      }
    }
  } catch {
    // Fallback gracefully to local stop search below
  }

  // 2. Also match KMB bus stop names (great for HK estates, roads, landmarks)
  try {
    const stopsMap = await ensureKmbStopsLoaded();
    const qUpper = q.toUpperCase();
    let stopHits = 0;
    for (const s of stopsMap.values()) {
      if (stopHits >= 6) break;
      if (
        s.name_tc.includes(q) ||
        s.name_en.toUpperCase().includes(qUpper)
      ) {
        const lat = parseFloat(s.lat);
        const lng = parseFloat(s.long);
        if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
        const key = `stop_${s.name_tc}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          id: `stop_${s.stop}`,
          name: s.name_tc,
          subtitle: `巴士站 · ${s.name_en}`,
          lat,
          lng,
          source: 'stop',
        });
        stopHits++;
      }
    }
  } catch {
    // Ignore if stops not loaded yet
  }

  return results.slice(0, 10);
}

/**
 * Find direct Hong Kong bus routes between an origin and destination
 * using official stop coordinates & route-stop topology.
 */
export async function planPointToPointRoutes(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number },
  allRoutes: UnifiedRoute[],
  maxWalkMeters = 600
): Promise<PointToPointRecommendation[]> {
  const [stopsMap, routeStops] = await Promise.all([
    ensureKmbStopsLoaded(),
    ensureKmbRouteStopsLoaded(),
  ]);

  // 1. Find stops near Origin and near Destination
  const originStops = new Map<string, number>();
  const destStops = new Map<string, number>();

  for (const s of stopsMap.values()) {
    const sLat = parseFloat(s.lat);
    const sLng = parseFloat(s.long);
    if (Number.isNaN(sLat) || Number.isNaN(sLng)) continue;

    if (Math.abs(sLat - origin.lat) <= 0.012 && Math.abs(sLng - origin.lng) <= 0.012) {
      const d = haversineMeters(origin.lat, origin.lng, sLat, sLng);
      if (d <= maxWalkMeters) originStops.set(s.stop, d);
    }
    if (Math.abs(sLat - dest.lat) <= 0.012 && Math.abs(sLng - dest.lng) <= 0.012) {
      const d = haversineMeters(dest.lat, dest.lng, sLat, sLng);
      if (d <= maxWalkMeters) destStops.set(s.stop, d);
    }
  }

  if (originStops.size === 0 || destStops.size === 0) return [];

  // 2. Group matching boarding & alighting candidates by route+bound+serviceType
  const boardByRoute = new Map<
    string,
    { stopId: string; seq: number; walk: number }
  >();
  const alightByRoute = new Map<
    string,
    { stopId: string; seq: number; walk: number }
  >();

  for (const rs of routeStops) {
    const key = `KMB|${rs.route}|${rs.bound}|${rs.service_type}`;
    const seq = parseInt(rs.seq, 10);

    const oWalk = originStops.get(rs.stop);
    if (oWalk !== undefined) {
      const prev = boardByRoute.get(key);
      if (!prev || oWalk < prev.walk) {
        boardByRoute.set(key, { stopId: rs.stop, seq, walk: oWalk });
      }
    }

    const dWalk = destStops.get(rs.stop);
    if (dWalk !== undefined) {
      const prev = alightByRoute.get(key);
      if (!prev || dWalk < prev.walk) {
        alightByRoute.set(key, { stopId: rs.stop, seq, walk: dWalk });
      }
    }
  }

  const routeMap = new Map<string, UnifiedRoute>();
  for (const r of allRoutes) routeMap.set(r.id, r);

  // 3. Build direct route recommendations where board.seq < alight.seq
  const bestPerRouteNum = new Map<string, PointToPointRecommendation>();

  for (const [key, board] of boardByRoute.entries()) {
    const alight = alightByRoute.get(key);
    if (!alight || board.seq >= alight.seq) continue;

    const routeObj = routeMap.get(key);
    if (!routeObj) continue;

    const bStop = stopsMap.get(board.stopId);
    const aStop = stopsMap.get(alight.stopId);
    if (!bStop || !aStop) continue;

    const stopCount = alight.seq - board.seq;
    const walkTotal = board.walk + alight.walk;
    const estMinutes = Math.max(
      5,
      Math.round(stopCount * 2.1 + walkTotal / 75)
    );

    const rec: PointToPointRecommendation = {
      id: `${key}|${board.stopId}|${alight.stopId}`,
      route: routeObj,
      boardStopId: board.stopId,
      boardStopNameTc: bStop.name_tc,
      boardStopSeq: board.seq,
      boardWalkMeters: Math.round(board.walk),
      alightStopId: alight.stopId,
      alightStopNameTc: aStop.name_tc,
      alightStopSeq: alight.seq,
      alightWalkMeters: Math.round(alight.walk),
      stopCount,
      estMinutes,
    };

    // Deduplicate same route number (prefer regular serviceType '1' or shorter total walk+stops)
    const existing = bestPerRouteNum.get(routeObj.route);
    if (
      !existing ||
      (routeObj.serviceType === '1' && existing.route.serviceType !== '1') ||
      (routeObj.serviceType === existing.route.serviceType &&
        rec.estMinutes < existing.estMinutes)
    ) {
      bestPerRouteNum.set(routeObj.route, rec);
    }
  }

  const recs = Array.from(bestPerRouteNum.values())
    .sort((a, b) => {
      const scoreA = a.boardWalkMeters + a.alightWalkMeters + a.stopCount * 45;
      const scoreB = b.boardWalkMeters + b.alightWalkMeters + b.stopCount * 45;
      return scoreA - scoreB;
    })
    .slice(0, 15);

  // 4. Prefetch live ETAs for the top 8 recommended boarding stops in parallel
  await Promise.all(
    recs.slice(0, 8).map(async (rec) => {
      try {
        const etas = await fetchKmbSingleStopEta(
          rec.boardStopId,
          rec.route.route,
          rec.route.serviceType,
          rec.route.bound as BoundDir,
          rec.route.co === 'LWB' ? 'LWB' : 'KMB'
        );
        rec.etas = etas.filter((e) => e.minutes !== null).slice(0, 3);
      } catch {
        rec.etas = [];
      }
    })
  );

  return recs;
}

/**
 * Build official Google Maps Transit Directions URL (works on Android Google Maps app & web)
 */
export function buildGoogleMapsTransitUrl(
  origin: { lat: number; lng: number; name?: string },
  dest: { lat: number; lng: number; name?: string }
): string {
  const params = new URLSearchParams({
    api: '1',
    origin: `${origin.lat},${origin.lng}`,
    destination: `${dest.lat},${dest.lng}`,
    travelmode: 'transit',
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * Build embeddable Google Maps route overview URL (no API key needed)
 */
export function buildGoogleMapsEmbedUrl(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number }
): string {
  return `https://maps.google.com/maps?saddr=${origin.lat},${origin.lng}&daddr=${dest.lat},${dest.lng}&dirflg=r&hl=zh-TW&output=embed`;
}

/**
 * Extract Hong Kong bus & minibus route numbers from text or URLs shared from Google Maps
 * (or typed by the user, e.g. "乘搭 104 / 968 / E23 / 1A / 40M 前往中環")
 * and match them against our live catalog of KMB, LWB, CTB, and GMB routes.
 */
export function extractMatchingRoutesFromText(
  text: string,
  allRoutes: UnifiedRoute[]
): { token: string; matches: UnifiedRoute[] }[] {
  const cleaned = text.toUpperCase();
  // Match HK route tokens like 1A, 104, 968X, E23A, A21, N121, NA33, 40M, 28S, 1
  const rawMatches = cleaned.match(/\b[A-Z]{0,2}\d{1,3}[A-Z]{0,2}\b/g) || [];
  const uniqueTokens = Array.from(new Set(rawMatches));

  // Build quick lookup by route code
  const byCode = new Map<string, UnifiedRoute[]>();
  for (const r of allRoutes) {
    const code = r.route.toUpperCase();
    const list = byCode.get(code) || [];
    list.push(r);
    byCode.set(code, list);
  }

  const found: { token: string; matches: UnifiedRoute[] }[] = [];
  for (const token of uniqueTokens) {
    const hits = byCode.get(token);
    if (!hits || hits.length === 0) continue;
    // Prefer regular serviceType '1' and deduplicate cleanly
    const prioritized = [...hits].sort((a, b) => {
      const coRank = (c: BusCompany) =>
        c === 'KMB' || c === 'LWB' ? 0 : c === 'CTB' ? 1 : 2;
      if (coRank(a.co) !== coRank(b.co)) return coRank(a.co) - coRank(b.co);
      if (a.serviceType !== b.serviceType)
        return a.serviceType === '1' ? -1 : 1;
      return a.bound === 'O' ? -1 : 1;
    });
    found.push({ token, matches: prioritized.slice(0, 4) });
  }

  return found;
}
