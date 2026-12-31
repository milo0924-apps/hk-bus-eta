import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Bus,
  Download,
  MapPin,
  Moon,
  Navigation,
  RefreshCw,
  Search,
  Settings,
  Star,
  Sun,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { registerSW } from 'virtual:pwa-register';
import type {
  AppSettings,
  CatalogStatus,
  FavoriteItem,
  UnifiedRoute,
} from './types/transit';
import { loadRouteCatalog } from './services/transitApi';
import {
  loadFavorites,
  loadLastSearchState,
  loadRecentSearches,
  loadSettings,
  saveFavorites,
  saveLastSearchState,
  saveRecentSearch,
  saveSettings,
  type SavedSearchState,
} from './services/storage';
import { checkForAppUpdate, type ReleaseUpdateInfo } from './services/updater';
import { ensureFareDatasetLoaded } from './services/fareTimetable';
import { useFoldableLayout } from './hooks/useFoldableLayout';
import { FavoritesView } from './components/FavoritesView';
import { SearchView } from './components/SearchView';
import { PlannerView } from './components/PlannerView';
import { NearbyView } from './components/NearbyView';
import { SettingsView } from './components/SettingsView';
import { RouteDetailView } from './components/RouteDetailView';
import { GuideModal } from './components/GuideModal';
import { UpdateModal } from './components/UpdateModal';

type TabId = 'favorites' | 'search' | 'planner' | 'nearby' | 'settings';

const GUIDE_SEEN_KEY = 'hkbus_guide_seen_v1';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
  interface Window {
    __HKBUS_SHARED_TEXT__?: string;
  }
}

const NAV_ITEMS: { id: TabId; label: string; icon: typeof Star }[] = [
  { id: 'favorites', label: '常用', icon: Star },
  { id: 'search', label: '搜尋', icon: Search },
  { id: 'planner', label: '規劃', icon: Navigation },
  { id: 'nearby', label: '附近', icon: MapPin },
  { id: 'settings', label: '設定', icon: Settings },
];

export default function App() {
  const layout = useFoldableLayout();

  const [tab, setTab] = useState<TabId>('favorites');
  const [routes, setRoutes] = useState<UnifiedRoute[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogStatus, setCatalogStatus] = useState<CatalogStatus>({
    kmbLoaded: false,
    ctbLoaded: false,
    gmbLoaded: false,
    kmbCount: 0,
    ctbCount: 0,
    gmbCount: 0,
    lastUpdated: null,
    errors: [],
  });

  const [favorites, setFavorites] = useState<FavoriteItem[]>(loadFavorites);
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [recentSearches, setRecentSearches] = useState<string[]>(loadRecentSearches);
  const initialSearch = loadLastSearchState();
  const [searchQuery, setSearchQuery] = useState(initialSearch.query);
  const [searchFilter, setSearchFilter] = useState<SavedSearchState['filter']>(
    initialSearch.filter
  );

  // Persist last search query & filter across tab switches and app restarts
  useEffect(() => {
    saveLastSearchState({ query: searchQuery, filter: searchFilter });
  }, [searchQuery, searchFilter]);

  // Shared text from Google Maps (Android Share Intent or PWA Share Target)
  const [sharedText, setSharedText] = useState('');

  // Currently inspected route
  const [selectedRoute, setSelectedRoute] = useState<UnifiedRoute | null>(null);
  const [selectedStopId, setSelectedStopId] = useState<string | undefined>(undefined);

  // Wide-screen (Z Fold 6 unfolded / Tablet / PC) detail mode & draggable split width
  // Default: Full-screen detail on Z Fold 6 unfolded (< 1100px) so it's never cramped;
  // user can 1-tap toggle Split Screen and drag the divider freely!
  const [wideDetailFull, setWideDetailFull] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('hkbus_wide_detail_full');
      if (saved === '0') return false;
      if (saved === '1') return true;
    } catch {
      // Ignore
    }
    return typeof window !== 'undefined' ? window.innerWidth < 1100 : true;
  });
  const [splitLeftPct, setSplitLeftPct] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem('hkbus_split_pct'));
      if (!Number.isNaN(v) && v >= 28 && v <= 65) return v;
    } catch {
      // Ignore
    }
    return 40;
  });
  const [draggingSplit, setDraggingSplit] = useState(false);
  const mainContainerRef = useRef<HTMLElement | null>(null);

  const toggleWideDetailFull = () => {
    setWideDetailFull((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('hkbus_wide_detail_full', next ? '1' : '0');
      } catch {
        // Ignore
      }
      return next;
    });
  };

  // Drag handler for resizable split-screen divider
  useEffect(() => {
    if (!draggingSplit) return;
    const onMove = (clientX: number) => {
      const el = mainContainerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      const clamped = Math.max(28, Math.min(62, Math.round(pct)));
      setSplitLeftPct(clamped);
    };
    const onPointerMove = (e: PointerEvent) => onMove(e.clientX);
    const onPointerUp = () => {
      setDraggingSplit(false);
      setSplitLeftPct((cur) => {
        try {
          localStorage.setItem('hkbus_split_pct', String(cur));
        } catch {
          // Ignore
        }
        return cur;
      });
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [draggingSplit]);

  // Onboarding / User Guide modal (auto-shown on first web visit)
  const [guideOpen, setGuideOpen] = useState(false);
  const [isFirstVisitGuide, setIsFirstVisitGuide] = useState(false);

  // Double-back exit toast for Android
  const [exitToast, setExitToast] = useState(false);
  const lastBackPressRef = useRef<number>(0);

  // Auto-refresh countdown state
  const [refreshTick, setRefreshTick] = useState(0);
  const [countdown, setCountdown] = useState(settings.refreshIntervalSec);

  // In-App Auto-Update state
  const [updateInfo, setUpdateInfo] = useState<ReleaseUpdateInfo | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [dismissedUpdateBanner, setDismissedUpdateBanner] = useState(false);
  const [pwaUpdateReady, setPwaUpdateReady] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const autoPromptedUpdateRef = useRef(false);

  // PWA install prompt
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);

  // Refs for fresh state inside Capacitor native backButton listener
  const navStateRef = useRef({
    guideOpen,
    updateModalOpen,
    selectedRoute,
    tab,
  });
  useEffect(() => {
    navStateRef.current = { guideOpen, updateModalOpen, selectedRoute, tab };
  }, [guideOpen, updateModalOpen, selectedRoute, tab]);

  // 0. Show first-visit Guide modal automatically on Web/PWA (not inside installed APK)
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    try {
      const seen = localStorage.getItem(GUIDE_SEEN_KEY);
      if (!seen && !isStandalone) {
        setIsFirstVisitGuide(true);
        setGuideOpen(true);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleCloseGuide = useCallback(() => {
    setGuideOpen(false);
    setIsFirstVisitGuide(false);
    try {
      localStorage.setItem(GUIDE_SEEN_KEY, '1');
    } catch {
      // Ignore
    }
  }, []);

  // 1. Android Hardware / Gesture Back Button handling (never quits directly from inner pages!)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let removeListener: (() => Promise<void>) | null = null;

    CapApp.addListener('backButton', () => {
      const {
        guideOpen: gOpen,
        updateModalOpen: uOpen,
        selectedRoute: sRoute,
        tab: curTab,
      } = navStateRef.current;

      if (uOpen) {
        setUpdateModalOpen(false);
        return;
      }

      if (gOpen) {
        handleCloseGuide();
        return;
      }

      if (sRoute !== null) {
        setSelectedRoute(null);
        setSelectedStopId(undefined);
        return;
      }

      if (curTab !== 'favorites') {
        setTab('favorites');
        return;
      }

      // Already on root Favorites tab: require double-back within 2s to exit
      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        CapApp.exitApp();
      } else {
        lastBackPressRef.current = now;
        setExitToast(true);
        setTimeout(() => setExitToast(false), 2000);
      }
    }).then((handle) => {
      removeListener = () => handle.remove();
    });

    return () => {
      removeListener?.();
    };
  }, [handleCloseGuide]);

  // 1b. Web / PWA browser back button support when viewing route detail
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    const onPopState = () => {
      if (navStateRef.current.guideOpen) {
        handleCloseGuide();
      } else if (navStateRef.current.selectedRoute !== null) {
        setSelectedRoute(null);
        setSelectedStopId(undefined);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [handleCloseGuide]);

  // 2. Register PWA Service Worker auto-update
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    try {
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          setPwaUpdateReady(true);
        },
      });
      updateSwRef.current = updateSW;
    } catch {
      // Ignore
    }
  }, []);

  // 3. Auto-check GitHub Releases right on APK launch & prompt in-app install modal immediately
  const handleCheckUpdate = useCallback(async (isAutoLaunch = false) => {
    setCheckingUpdate(true);
    try {
      const info = await checkForAppUpdate();
      setUpdateInfo(info);
      if (info.hasUpdate) {
        setDismissedUpdateBanner(false);
        if (Capacitor.isNativePlatform()) {
          if (!isAutoLaunch || !autoPromptedUpdateRef.current) {
            autoPromptedUpdateRef.current = true;
            setUpdateModalOpen(true);
          }
        }
      }
    } catch {
      // Silent fail on offline startup
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  useEffect(() => {
    const checkTimer = setTimeout(() => {
      handleCheckUpdate(true);
    }, 600);
    const fareTimer = setTimeout(() => {
      ensureFareDatasetLoaded().catch(() => {});
    }, 1800);
    return () => {
      clearTimeout(checkTimer);
      clearTimeout(fareTimer);
    };
  }, [handleCheckUpdate]);

  // 4. Receive shared route text from Google Maps
  useEffect(() => {
    const consumeShare = (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setSharedText(clean);
      setTab('planner');
      if (!layout.isExpanded) setSelectedRoute(null);
    };

    const params = new URLSearchParams(window.location.search);
    const urlShared = [
      params.get('share_title'),
      params.get('share_text'),
      params.get('share_url'),
    ]
      .filter(Boolean)
      .join(' ');
    if (urlShared) {
      consumeShare(urlShared);
      window.history.replaceState({}, '', window.location.pathname);
    }

    if (window.__HKBUS_SHARED_TEXT__) {
      consumeShare(window.__HKBUS_SHARED_TEXT__);
      window.__HKBUS_SHARED_TEXT__ = undefined;
    }

    const onShared = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail) consumeShare(detail);
    };
    window.addEventListener('hkbus-shared-text', onShared);
    return () => window.removeEventListener('hkbus-shared-text', onShared);
  }, [layout.isExpanded]);

  // Apply theme (Dark / Light / System) + Android StatusBar style
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const isDark =
        settings.theme === 'dark' ||
        (settings.theme === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', isDark);

      const themeColorMeta = document.querySelector('meta[name="theme-color"]');
      if (themeColorMeta) {
        themeColorMeta.setAttribute('content', isDark ? '#090d16' : '#ffffff');
      }

      if (Capacitor.isNativePlatform()) {
        StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light }).catch(
          () => {}
        );
        StatusBar.setBackgroundColor({
          color: isDark ? '#090d16' : '#ffffff',
        }).catch(() => {});
      }
    };

    applyTheme();
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [settings.theme]);

  // Capture PWA beforeinstallprompt
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Load HK transit catalog (KMB/LWB + CTB + GMB)
  const fetchCatalog = useCallback((force = false) => {
    setLoadingCatalog(true);
    loadRouteCatalog(force, (partialRoutes, st) => {
      setRoutes(partialRoutes);
      setCatalogStatus(st);
    })
      .then(({ routes: finalRoutes, status }) => {
        setRoutes(finalRoutes);
        setCatalogStatus(status);
      })
      .finally(() => setLoadingCatalog(false));
  }, []);

  useEffect(() => {
    fetchCatalog(false);
  }, [fetchCatalog]);

  // Auto-refresh countdown timer
  useEffect(() => {
    setCountdown(settings.refreshIntervalSec);
    if (settings.refreshIntervalSec <= 0) return;

    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          setRefreshTick((t) => t + 1);
          return settings.refreshIntervalSec;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [settings.refreshIntervalSec]);

  const triggerManualRefresh = () => {
    setRefreshTick((t) => t + 1);
    setCountdown(settings.refreshIntervalSec);
    if (Capacitor.isNativePlatform()) {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    }
  };

  // Route selection (pushes browser history entry on mobile web so swipe-back works!)
  const handleSelectRoute = (route: UnifiedRoute, stopId?: string) => {
    if (!Capacitor.isNativePlatform() && !selectedRoute) {
      window.history.pushState({ routeId: route.id }, '');
    }
    setSelectedRoute(route);
    setSelectedStopId(stopId);
    setRecentSearches(saveRecentSearch(route.route));
  };

  const handleCloseRoute = () => {
    setSelectedRoute(null);
    setSelectedStopId(undefined);
  };

  const handleOpenFavorite = (fav: FavoriteItem) => {
    const matched = routes.find(
      (r) =>
        r.route === fav.route &&
        r.co === fav.co &&
        (fav.co === 'GMB'
          ? r.gmbRegion === fav.gmbRegion
          : r.bound === fav.bound && r.serviceType === fav.serviceType)
    );
    const routeObj: UnifiedRoute = matched
      ? {
          ...matched,
          gmbRouteId: fav.gmbRouteId ?? matched.gmbRouteId,
          gmbRouteSeq: fav.gmbRouteSeq ?? matched.gmbRouteSeq,
        }
      : {
          id: `${fav.co}|${fav.route}|${fav.bound}|${fav.serviceType}`,
          route: fav.route,
          co: fav.co,
          isJoint: fav.isJoint,
          bound: fav.bound,
          serviceType: fav.serviceType,
          origTc: fav.origTc,
          origEn: '',
          destTc: fav.destTc,
          destEn: '',
          gmbRegion: fav.gmbRegion,
          gmbRouteId: fav.gmbRouteId,
          gmbRouteSeq: fav.gmbRouteSeq,
          gmbDescriptionTc: fav.gmbDescriptionTc,
        };
    handleSelectRoute(routeObj, fav.stopId);
  };

  // Instant 1-tap Favorites CRUD
  const handleToggleFavorite = (payload: Omit<FavoriteItem, 'addedAt'>) => {
    setFavorites((prev) => {
      const exists = prev.some((f) => f.id === payload.id);
      const next = exists
        ? prev.filter((f) => f.id !== payload.id)
        : [
            {
              ...payload,
              groupId: 'default',
              addedAt: Date.now(),
            },
            ...prev,
          ];
      saveFavorites(next);
      return next;
    });
    if (Capacitor.isNativePlatform()) {
      Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
    }
  };

  const handleRemoveFavorite = (id: string) => {
    setFavorites((prev) => {
      const next = prev.filter((f) => f.id !== id);
      saveFavorites(next);
      return next;
    });
  };

  const handleMoveFavorite = (id: string, dir: 'up' | 'down') => {
    setFavorites((prev) => {
      const idx = prev.findIndex((f) => f.id === id);
      if (idx < 0) return prev;
      const target = dir === 'up' ? idx - 1 : idx + 1;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      saveFavorites(copy);
      return copy;
    });
  };

  const handleUpdateSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  };

  const handleGoSearch = (prefill?: string) => {
    if (prefill !== undefined) setSearchQuery(prefill);
    setTab('search');
    if (!layout.isExpanded) setSelectedRoute(null);
  };

  const handleInstallPwa = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  };

  const handleApplyPwaUpdate = () => {
    updateSwRef.current?.(true);
  };

  const toggleQuickTheme = () => {
    const isDarkNow = document.documentElement.classList.contains('dark');
    handleUpdateSettings({ ...settings, theme: isDarkNow ? 'light' : 'dark' });
  };

  const showDualPane = layout.isExpanded && tab !== 'settings';
  const showWideFullDetail = showDualPane && selectedRoute !== null && wideDetailFull;
  const showSplitDetail = showDualPane && selectedRoute !== null && !wideDetailFull;
  const showMobileDetail = !layout.isExpanded && selectedRoute !== null;
  const showApkUpdateBanner =
    Boolean(updateInfo?.hasUpdate) && !dismissedUpdateBanner;

  const renderMainTabContent = () => {
    switch (tab) {
      case 'favorites':
        return (
          <FavoritesView
            favorites={favorites}
            settings={settings}
            refreshTick={refreshTick}
            isWideGrid={layout.isExpanded && !showSplitDetail}
            onOpenFavorite={handleOpenFavorite}
            onRemoveFavorite={handleRemoveFavorite}
            onMoveFavorite={handleMoveFavorite}
            onGoSearch={handleGoSearch}
          />
        );
      case 'search':
        return (
          <SearchView
            routes={routes}
            catalogStatus={catalogStatus}
            loadingCatalog={loadingCatalog}
            query={searchQuery}
            filter={searchFilter}
            recentSearches={recentSearches}
            selectedRouteId={selectedRoute?.id}
            onQueryChange={setSearchQuery}
            onFilterChange={setSearchFilter}
            onSelectRoute={(r) => handleSelectRoute(r)}
          />
        );
      case 'planner':
        return (
          <PlannerView
            allRoutes={routes}
            sharedText={sharedText}
            onClearSharedText={() => setSharedText('')}
            onOpenRoute={(r, stopId) => handleSelectRoute(r, stopId)}
          />
        );
      case 'nearby':
        return (
          <NearbyView
            allRoutes={routes}
            settings={settings}
            refreshTick={refreshTick}
            onOpenRouteAtStop={(r, stopId) => handleSelectRoute(r, stopId)}
          />
        );
      case 'settings':
        return (
          <SettingsView
            settings={settings}
            catalogStatus={catalogStatus}
            layoutInfo={layout}
            canInstallPwa={Boolean(deferredPrompt)}
            updateInfo={updateInfo}
            checkingUpdate={checkingUpdate}
            pwaUpdateReady={pwaUpdateReady}
            onOpenGuide={() => {
              setIsFirstVisitGuide(false);
              setGuideOpen(true);
            }}
            onOpenUpdateModal={() => setUpdateModalOpen(true)}
            onCheckUpdate={() => handleCheckUpdate(false)}
            onApplyPwaUpdate={handleApplyPwaUpdate}
            onInstallPwa={handleInstallPwa}
            onUpdateSettings={handleUpdateSettings}
            onForceRefreshCatalog={() => fetchCatalog(true)}
            onRestoreBackup={(data) => {
              setFavorites(data.favorites);
              setSettings(data.settings);
            }}
          />
        );
    }
  };

  const tabTitles: Record<TabId, string> = {
    favorites: '常用車站',
    search: '搜尋路線',
    planner: '點到點規劃',
    nearby: '附近車站',
    settings: '設定與更新',
  };

  return (
    <div className="h-full w-full flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* ======================================================
          LEFT NAVIGATION RAIL (Z Fold 6 Unfolded / Tablet / PC)
         ====================================================== */}
      {layout.isExpanded && (
        <aside className="w-[76px] shrink-0 flex flex-col items-center justify-between py-4 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 safe-top safe-bottom">
          <div className="flex flex-col items-center gap-3 w-full">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-red-600 via-amber-500 to-emerald-600 p-[2px] shadow-md">
              <div className="w-full h-full rounded-[14px] bg-slate-950 flex items-center justify-center">
                <Bus className="w-5 h-5 text-amber-400" />
              </div>
            </div>

            <nav className="flex flex-col items-center gap-1 w-full px-2">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    onClick={() => setTab(id)}
                    className={`w-full py-2 rounded-2xl flex flex-col items-center gap-1 transition ${
                      active
                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 font-bold'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-[11px]">{label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex flex-col items-center gap-2">
            <button
              onClick={() => {
                setIsFirstVisitGuide(false);
                setGuideOpen(true);
              }}
              className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center hover:text-amber-500 transition"
              title="使用說明與下載 APK"
            >
              <BookOpen className="w-4 h-4" />
            </button>
            <button
              onClick={triggerManualRefresh}
              className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-amber-500 flex flex-col items-center justify-center active:scale-95 transition"
              title="立即刷新到站時間"
            >
              <RefreshCw className="w-4 h-4" />
              {settings.refreshIntervalSec > 0 && (
                <span className="text-[10px] font-mono tabular-nums text-amber-600 dark:text-amber-400 leading-none mt-0.5">
                  {countdown}s
                </span>
              )}
            </button>
            <button
              onClick={toggleQuickTheme}
              className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center hover:text-amber-500 transition"
              title="切換深淺色主題"
            >
              {settings.theme === 'light' ? (
                <Moon className="w-4 h-4" />
              ) : (
                <Sun className="w-4 h-4" />
              )}
            </button>
          </div>
        </aside>
      )}

      {/* ======================================================
          MAIN CONTENT AREA
         ====================================================== */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Top App Bar */}
        {!showMobileDetail && !showWideFullDetail && (
          <header className="shrink-0 safe-top bg-white/90 dark:bg-slate-900/90 backdrop-blur border-b border-slate-200 dark:border-slate-800">
            <div className="h-13 px-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {!layout.isExpanded && (
                  <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-red-600 via-amber-500 to-emerald-600 flex items-center justify-center shrink-0">
                    <Bus className="w-4 h-4 text-white" />
                  </div>
                )}
                <h1 className="font-extrabold text-base tracking-tight truncate">
                  {tabTitles[tab]}
                </h1>
              </div>

              <div className="flex items-center gap-1.5">
                {!layout.isExpanded && (
                  <>
                    <button
                      onClick={() => {
                        setIsFirstVisitGuide(false);
                        setGuideOpen(true);
                      }}
                      className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      aria-label="使用說明"
                      title="使用說明與安裝教學"
                    >
                      <BookOpen className="w-4 h-4" />
                    </button>
                    <button
                      onClick={triggerManualRefresh}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 active:scale-95 transition tabular-nums"
                      title="刷新班次"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-amber-500" />
                      <span>
                        {settings.refreshIntervalSec > 0
                          ? `${countdown}s`
                          : '刷新'}
                      </span>
                    </button>
                    <button
                      onClick={toggleQuickTheme}
                      className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      aria-label="切換主題"
                    >
                      {settings.theme === 'light' ? (
                        <Moon className="w-4 h-4" />
                      ) : (
                        <Sun className="w-4 h-4" />
                      )}
                    </button>
                  </>
                )}
                {showSplitDetail && (
                  <button
                    onClick={handleCloseRoute}
                    className="text-xs px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-amber-500 font-semibold transition"
                  >
                    收起右側路線
                  </button>
                )}
              </div>
            </div>

            {/* Auto-Update Banner (PWA Service Worker or GitHub Release APK) */}
            {pwaUpdateReady && (
              <div className="px-4 py-2 bg-emerald-600 text-white text-xs font-bold flex items-center justify-between gap-2">
                <span>網頁版已有新版本可用！</span>
                <button
                  onClick={handleApplyPwaUpdate}
                  className="px-2.5 py-1 rounded-lg bg-white text-emerald-700 font-extrabold shrink-0"
                >
                  立即更新
                </button>
              </div>
            )}

            {showApkUpdateBanner && updateInfo && (
              <div className="px-4 py-2 bg-amber-500 text-slate-950 text-xs font-bold flex items-center justify-between gap-2">
                <span className="truncate">
                  新版本 v{updateInfo.latestVersion} 已發布！
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => setUpdateModalOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950 text-amber-400 font-bold"
                  >
                    <Download className="w-3 h-3" />
                    {Capacitor.isNativePlatform() ? 'App 內更新' : '下載更新'}
                  </button>
                  <button
                    onClick={() => setDismissedUpdateBanner(true)}
                    className="p-1 rounded hover:bg-black/10"
                    aria-label="關閉更新提示"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </header>
        )}

        {/* Body (Keep tab view mounted underneath so Planner/Nearby/Search never reset on Back!) */}
        <main
          ref={mainContainerRef}
          className={`flex-1 flex min-h-0 overflow-hidden relative ${
            draggingSplit ? 'select-none' : ''
          }`}
        >
          {showDualPane ? (
            <>
              <div
                style={
                  showSplitDetail
                    ? { width: `${splitLeftPct}%` }
                    : undefined
                }
                className={`h-full min-h-0 ${
                  showWideFullDetail
                    ? 'hidden'
                    : showSplitDetail
                      ? 'shrink-0'
                      : 'flex-1'
                }`}
              >
                {renderMainTabContent()}
              </div>

              {/* Touch-Friendly Resizable Divider Handle in Split Mode */}
              {showSplitDetail && (
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="左右拖拉調整闊度"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    setDraggingSplit(true);
                  }}
                  className={`w-3 shrink-0 cursor-col-resize touch-none flex items-center justify-center group transition ${
                    draggingSplit
                      ? 'bg-amber-500/25'
                      : 'bg-slate-200/70 dark:bg-slate-800/90 hover:bg-amber-500/20'
                  }`}
                >
                  <div
                    className={`w-1 h-12 rounded-full transition ${
                      draggingSplit
                        ? 'bg-amber-500 h-20'
                        : 'bg-slate-400/70 dark:bg-slate-600 group-hover:bg-amber-500'
                    }`}
                  />
                </div>
              )}

              {(showSplitDetail || showWideFullDetail) && selectedRoute && (
                <div
                  className={`flex-1 h-full min-w-0 min-h-0 ${
                    showWideFullDetail ? 'safe-top' : ''
                  }`}
                >
                  <RouteDetailView
                    route={selectedRoute}
                    allRoutes={routes}
                    initialStopId={selectedStopId}
                    favorites={favorites}
                    settings={settings}
                    refreshTick={refreshTick}
                    showBackButton={showWideFullDetail}
                    canToggleSplit={true}
                    isFullWidthDetail={showWideFullDetail}
                    onToggleFullWidthDetail={toggleWideDetailFull}
                    onBack={handleCloseRoute}
                    onSelectRoute={(r) => handleSelectRoute(r)}
                    onToggleFavorite={handleToggleFavorite}
                  />
                </div>
              )}
            </>
          ) : (
            <>
              <div
                className={`w-full h-full min-h-0 ${
                  showMobileDetail ? 'hidden' : 'block'
                }`}
              >
                {renderMainTabContent()}
              </div>
              {showMobileDetail && selectedRoute && (
                <div className="w-full h-full safe-top">
                  <RouteDetailView
                    route={selectedRoute}
                    allRoutes={routes}
                    initialStopId={selectedStopId}
                    favorites={favorites}
                    settings={settings}
                    refreshTick={refreshTick}
                    showBackButton={true}
                    onBack={handleCloseRoute}
                    onSelectRoute={(r) => handleSelectRoute(r)}
                    onToggleFavorite={handleToggleFavorite}
                  />
                </div>
              )}
            </>
          )}
        </main>

        {/* Bottom Tab Bar (Cover Screen / Compact Mobile) */}
        {!layout.isExpanded && !showMobileDetail && (
          <nav className="shrink-0 safe-bottom bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800">
            <div className="grid grid-cols-5 h-15">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    onClick={() => setTab(id)}
                    className={`flex flex-col items-center justify-center gap-0.5 transition ${
                      active
                        ? 'text-amber-600 dark:text-amber-400 font-bold'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-[10px]">{label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </div>

      {/* Onboarding & Usage Guide Modal */}
      <GuideModal
        open={guideOpen}
        isFirstVisit={isFirstVisitGuide}
        latestApkUrl={updateInfo?.apkDownloadUrl}
        canInstallPwa={Boolean(deferredPrompt)}
        onInstallPwa={handleInstallPwa}
        onClose={handleCloseGuide}
      />

      {/* Native In-App APK Update & Installer Modal */}
      <UpdateModal
        open={updateModalOpen}
        updateInfo={updateInfo}
        onClose={() => setUpdateModalOpen(false)}
      />

      {/* Android Double-Back Exit Toast */}
      {exitToast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-slate-900/95 dark:bg-slate-100 text-white dark:text-slate-950 text-xs font-bold shadow-xl">
          再按一次返回鍵退出程式
        </div>
      )}
    </div>
  );
}
