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
    osm_key?: string;
    osm_value?: string;
    name?: string;
    street?: string;
    locality?: string;
    district?: string;
  };
}

/**
 * Verified urban coordinates for major Hong Kong districts, MTR stations,
 * malls, and transport hubs — guarantees accurate HK locations instead of
 * identically named rural villages or uninhabited sea capes on OSM!
 */
export const HK_VERIFIED_PLACES: PlaceSuggestion[] = [
  // Featured top presets (shown when input is empty)
  { id: 'mk', name: '旺角朗豪坊', subtitle: '九龍・旺角', lat: 22.3182, lng: 114.1686, source: 'preset' },
  { id: 'cwb', name: '銅鑼灣崇光百貨', subtitle: '港島・銅鑼灣', lat: 22.2803, lng: 114.1849, source: 'preset' },
  { id: 'cen', name: '中環交易廣場', subtitle: '港島・中環', lat: 22.2836, lng: 114.1581, source: 'preset' },
  { id: 'tst', name: '尖沙咀天星碼頭', subtitle: '九龍・尖沙咀', lat: 22.2938, lng: 114.1688, source: 'preset' },
  { id: 'st', name: '沙田新城市廣場', subtitle: '新界・沙田', lat: 22.3818, lng: 114.1889, source: 'preset' },
  { id: 'tm', name: '屯門市廣場', subtitle: '新界・屯門', lat: 22.3929, lng: 113.9766, source: 'preset' },
  { id: 'kt', name: '觀塘 APM', subtitle: '九龍・觀塘', lat: 22.3122, lng: 114.2251, source: 'preset' },
  { id: 'hkg', name: '香港國際機場', subtitle: '大嶼山・赤鱲角', lat: 22.3080, lng: 113.9185, source: 'preset' },

  // Kowloon Districts & Major Hubs
  { id: 'tkt', name: '大角咀（奧海城／大角咀道）', subtitle: '九龍・油尖旺區', lat: 22.3198, lng: 114.1618, source: 'preset' },
  { id: 'oly', name: '奧運站（奧海城）', subtitle: '九龍・大角咀', lat: 22.3178, lng: 114.1602, source: 'preset' },
  { id: 'mk_mtr', name: '旺角（彌敦道／旺角站）', subtitle: '九龍・油尖旺區', lat: 22.3193, lng: 114.1694, source: 'preset' },
  { id: 'pe', name: '太子站', subtitle: '九龍・油尖旺區', lat: 22.3245, lng: 114.1683, source: 'preset' },
  { id: 'ymt', name: '油麻地站', subtitle: '九龍・油尖旺區', lat: 22.3132, lng: 114.1706, source: 'preset' },
  { id: 'jor', name: '佐敦站', subtitle: '九龍・油尖旺區', lat: 22.3049, lng: 114.1717, source: 'preset' },
  { id: 'wkln', name: '香港西九龍高鐵站', subtitle: '九龍・西九龍', lat: 22.3036, lng: 114.1648, source: 'preset' },
  { id: 'ssp', name: '深水埗（黃金電腦商場）', subtitle: '九龍・深水埗區', lat: 22.3308, lng: 114.1622, source: 'preset' },
  { id: 'csw', name: '長沙灣站', subtitle: '九龍・深水埗區', lat: 22.3354, lng: 114.1563, source: 'preset' },
  { id: 'lck', name: '荔枝角（D2 Place）', subtitle: '九龍・深水埗區', lat: 22.3372, lng: 114.1483, source: 'preset' },
  { id: 'mf', name: '美孚站', subtitle: '九龍・深水埗區', lat: 22.3378, lng: 114.1376, source: 'preset' },
  { id: 'skm', name: '石硤尾站', subtitle: '九龍・深水埗區', lat: 22.3320, lng: 114.1684, source: 'preset' },
  { id: 'hh', name: '紅磡站', subtitle: '九龍・九龍城區', lat: 22.3029, lng: 114.1816, source: 'preset' },
  { id: 'whp', name: '黃埔花園', subtitle: '九龍・紅磡', lat: 22.3052, lng: 114.1895, source: 'preset' },
  { id: 'hmt', name: '何文田站', subtitle: '九龍・九龍城區', lat: 22.3092, lng: 114.1828, source: 'preset' },
  { id: 'tkw', name: '土瓜灣站', subtitle: '九龍・九龍城區', lat: 22.3173, lng: 114.1874, source: 'preset' },
  { id: 'klc', name: '九龍城（宋皇臺）', subtitle: '九龍・九龍城區', lat: 22.3267, lng: 114.1912, source: 'preset' },
  { id: 'ktk', name: '啟德站（AIRSIDE）', subtitle: '九龍・九龍城區', lat: 22.3301, lng: 114.1989, source: 'preset' },
  { id: 'klt', name: '九龍塘（又一城）', subtitle: '九龍・九龍城區', lat: 22.3372, lng: 114.1743, source: 'preset' },
  { id: 'lf', name: '樂富廣場', subtitle: '九龍・黃大仙區', lat: 22.3381, lng: 114.1871, source: 'preset' },
  { id: 'wts', name: '黃大仙中心', subtitle: '九龍・黃大仙區', lat: 22.3416, lng: 114.1948, source: 'preset' },
  { id: 'cy', name: '竹園邨（竹園北邨／南邨）', subtitle: '九龍・黃大仙區', lat: 22.3455, lng: 114.1935, source: 'preset' },
  { id: 'tws', name: '慈雲山中心', subtitle: '九龍・黃大仙區', lat: 22.3482, lng: 114.2008, source: 'preset' },
  { id: 'dh', name: '鑽石山（荷里活廣場）', subtitle: '九龍・黃大仙區', lat: 22.3401, lng: 114.2019, source: 'preset' },
  { id: 'spk', name: '新蒲崗（Mikiki）', subtitle: '九龍・黃大仙區', lat: 22.3340, lng: 114.1966, source: 'preset' },
  { id: 'ch', name: '彩虹站', subtitle: '九龍・黃大仙區', lat: 22.3349, lng: 114.2088, source: 'preset' },
  { id: 'klb', name: '九龍灣（德福廣場）', subtitle: '九龍・觀塘區', lat: 22.3233, lng: 114.2138, source: 'preset' },
  { id: 'ntk', name: '牛頭角站', subtitle: '九龍・觀塘區', lat: 22.3155, lng: 114.2192, source: 'preset' },
  { id: 'lt', name: '藍田站', subtitle: '九龍・觀塘區', lat: 22.3067, lng: 114.2331, source: 'preset' },
  { id: 'yt', name: '油塘（大本型）', subtitle: '九龍・觀塘區', lat: 22.2977, lng: 114.2374, source: 'preset' },
  { id: 'smp', name: '秀茂坪商場', subtitle: '九龍・觀塘區', lat: 22.3193, lng: 114.2319, source: 'preset' },

  // Hong Kong Island Districts & Major Hubs
  { id: 'adm', name: '金鐘（太古廣場）', subtitle: '港島・中西區', lat: 22.2775, lng: 114.1653, source: 'preset' },
  { id: 'sw', name: '上環（港澳碼頭）', subtitle: '港島・中西區', lat: 22.2869, lng: 114.1517, source: 'preset' },
  { id: 'syp', name: '西營盤站', subtitle: '港島・中西區', lat: 22.2858, lng: 114.1426, source: 'preset' },
  { id: 'hku', name: '香港大學站', subtitle: '港島・中西區', lat: 22.2840, lng: 114.1355, source: 'preset' },
  { id: 'ktwn', name: '堅尼地城站', subtitle: '港島・中西區', lat: 22.2812, lng: 114.1288, source: 'preset' },
  { id: 'wc', name: '灣仔（會展／灣仔站）', subtitle: '港島・灣仔區', lat: 22.2776, lng: 114.1731, source: 'preset' },
  { id: 'hv', name: '跑馬地', subtitle: '港島・灣仔區', lat: 22.2695, lng: 114.1856, source: 'preset' },
  { id: 'th', name: '天后站', subtitle: '港島・灣仔區', lat: 22.2827, lng: 114.1917, source: 'preset' },
  { id: 'fh', name: '炮台山站', subtitle: '港島・東區', lat: 22.2879, lng: 114.1935, source: 'preset' },
  { id: 'np', name: '北角站', subtitle: '港島・東區', lat: 22.2912, lng: 114.2007, source: 'preset' },
  { id: 'qb', name: '鰂魚涌站', subtitle: '港島・東區', lat: 22.2879, lng: 114.2097, source: 'preset' },
  { id: 'tk', name: '太古城中心', subtitle: '港島・東區', lat: 22.2862, lng: 114.2175, source: 'preset' },
  { id: 'swh', name: '西灣河站', subtitle: '港島・東區', lat: 22.2821, lng: 114.2219, source: 'preset' },
  { id: 'skw', name: '筲箕灣站', subtitle: '港島・東區', lat: 22.2791, lng: 114.2287, source: 'preset' },
  { id: 'hfc', name: '杏花邨站', subtitle: '港島・東區', lat: 22.2768, lng: 114.2397, source: 'preset' },
  { id: 'cw', name: '柴灣站', subtitle: '港島・東區', lat: 22.2643, lng: 114.2371, source: 'preset' },
  { id: 'ssw', name: '小西灣（藍灣半島）', subtitle: '港島・東區', lat: 22.2654, lng: 114.2506, source: 'preset' },
  { id: 'abd', name: '香港仔中心', subtitle: '港島・南區', lat: 22.2484, lng: 114.1553, source: 'preset' },
  { id: 'wch', name: '黃竹坑（THE SOUTHSIDE）', subtitle: '港島・南區', lat: 22.2481, lng: 114.1682, source: 'preset' },
  { id: 'alc', name: '鴨脷洲（海怡半島）', subtitle: '港島・南區', lat: 22.2426, lng: 114.1489, source: 'preset' },
  { id: 'op', name: '海洋公園', subtitle: '港島・南區', lat: 22.2467, lng: 114.1757, source: 'preset' },
  { id: 'stl', name: '赤柱廣場', subtitle: '港島・南區', lat: 22.2186, lng: 114.2102, source: 'preset' },
  { id: 'peak', name: '山頂廣場', subtitle: '港島・山頂', lat: 22.2709, lng: 114.1502, source: 'preset' },

  // New Territories & Lantau
  { id: 'tw', name: '荃灣（如心廣場／荃灣站）', subtitle: '新界・荃灣區', lat: 22.3706, lng: 114.1157, source: 'preset' },
  { id: 'kf', name: '葵芳（新都會廣場）', subtitle: '新界・葵青區', lat: 22.3572, lng: 114.1270, source: 'preset' },
  { id: 'kh', name: '葵興站', subtitle: '新界・葵青區', lat: 22.3632, lng: 114.1312, source: 'preset' },
  { id: 'ty', name: '青衣城', subtitle: '新界・葵青區', lat: 22.3585, lng: 114.1072, source: 'preset' },
  { id: 'twi', name: '大圍（圍方）', subtitle: '新界・沙田區', lat: 22.3729, lng: 114.1786, source: 'preset' },
  { id: 'ft', name: '火炭站', subtitle: '新界・沙田區', lat: 22.3953, lng: 114.1983, source: 'preset' },
  { id: 'mos', name: '馬鞍山（新港城中心）', subtitle: '新界・沙田區', lat: 22.4243, lng: 114.2319, source: 'preset' },
  { id: 'tp', name: '大埔超級城', subtitle: '新界・大埔區', lat: 22.4519, lng: 114.1704, source: 'preset' },
  { id: 'fl', name: '粉嶺站', subtitle: '新界・北區', lat: 22.4921, lng: 114.1387, source: 'preset' },
  { id: 'ss', name: '上水廣場', subtitle: '新界・北區', lat: 22.5024, lng: 114.1279, source: 'preset' },
  { id: 'tko', name: '將軍澳（PopCorn）', subtitle: '新界・西貢區', lat: 22.3075, lng: 114.2596, source: 'preset' },
  { id: 'hhk', name: '坑口（東港城）', subtitle: '新界・西貢區', lat: 22.3159, lng: 114.2644, source: 'preset' },
  { id: 'pl', name: '寶琳（新都城）', subtitle: '新界・西貢區', lat: 22.3227, lng: 114.2581, source: 'preset' },
  { id: 'tkl', name: '調景嶺站', subtitle: '新界・西貢區', lat: 22.3043, lng: 114.2525, source: 'preset' },
  { id: 'lp', name: '日出康城（THE LOHAS）', subtitle: '新界・將軍澳', lat: 22.2957, lng: 114.2704, source: 'preset' },
  { id: 'sk', name: '西貢市中心', subtitle: '新界・西貢區', lat: 22.3814, lng: 114.2735, source: 'preset' },
  { id: 'yl', name: '元朗（形點 YOHO MALL）', subtitle: '新界・元朗區', lat: 22.4455, lng: 114.0355, source: 'preset' },
  { id: 'tsw', name: '天水圍（+WOO 嘉湖）', subtitle: '新界・元朗區', lat: 22.4573, lng: 114.0033, source: 'preset' },
  { id: 'tc', name: '東涌（東薈城）', subtitle: '大嶼山・東涌', lat: 22.2896, lng: 113.9410, source: 'preset' },
  { id: 'dis', name: '香港迪士尼樂園', subtitle: '大嶼山・竹篙灣', lat: 22.3130, lng: 114.0413, source: 'preset' },
  { id: 'hzmb', name: '港珠澳大橋香港口岸', subtitle: '大嶼山・赤鱲角', lat: 22.3164, lng: 113.9507, source: 'preset' },
  { id: 'szb', name: '深圳灣口岸', subtitle: '新界・元朗', lat: 22.5037, lng: 113.9447, source: 'preset' },
];

export const QUICK_HK_PLACES = HK_VERIFIED_PLACES.slice(0, 8);

const CJK_REGEX = /[\u4e00-\u9fff]/;

function splitChineseFirst(raw: string): { primary: string; secondary: string } {
  const trimmed = raw.trim();
  if (!CJK_REGEX.test(trimmed)) {
    return { primary: trimmed, secondary: '' };
  }
  const m = trimmed.match(/^([\u4e00-\u9fff0-9（）()\-\s]+?)\s+([A-Za-z].+)$/);
  if (m && m[1].trim().length >= 2) {
    return { primary: m[1].trim(), secondary: m[2].trim() };
  }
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
 * Count how many real HK bus stops lie within ~700m of (lat, lng).
 * Used to filter out uninhabited ocean capes / reefs / rural mis-matches from OSM!
 */
function countNearbyBusStops(
  lat: number,
  lng: number,
  stopsMap: Map<string, { lat: string; long: string }>
): number {
  let count = 0;
  for (const s of stopsMap.values()) {
    const sLat = parseFloat(s.lat);
    const sLng = parseFloat(s.long);
    if (Number.isNaN(sLat) || Number.isNaN(sLng)) continue;
    if (Math.abs(sLat - lat) <= 0.007 && Math.abs(sLng - lng) <= 0.007) {
      count++;
      if (count >= 25) break;
    }
  }
  return count;
}

/**
 * Search Hong Kong places with:
 * 1. 100% verified HK districts & MTR stations first
 * 2. Official KMB 6,600+ Traditional Chinese bus stop locations
 * 3. Photon OSM filtered by urban bus-stop density (never puts a pin in the ocean!)
 */
export async function searchHkPlaces(query: string): Promise<PlaceSuggestion[]> {
  const q = query.trim();
  if (!q) return QUICK_HK_PLACES;

  const qLower = q.toLowerCase();
  const wantsNature = /山|島|洲|灘|泳灘|郊野|水塘|灣|角/.test(q) && !/大角咀|銅鑼灣|荃灣|九龍灣|柴灣|長沙灣|土瓜灣|深水灣|淺水灣|小西灣|西灣河|筲箕灣|杏花邨|將軍澳|康城|青衣|鴨脷洲|香港仔/.test(q);

  const scored: { item: PlaceSuggestion; score: number }[] = [];
  const seen = new Set<string>();

  const pushCandidate = (item: PlaceSuggestion, score: number) => {
    const key = `${item.name}|${item.lat.toFixed(2)}|${item.lng.toFixed(2)}`;
    if (seen.has(key)) return;
    seen.add(key);
    scored.push({ item, score });
  };

  // 1. Verified Hong Kong master directory (highest accuracy!)
  for (const p of HK_VERIFIED_PLACES) {
    const nameL = p.name.toLowerCase();
    const subL = p.subtitle.toLowerCase();
    if (nameL.includes(qLower) || subL.includes(qLower)) {
      const exactStart = nameL.startsWith(qLower) ? 120 : 95;
      pushCandidate(p, exactStart);
    }
  }

  // 2. Load KMB 6,600+ official stops for both stop-name search AND urban density check
  const stopsMap = await ensureKmbStopsLoaded().catch(() => new Map());

  // Local KMB official Traditional Chinese stop matches
  const qUpper = q.toUpperCase();
  const seenStopNames = new Set<string>();
  let stopMatches = 0;
  for (const s of stopsMap.values()) {
    if (stopMatches >= 8) break;
    if (s.name_tc.includes(q) || s.name_en.toUpperCase().includes(qUpper)) {
      const cleanTc = s.name_tc.replace(/\s*\([A-Z0-9]+\)\s*$/i, '').trim();
      if (seenStopNames.has(cleanTc)) continue;
      seenStopNames.add(cleanTc);
      const lat = parseFloat(s.lat);
      const lng = parseFloat(s.long);
      if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
      const startsBonus = cleanTc.startsWith(q) ? 82 : 70;
      pushCandidate(
        {
          id: `stop_${s.stop}`,
          name: cleanTc,
          subtitle: '香港巴士站',
          lat,
          lng,
          source: 'stop',
        },
        startsBonus
      );
      stopMatches++;
    }
  }

  // 3. Photon OSM geocoder bounded to Hong Kong, filtered against sea capes / zero-bus-stop areas!
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(
      q
    )}&bbox=113.82,22.14,114.44,22.57&lat=22.3193&lon=114.1694&limit=10`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5500);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as { features?: PhotonFeature[] };
      for (const f of json.features || []) {
        const coords = f.geometry?.coordinates;
        const props = f.properties;
        if (!coords || !props?.name) continue;
        const [lng, lat] = coords;
        if (lat < 22.14 || lat > 22.57 || lng < 113.82 || lng > 114.44) continue;

        // Reject natural capes/reefs/water unless user specifically searched a nature spot
        if (
          !wantsNature &&
          (props.osm_key === 'natural' || props.osm_key === 'waterway')
        ) {
          continue;
        }

        const nearbyBusCount =
          stopsMap.size > 0 ? countNearbyBusStops(lat, lng, stopsMap) : 5;
        // If zero bus stops within 700m (e.g. ocean / remote uninhabited island), skip unless nature query
        if (!wantsNature && stopsMap.size > 0 && nearbyBusCount === 0) {
          continue;
        }

        const { primary, secondary } = splitChineseFirst(props.name);
        const subParts = [
          cleanZhSegment(props.street),
          cleanZhSegment(props.locality),
          cleanZhSegment(props.district),
        ].filter(Boolean);

        let score = 45 + Math.min(25, nearbyBusCount * 1.5);
        if (CJK_REGEX.test(primary)) score += 18;
        if (props.osm_key === 'railway' || props.osm_value === 'suburb' || props.osm_value === 'quarter') {
          score += 12;
        }
        if (primary.toLowerCase().startsWith(qLower)) score += 8;

        pushCandidate(
          {
            id: `osm_${props.osm_id || primary}_${lat.toFixed(3)}`,
            name: primary,
            subtitle: subParts.join(' · ') || secondary || '香港',
            lat,
            lng,
            source: 'osm',
          },
          score
        );
      }
    }
  } catch {
    // Graceful fallback to verified HK places + KMB stops
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 10).map((x) => x.item);
}

/**
 * Find direct Hong Kong bus routes between an origin and destination
 */
export async function planPointToPointRoutes(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number },
  allRoutes: UnifiedRoute[],
  maxWalkMeters = 650
): Promise<PointToPointRecommendation[]> {
  const [stopsMap, routeStops] = await Promise.all([
    ensureKmbStopsLoaded(),
    ensureKmbRouteStopsLoaded(),
  ]);

  const findWithinRadius = (radius: number): PointToPointRecommendation[] => {
    const originStops = new Map<string, number>();
    const destStops = new Map<string, number>();

    for (const s of stopsMap.values()) {
      const sLat = parseFloat(s.lat);
      const sLng = parseFloat(s.long);
      if (Number.isNaN(sLat) || Number.isNaN(sLng)) continue;

      if (Math.abs(sLat - origin.lat) <= 0.015 && Math.abs(sLng - origin.lng) <= 0.015) {
        const d = haversineMeters(origin.lat, origin.lng, sLat, sLng);
        if (d <= radius) originStops.set(s.stop, d);
      }
      if (Math.abs(sLat - dest.lat) <= 0.015 && Math.abs(sLng - dest.lng) <= 0.015) {
        const d = haversineMeters(dest.lat, dest.lng, sLat, sLng);
        if (d <= radius) destStops.set(s.stop, d);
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

    return Array.from(bestPerRouteNum.values())
      .sort((a, b) => {
        const scoreA = a.boardWalkMeters + a.alightWalkMeters + a.stopCount * 45;
        const scoreB = b.boardWalkMeters + b.alightWalkMeters + b.stopCount * 45;
        return scoreA - scoreB;
      })
      .slice(0, 15);
  };

  let recs = findWithinRadius(maxWalkMeters);
  // If no direct bus found within 650m, automatically broaden slightly to 950m walk
  if (recs.length === 0 && maxWalkMeters < 950) {
    recs = findWithinRadius(950);
  }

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
