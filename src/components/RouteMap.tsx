import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  LocateFixed,
  Maximize2,
  Minimize2,
  Route as RouteIcon,
} from 'lucide-react';
import type { BusCompany, RouteStopItem } from '../types/transit';
import type { UserCoords } from '../services/location';
import { haversineMeters } from '../services/transitApi';

interface RouteMapProps {
  co: BusCompany;
  stops: RouteStopItem[];
  selectedSeq: number | null;
  nearestSeq: number | null;
  userCoords: UserCoords | null;
  onSelectStop: (stop: RouteStopItem) => void;
  onRequestGps: () => void;
}

const COMPANY_LINE_COLOR: Record<BusCompany, string> = {
  KMB: '#ef4444',
  LWB: '#f97316',
  CTB: '#f59e0b',
  GMB: '#10b981',
};

function isDocumentDark(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('dark')
  );
}

function makeStopIcon(
  seq: number,
  state: 'selected' | 'nearest' | 'normal',
  coColor: string
): L.DivIcon {
  const size = state === 'selected' ? 28 : state === 'nearest' ? 25 : 21;
  const bg =
    state === 'selected'
      ? '#f59e0b'
      : state === 'nearest'
        ? '#10b981'
        : coColor;
  const textColor = state === 'selected' ? '#0f172a' : '#ffffff';
  const ring =
    state === 'selected'
      ? '0 0 0 4px rgba(245, 158, 11, 0.35), 0 3px 10px rgba(0,0,0,0.45)'
      : state === 'nearest'
        ? '0 0 0 3px rgba(16, 185, 129, 0.35), 0 2px 6px rgba(0,0,0,0.4)'
        : '0 2px 5px rgba(0,0,0,0.35)';

  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="
      width:${size}px;height:${size}px;border-radius:9999px;
      background:${bg};color:${textColor};
      border:2px solid #ffffff;
      box-shadow:${ring};
      display:flex;align-items:center;justify-content:center;
      font-size:${state === 'selected' ? 11 : 10}px;font-weight:800;
      line-height:1;
    ">${seq}</div>`,
  });
}

function makeUserGpsIcon(): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `<div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;">
      <div class="gps-pulse-ring" style="position:absolute;width:22px;height:22px;border-radius:9999px;background:rgba(59,130,246,0.45);"></div>
      <div style="position:relative;width:14px;height:14px;border-radius:9999px;background:#2563eb;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(37,99,235,0.65);"></div>
    </div>`,
  });
}

export function RouteMap({
  co,
  stops,
  selectedSeq,
  nearestSeq,
  userCoords,
  onSelectStop,
  onRequestGps,
}: RouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const userLayerRef = useRef<L.LayerGroup | null>(null);
  const didInitialFitRef = useRef(false);
  const userCoordsRef = useRef<UserCoords | null>(userCoords);
  userCoordsRef.current = userCoords;

  const [tall, setTall] = useState(false);
  const [darkTheme, setDarkTheme] = useState(isDocumentDark);

  const geoStops = useMemo(
    () =>
      stops.filter(
        (s): s is RouteStopItem & { lat: number; lng: number } =>
          typeof s.lat === 'number' &&
          typeof s.lng === 'number' &&
          !Number.isNaN(s.lat) &&
          !Number.isNaN(s.lng)
      ),
    [stops]
  );

  const activeStop = useMemo(
    () => geoStops.find((s) => s.seq === selectedSeq) || null,
    [geoStops, selectedSeq]
  );

  const walkDistToSelected = useMemo(() => {
    if (!userCoords || !activeStop) return null;
    return Math.round(
      haversineMeters(userCoords.lat, userCoords.lng, activeStop.lat, activeStop.lng)
    );
  }, [userCoords, activeStop]);

  // Watch dark/light class changes on <html> so map tiles switch theme live!
  useEffect(() => {
    const obs = new MutationObserver(() => setDarkTheme(isDocumentDark()));
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => obs.disconnect();
  }, []);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [22.3193, 114.1694],
      zoom: 14,
      zoomControl: false,
      attributionControl: false,
    });

    routeLayerRef.current = L.layerGroup().addTo(map);
    userLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      routeLayerRef.current = null;
      userLayerRef.current = null;
      didInitialFitRef.current = false;
    };
  }, []);

  // Load official Hong Kong Government Lands Department GeoInfo Map tiles (100% free, zero API key, Traditional Chinese labels!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const baseLayer = L.tileLayer(
      'https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/{z}/{x}/{y}.png',
      { maxZoom: 19, minZoom: 10 }
    );
    const tcLabelLayer = L.tileLayer(
      'https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/label/hk/tc/WGS84/{z}/{x}/{y}.png',
      { maxZoom: 19, minZoom: 10 }
    );

    tileLayerRef.current = L.layerGroup([baseLayer, tcLabelLayer]).addTo(map);
  }, []);

  // Automatically resize Leaflet whenever map container resizes (split drag, fullscreen toggle, or Z Fold 6 fold/unfold!)
  useEffect(() => {
    const map = mapRef.current;
    const el = containerRef.current;
    if (!map || !el) return;
    const t = setTimeout(() => map.invalidateSize(), 160);
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => map.invalidateSize())
        : null;
    ro?.observe(el);
    const onResize = () => map.invalidateSize();
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(t);
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [tall]);

  // Reset initial fit flag when stops array identity changes (switched route/direction)
  useEffect(() => {
    didInitialFitRef.current = false;
  }, [stops]);

  // Draw Route Polyline + All Stop Markers
  useEffect(() => {
    const map = mapRef.current;
    const layer = routeLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (geoStops.length === 0) return;

    const lineColor = COMPANY_LINE_COLOR[co];
    const latLngs: [number, number][] = geoStops.map((s) => [s.lat, s.lng]);

    // Route polyline with subtle glow outline
    L.polyline(latLngs, {
      color: '#ffffff',
      weight: 6,
      opacity: darkTheme ? 0.25 : 0.7,
    }).addTo(layer);

    L.polyline(latLngs, {
      color: lineColor,
      weight: 3.5,
      opacity: 0.92,
    }).addTo(layer);

    // Stop markers
    for (const st of geoStops) {
      const state: 'selected' | 'nearest' | 'normal' =
        st.seq === selectedSeq
          ? 'selected'
          : st.seq === nearestSeq
            ? 'nearest'
            : 'normal';

      const marker = L.marker([st.lat, st.lng], {
        icon: makeStopIcon(st.seq, state, lineColor),
        zIndexOffset: state === 'selected' ? 900 : state === 'nearest' ? 600 : 100,
      }).addTo(layer);

      marker.on('click', () => onSelectStop(st));

      if (state === 'selected') {
        marker
          .bindTooltip(`${st.seq}. ${st.nameTc}`, {
            permanent: true,
            direction: 'top',
            offset: [0, -14],
            className: 'hkbus-tooltip',
          })
          .openTooltip();
      }
    }

    // Initial focus: center around selected/nearest stop + user GPS, or fit full route
    if (!didInitialFitRef.current) {
      didInitialFitRef.current = true;
      const curUser = userCoordsRef.current;
      if (activeStop && curUser) {
        const d = haversineMeters(
          curUser.lat,
          curUser.lng,
          activeStop.lat,
          activeStop.lng
        );
        if (d <= 2500) {
          map.fitBounds(
            L.latLngBounds([
              [curUser.lat, curUser.lng],
              [activeStop.lat, activeStop.lng],
            ]),
            { padding: [46, 46], maxZoom: 16 }
          );
          return;
        }
      }
      if (activeStop) {
        map.setView([activeStop.lat, activeStop.lng], 15, { animate: false });
      } else {
        map.fitBounds(L.latLngBounds(latLngs), { padding: [28, 28], maxZoom: 15 });
      }
    }
  }, [geoStops, co, selectedSeq, nearestSeq, darkTheme, activeStop, onSelectStop]);

  // Smoothly pan map whenever user taps a different stop in the list
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !activeStop || !didInitialFitRef.current) return;
    map.panTo([activeStop.lat, activeStop.lng], { animate: true, duration: 0.4 });
  }, [activeStop]);

  // Draw Live GPS Blue Dot + Accuracy Ring + Dashed Connector Line to Selected Stop
  useEffect(() => {
    const layer = userLayerRef.current;
    if (!layer) return;

    layer.clearLayers();
    if (!userCoords) return;

    // Accuracy ring (capped at 120m visually so it stays neat)
    if (userCoords.accuracy && userCoords.accuracy > 8) {
      L.circle([userCoords.lat, userCoords.lng], {
        radius: Math.min(120, userCoords.accuracy),
        color: '#3b82f6',
        weight: 1,
        opacity: 0.4,
        fillColor: '#3b82f6',
        fillOpacity: 0.12,
      }).addTo(layer);
    }

    // Dashed walking connector from user GPS to selected stop (if within 3km)
    if (activeStop && walkDistToSelected !== null && walkDistToSelected <= 3000) {
      L.polyline(
        [
          [userCoords.lat, userCoords.lng],
          [activeStop.lat, activeStop.lng],
        ],
        {
          color: '#3b82f6',
          weight: 2.5,
          opacity: 0.8,
          dashArray: '6, 6',
        }
      ).addTo(layer);
    }

    // Live GPS pulsing blue dot
    L.marker([userCoords.lat, userCoords.lng], {
      icon: makeUserGpsIcon(),
      zIndexOffset: 1000,
    }).addTo(layer);
  }, [userCoords, activeStop, walkDistToSelected]);

  const handleFitFullRoute = () => {
    const map = mapRef.current;
    if (!map || geoStops.length === 0) return;
    const pts: [number, number][] = geoStops.map((s) => [s.lat, s.lng]);
    if (userCoords) pts.push([userCoords.lat, userCoords.lng]);
    map.fitBounds(L.latLngBounds(pts), { padding: [26, 26], maxZoom: 16 });
  };

  const handleCenterOnMe = () => {
    const map = mapRef.current;
    if (!userCoords) {
      onRequestGps();
      return;
    }
    if (map) {
      map.flyTo([userCoords.lat, userCoords.lng], 16, { duration: 0.5 });
    }
  };

  if (geoStops.length === 0) return null;

  return (
    <div
      className={`relative shrink-0 border-b border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-900 transition-all duration-200 ${
        darkTheme ? 'hk-map-dark' : ''
      } ${tall ? 'h-[340px]' : 'h-[215px] md:h-[250px]'}`}
    >
      <div ref={containerRef} className="w-full h-full" />

      {/* Top-Left Live Legend & Walking Distance Pill */}
      <div className="absolute top-2.5 left-2.5 z-[400] flex flex-wrap items-center gap-1.5 pointer-events-none">
        {userCoords && activeStop && walkDistToSelected !== null ? (
          <div className="px-2.5 py-1 rounded-full bg-slate-950/85 text-white text-[11px] font-bold shadow-md backdrop-blur flex items-center gap-1.5 tabular-nums border border-white/10">
            <span className="w-2 h-2 rounded-full bg-blue-500 inline-block" />
            <span>
              距所選站{' '}
              {walkDistToSelected >= 1000
                ? `${(walkDistToSelected / 1000).toFixed(1)}km`
                : `${walkDistToSelected}m`}
            </span>
          </div>
        ) : (
          <div className="px-2.5 py-1 rounded-full bg-slate-950/80 text-slate-200 text-[10px] font-semibold shadow backdrop-blur border border-white/10">
            點擊地圖車站即查實時到站
          </div>
        )}
      </div>

      {/* Top-Right Floating Map Controls */}
      <div className="absolute top-2.5 right-2.5 z-[400] flex flex-col gap-1.5">
        <button
          onClick={handleCenterOnMe}
          className="w-8 h-8 rounded-xl bg-white/95 dark:bg-slate-900/95 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-700 shadow-md flex items-center justify-center active:scale-95 transition"
          title="定位到我的 GPS 位置"
        >
          <LocateFixed className="w-4 h-4" />
        </button>
        <button
          onClick={handleFitFullRoute}
          className="w-8 h-8 rounded-xl bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-md flex items-center justify-center active:scale-95 transition"
          title="顯示全線車站"
        >
          <RouteIcon className="w-4 h-4" />
        </button>
        <button
          onClick={() => setTall((v) => !v)}
          className="w-8 h-8 rounded-xl bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-md flex items-center justify-center active:scale-95 transition"
          title={tall ? '縮小地圖高度' : '放大地圖高度'}
        >
          {tall ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>

      {/* Bottom-Left Color Legend */}
      <div className="absolute bottom-2 left-2.5 z-[400] px-2 py-0.5 rounded-lg bg-slate-950/75 text-[10px] text-slate-200 flex items-center gap-2.5 pointer-events-none backdrop-blur">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-blue-500" />
          你嘅位置
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          最近站
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-amber-400" />
          已選站
        </span>
      </div>
    </div>
  );
}
