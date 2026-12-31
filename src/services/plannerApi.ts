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
  };
}

interface NominatimItem {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
  name?: string;
  address?: {
    road?: string;
    suburb?: string;
    quarter?: string;
    city_district?: string;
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
  { id: 'tw', name: '荃灣如心廣場', subtitle: '新界・荃灣', lat: 22.3688, lng: 114.1133, source: 'preset' },
  { id: 'yl', name: '元朗形點 YOHO MALL', subtitle: '新界・元朗', lat: 22.4455, lng: 114.0355, source: 'preset' },
  { id: 'tko', name: '將軍澳 PopCorn', subtitle: '新界・將軍澳', lat: 22.3075, lng: 114.2596, source: 'preset' },
  { id: 'adm', name: '金鐘太古廣場', subtitle: '港島・金鐘', lat: 22.2775, lng: 114.1653, source: 'preset' },
  { id: 'wc', name: '灣仔會展', subtitle: '港島・灣仔', lat: 22.2833, lng: 114.1731, source: 'preset' },
  { id: 'ssp', name: '深水埗黃金電腦商場', subtitle: '九龍・深水埗', lat: 22.3318, lng: 114.1621, source: 'preset' },
  { id: 'klt', name: '九龍塘又一城', subtitle: '九龍・九龍塘', lat: 22.3372, lng: 114.1743, source: 'preset' },
  { id: 'tp', name: '大埔超級城', subtitle: '新界・大埔', lat: 22.4519, lng: 114.1704, source: 'preset' },
];

const CJK_REGEX = /[\u4e00-\u9fff]/;

/**
 * Extract Traditional Chinese display title first when bilingual string is returned
 * (e.g. "朗豪坊辦公大樓 Langham Place Office Tower" -> title: "朗豪坊辦公大樓", extra: "Langham Place Office Tower")
 */
function splitChineseFirst(raw: string): { primary: string; secondary: string } {
  const trimmed = raw.trim();
  if (!CJK_REGEX.test(trimmed)) {
    return { primary: trimmed, secondary: '' };
  }
  // Match leading Chinese phrase (allowing spaces/numbers/brackets inside Chinese name)
  const m = trimmed.match(/^([\u4e00-\u9fff0-9（）()\-\s]+?)\s+([A-Za-z].+)$/);
  if (m && m[1].trim().length >= 2) {
    return { primary: m[1].trim(), secondary: m[2].trim() };
  }
  // Match trailing Chinese phrase after English
  const m2 = trimmed.match(/^([A-Za-z0-9\s,'\-]+?)\s+([\u4e00-\u9fff].+)$/);
  if (m2 && m2[2].trim().length >= 2) {
    return { primary: m2[2].trim(), secondary: m2[1].trim() };
  }
  return { primary: trimmed, secondary: '' };
}

function cleanZhSegment(s?: string): string {
  if (!s) return '';
  return splitChineseFirst(s).primary;
}

/**
 * Search Hong Kong places with Traditional Chinese prioritized first!
 * Combines curated HK landmarks + KMB 6,600+ Chinese stops + Nominatim (zh-HK) + Photon OSM.
 */
export async function searchHkPlaces(query: string): Promise<PlaceSuggestion[]> {
  const q = query.trim();
  if (!q) return QUICK_HK_PLACES.slice(0, 8);

  const qLower = q.toLowerCase();
  const results: PlaceSuggestion[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: PlaceSuggestion) => {
    const key = `${item.name}|${item.lat.toFixed(3)}|${item.lng.toFixed(3)}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push(item);
  };

  // 1. Instant local match on popular HK landmarks (Traditional Chinese)
  for (const p of QUICK_HK_PLACES) {
    if (
      p.name.toLowerCase().includes(qLower) ||
      p.subtitle.toLowerCase().includes(qLower)
    ) {
      pushUnique(p);
    }
  }

  // 2. Parallel: Nominatim (zh-HK) + Photon OSM + Local KMB Chinese stops
  const [nominatimHits, photonHits, kmbStopHits] = await Promise.all([
    // Nominatim with explicit Traditional Chinese preference
    (async (): Promise<PlaceSuggestion[]> => {
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&countrycodes=hk&accept-language=zh-HK,zh-TW,zh&limit=6&q=${encodeURIComponent(
          q
        )}`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 6000);
        const res = await fetch(url, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!res.ok) return [];
        const items = (await res.json()) as NominatimItem[];
        const out: PlaceSuggestion[] = [];
        for (const it of items) {
          const lat = parseFloat(it.lat);
          const lng = parseFloat(it.lon);
          if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
          if (lat < 22.14 || lat > 22.57 || lng < 113.82 || lng > 114.44) continue;
          const rawName = it.name || it.display_name.split(',')[0] || q;
          const { primary } = splitChineseFirst(rawName);
          const addr = it.address;
          const sub = [addr?.road, addr?.suburb || addr?.quarter, addr?.city_district]
            .map(cleanZhSegment)
            .filter(Boolean)
            .join(' · ');
          out.push({
            id: `nom_${it.place_id}`,
            name: primary,
            subtitle: sub || '香港',
            lat,
            lng,
            source: 'osm',
          });
        }
        return out;
      } catch {
        return [];
      }
    })(),

    // Photon OSM bounded to Hong Kong
    (async (): Promise<PlaceSuggestion[]> => {
      try {
        const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(
          q
        )}&bbox=113.82,22.14,114.44,22.57&lat=22.3193&lon=114.1694&limit=8`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 6000);
        const res = await fetch(url, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!res.ok) return [];
        const json = (await res.json()) as { features?: PhotonFeature[] };
        const out: PlaceSuggestion[] = [];
        for (const f of json.features || []) {
          const coords = f.geometry?.coordinates;
          const props = f.properties;
          if (!coords || !props?.name) continue;
          const [lng, lat] = coords;
          if (lat < 22.14 || lat > 22.57 || lng < 113.82 || lng > 114.44) continue;
          const { primary, secondary } = splitChineseFirst(props.name);
          const subParts = [
            cleanZhSegment(props.street),
            cleanZhSegment(props.locality),
            cleanZhSegment(props.district),
          ].filter(Boolean);
          out.push({
            id: `osm_${props.osm_id || primary}`,
            name: primary,
            subtitle: subParts.join(' · ') || secondary || '香港',
            lat,
            lng,
            source: 'osm',
          });
        }
        return out;
      } catch {
        return [];
      }
    })(),

    // Local KMB 6,600+ official Traditional Chinese stops
    (async (): Promise<PlaceSuggestion[]> => {
      try {
        const stopsMap = await ensureKmbStopsLoaded();
        const qUpper = q.toUpperCase();
        const out: PlaceSuggestion[] = [];
        const seenNames = new Set<string>();
        for (const s of stopsMap.values()) {
          if (out.length >= 6) break;
          if (s.name_tc.includes(q) || s.name_en.toUpperCase().includes(qUpper)) {
            const cleanTc = s.name_tc.replace(/\s*\([A-Z0-9]+\)\s*$/i, '').trim();
            if (seenNames.has(cleanTc)) continue;
            seenNames.add(cleanTc);
            const lat = parseFloat(s.lat);
            const lng = parseFloat(s.long);
            if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
            out.push({
              id: `stop_${s.stop}`,
              name: cleanTc,
              subtitle: '香港巴士站',
              lat,
              lng,
              source: 'stop',
            });
          }
        }
        return out;
      } catch {
        return [];
      }
    })(),
  ]);

  for (const item of [...nominatimHits, ...photonHits, ...kmbStopHits]) {
    pushUnique(item);
  }

  // Strictly prioritize Traditional Chinese titles before English-only titles!
  results.sort((a, b) => {
    const aZh = CJK_REGEX.test(a.name) ? 0 : 1;
    const bZh = CJK_REGEX.test(b.name) ? 0 : 1;
    if (aZh !== bZh) return aZh - bZh;
    const aPreset = a.source === 'preset' ? 0 : 1;
    const bPreset = b.source === 'preset' ? 0 : 1;
    if (aPreset !== bPreset) return aPreset - bPreset;
    return 0;
  });

  return results.slice(0, 10);
}

/**
 * Find direct Hong Kong bus routes between an origin and destination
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
    const estMinutes = Math.max(5, Math.round(stopCount * 2.1 + walkTotal / 75));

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

export function buildGoogleMapsTransitUrl(
  origin: { lat: number; lng: number; name?: string },
  dest: { lat: number; lng: number; name?: string }
): string {
  const params = new URLSearchParams({
    api: '1',
    origin: `${origin.lat},${origin.lng}`,
    destination: `${dest.lat},${dest.lng}`,
    travelmode: 'transit',
    hl: 'zh-HK',
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function buildGoogleMapsEmbedUrl(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number }
): string {
  return `https://maps.google.com/maps?saddr=${origin.lat},${origin.lng}&daddr=${dest.lat},${dest.lng}&dirflg=r&hl=zh-HK&output=embed`;
}

export function extractMatchingRoutesFromText(
  text: string,
  allRoutes: UnifiedRoute[]
): { token: string; matches: UnifiedRoute[] }[] {
  const cleaned = text.toUpperCase();
  const rawMatches = cleaned.match(/\b[A-Z]{0,2}\d{1,3}[A-Z]{0,2}\b/g) || [];
  const uniqueTokens = Array.from(new Set(rawMatches));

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
