import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crown,
  FolderDown,
  Gift as GiftIcon,
  Globe,
  KeyRound,
  Layers,
  LayoutDashboard,
  Menu,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import type {User} from 'firebase/auth';
import {lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AuthFormView} from './components/auth/AuthFormView';
import {HeroSection} from './components/HeroSection';
import {OfflineIndicator} from './components/OfflineIndicator';
import {PhoneLightboxModal} from './components/PhoneLightboxModal';
import {PortraitGiftCard} from './components/PortraitGiftCard';
import {PWAInstallButton} from './components/PWAInstallButton';
import {ShowcaseSidebar} from './components/ShowcaseSidebar';
import {ToastContainer} from './components/ToastContainer';
import {VisualPicksCarousel} from './components/VisualPicksCarousel';
import {prewarmEmbeddedCoverShards} from './data/embeddedCovers';
import {
  auth,
  checkIsFirebaseAdmin,
  isFirebaseAdminUser,
  onFirebaseAuthStateChanged,
} from './firebase';
import {upsertUserProfileInFirestore} from './services/firebaseSync';

const EffectsStudioPage = lazy(() =>
  import('./components/EffectsStudioPage').then((m) => ({default: m.EffectsStudioPage})),
);
const FoldersMenuModal = lazy(() =>
  import('./components/FoldersMenuModal').then((m) => ({default: m.FoldersMenuModal})),
);
const GiftBoxDrawer = lazy(() =>
  import('./components/GiftBoxDrawer').then((m) => ({default: m.GiftBoxDrawer})),
);
const IdSearchDownloadModal = lazy(() =>
  import('./components/IdSearchDownloadModal').then((m) => ({default: m.IdSearchDownloadModal})),
);
const DevDashboard = lazy(() =>
  import('./components/DevDashboard').then((m) => ({default: m.DevDashboard})),
);
const UploadModal = lazy(() =>
  import('./components/UploadModal').then((m) => ({default: m.UploadModal})),
);
const ConfirmDeleteModal = lazy(() =>
  import('./components/ConfirmDeleteModal').then((m) => ({default: m.ConfirmDeleteModal})),
);
const ActivationGateModal = lazy(() =>
  import('./components/studio/ActivationModals').then((m) => ({default: m.ActivationGateModal})),
);
import type {
  AppLanguage,
  DurationFilter,
  Gift,
  LibraryData,
  SizeFilter,
  SortOption,
  ToastMessage,
} from './types/gift';
import {
  atomicDeleteAllGifts,
  createCategory,
  createFolderLink,
  deleteCategory,
  deleteFolderLink,
  deleteGift,
  fetchLibrary,
  getCachedOrEmbeddedLibrary,
  getEmbeddedLibrarySync,
  importBackupJson,
  mergeAllGiftsToCode,
  mergeGiftToCode,
  renameCategory,
  unmergeGiftFromCode,
  updateFolderLink,
  updateGift,
} from './utils/api';
import {probeBackendDownloadSupport} from './utils/download';
import {
  getPreferredPlayUrl,
  prewarmInitialGiftsInBackground,
  probeStreamProxySupport,
} from './utils/phoneCache';
import {
  clearInMemoryAdminToken,
  fetchStudioActivationStatus,
  isInMemoryAdminAuthenticated,
  loginStudioAdminWithFirebaseToken,
  redeemStudioActivationCode,
  restoreUserSubscriptionFromFirestore,
  type StudioLicenseState,
} from './utils/studioActivationClient';
import {
  pauseOtherWarmVideos,
  preconnectUrlOrigin,
  setUrgentPlaybackLock,
} from './utils/videoSpeedManager';

const ITEMS_PER_PAGE = 24;
const GIFT_BOX_STORAGE_KEY = 'ahmed_gift_box_ids_v1';
const IS_VITE_DEV =
  typeof import.meta.env !== 'undefined' ? Boolean(import.meta.env.DEV) : false;
const IS_PUBLISHED_HOST =
  typeof window !== 'undefined' &&
  window.location.hostname.toLowerCase().startsWith('ais-pre-');
const IS_PUBLISHED_RUNTIME = !IS_VITE_DEV || IS_PUBLISHED_HOST;

export default function App() {
  const [library, setLibrary] = useState<LibraryData | null>(() => getEmbeddedLibrarySync());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Language & Direction
  const [lang, setLang] = useState<AppLanguage>('ar');
  const isAr = lang === 'ar';

  // View State (Dev Dashboard is strictly gated by canShowDashboard)
  const [activeView, setActiveView] = useState<'showcase' | 'dashboard' | 'effects-studio'>('showcase');
  const [simulatePublished, setSimulatePublished] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Filters & Pagination
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sizeFilter, setSizeFilter] = useState<SizeFilter>('all');
  const [durationFilter, setDurationFilter] = useState<DurationFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [currentPage, setCurrentPage] = useState(1);

  // Gift Box (صندوق الهدايا) persistent selection
  const [boxIds, setBoxIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(GIFT_BOX_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [giftBoxOpen, setGiftBoxOpen] = useState(false);
  const [idSearchOpen, setIdSearchOpen] = useState(false);
  const [foldersModalOpen, setFoldersModalOpen] = useState(false);
  const [dashboardTab, setDashboardTab] = useState<
    'gifts' | 'categories' | 'links' | 'folders' | 'manifest' | 'codes' | 'users'
  >('gifts');
  const [studioLicenseVersion, setStudioLicenseVersion] = useState(0);
  const [studioLicense, setStudioLicense] = useState<StudioLicenseState>({
    checked: false,
    activated: false,
    permanent: false,
    expiresAt: null,
    licenseToken: null,
  });
  const [activationModalOpen, setActivationModalOpen] = useState(false);
  const [pendingCodeFromUrl, setPendingCodeFromUrl] = useState('');

  // Phone Lightbox Carousel State
  const [lightboxList, setLightboxList] = useState<Gift[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  // Dev-Only Modals & Actions State
  const [uploadOpen, setUploadOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Gift | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [mergingIds, setMergingIds] = useState<Set<string>>(new Set());
  const [isMergingAll, setIsMergingAll] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [isFirestoreAdmin, setIsFirestoreAdmin] = useState(false);
  const [adminSessionUnlocked, setAdminSessionUnlocked] = useState<boolean>(() =>
    isInMemoryAdminAuthenticated(),
  );

  const hadFirebaseUserRef = useRef(false);

  useEffect(() => {
    const unsub = onFirebaseAuthStateChanged((user) => {
      setFirebaseUser(user);
      if (user) {
        hadFirebaseUserRef.current = true;
        void upsertUserProfileInFirestore(user).catch(() => {});
        void checkIsFirebaseAdmin(user).then(async (isAdmin) => {
          setIsFirestoreAdmin(isAdmin);
          if (isAdmin) {
            if (!isInMemoryAdminAuthenticated()) {
              const idToken = await user.getIdToken().catch(() => null);
              if (idToken) {
                await loginStudioAdminWithFirebaseToken(idToken)
                  .then(() => {
                    setAdminSessionUnlocked(true);
                  })
                  .catch(() => {});
              }
            } else {
              setAdminSessionUnlocked(true);
            }
          }
        });
        void restoreUserSubscriptionFromFirestore(user).then((restored) => {
          if (restored?.activated) {
            setStudioLicense(restored);
            setStudioLicenseVersion((v) => v + 1);
          }
        });
      } else {
        setIsFirestoreAdmin(false);
        if (hadFirebaseUserRef.current) {
          hadFirebaseUserRef.current = false;
          clearInMemoryAdminToken();
          setAdminSessionUnlocked(false);
        }
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    let active = true;
    void fetchStudioActivationStatus().then((st) => {
      if (active) setStudioLicense(st);
    });
    return () => {
      active = false;
    };
  }, [studioLicenseVersion]);

  const isAdminAuthorized =
    isFirebaseAdminUser(firebaseUser) ||
    isFirestoreAdmin ||
    (adminSessionUnlocked && isInMemoryAdminAuthenticated());

  // Dev environment check OR verified Admin authorization unlocks full Dashboard & library controls
  const isTrueDevEnv = Boolean(
    IS_VITE_DEV && !IS_PUBLISHED_HOST && library?.isDevMode,
  );
  const canShowDashboard = (isTrueDevEnv || isAdminAuthorized) && !simulatePublished;

  // Keep HTML dir & lang synced
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  // Persist Gift Box IDs
  useEffect(() => {
    try {
      localStorage.setItem(GIFT_BOX_STORAGE_KEY, JSON.stringify(boxIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [boxIds]);

  // If dev mode becomes false, ensure we never stay on dashboard view
  useEffect(() => {
    if (!canShowDashboard && activeView === 'dashboard') {
      setActiveView('showcase');
    }
  }, [canShowDashboard, activeView]);

  // Content & asset inspection guard (blocks right-click on media, drag-saving, and DevTools shortcuts)
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.closest('a'))
      ) {
        return;
      }
      e.preventDefault();
    };

    const handleDragStart = (e: DragEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'IMG' || target.tagName === 'VIDEO')) {
        e.preventDefault();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;
      const isF12 = e.key === 'F12';
      const isInspectCombo =
        ctrlOrMeta && e.shiftKey && (key === 'i' || key === 'j' || key === 'c' || key === 'k');
      const isMacInspectCombo =
        e.metaKey && e.altKey && (key === 'i' || key === 'j' || key === 'c');
      const isSourceOrSave = ctrlOrMeta && (key === 'u' || key === 's');

      if (isF12 || isInspectCombo || isMacInspectCombo || isSourceOrSave) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('dragstart', handleDragStart);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

  const notify = useCallback(
    (type: ToastMessage['type'], title: string, description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, {id, type, title, description}]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3800);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const data = await fetchLibrary();
      setLibrary(data);
      setLoadError(null);
      if (data.gifts.length > 0) {
        void probeBackendDownloadSupport(data.gifts[0].id);
        void probeStreamProxySupport(data.gifts[0].id);
        prewarmInitialGiftsInBackground(data.gifts);
      }
    } catch (err) {
      if (!library) {
        setLoadError(err instanceof Error ? err.message : 'تعذر تحميل المكتبة');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (adminSessionUnlocked) {
      void refreshLibrary();
    }
  }, [adminSessionUnlocked, refreshLibrary]);

  useEffect(() => {
    let active = true;

    const hydrateAndSync = async () => {
      try {
        const cached = await getCachedOrEmbeddedLibrary();
        if (active && cached.gifts.length > 0) {
          setLibrary(cached);
          void probeBackendDownloadSupport(cached.gifts[0].id);
          void probeStreamProxySupport(cached.gifts[0].id);
          prewarmInitialGiftsInBackground(cached.gifts);
        }
      } catch {
        // Keep embedded sync library
      }

      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        void refreshLibrary();
      }
    };

    void hydrateAndSync();

    const handleOnline = () => {
      void refreshLibrary();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      active = false;
      window.removeEventListener('online', handleOnline);
    };
  }, [refreshLibrary]);

  // Auto-redeem ?code= or ?activate= URL query link cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const codeParam = (params.get('code') || params.get('activate') || '').trim().toUpperCase();
    if (!codeParam) return;

    params.delete('code');
    params.delete('activate');
    const remaining = params.toString();
    const cleanUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);

    if (!auth.currentUser) {
      setPendingCodeFromUrl(codeParam);
      setActivationModalOpen(true);
      return;
    }

    setActiveView('effects-studio');
    void redeemStudioActivationCode(codeParam, auth.currentUser)
      .then((res) => {
        setStudioLicense(res);
        setStudioLicenseVersion((v) => v + 1);
        notify(
          'success',
          isAr ? 'تم تفعيل كود الستوديو تلقائياً!' : 'Studio Activated Automatically!',
          res.permanent
            ? isAr
              ? 'تم تفعيل التحويل والتصدير بشكل دائم على حسابك.'
              : 'Permanent conversion & export unlocked.'
            : isAr
              ? 'تم تفعيل الاشتراك لمدة 30 يوماً.'
              : '30-day conversion access unlocked.',
        );
      })
      .catch((err) => {
        setPendingCodeFromUrl(codeParam);
        setActivationModalOpen(true);
        notify(
          'error',
          isAr ? 'تعذر تفعيل الكود من الرابط' : 'Failed to activate code from link',
          err instanceof Error ? err.message : undefined,
        );
      });
  }, [isAr, notify]);

  useEffect(() => {
    if (!library) return;
    if (library.cdnBaseUrl) {
      preconnectUrlOrigin(library.cdnBaseUrl);
    }
    for (const folder of library.folders ?? []) {
      preconnectUrlOrigin(folder.url);
      if (folder.previewUrl) preconnectUrlOrigin(folder.previewUrl);
    }
  }, [library]);

  const categories = library?.categories ?? [];
  const gifts = library?.gifts ?? [];
  const manifest = library?.manifest ?? [];
  const folders = library?.folders ?? [];

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) {
      map.set(cat.id, isAr ? cat.name : cat.nameEn || cat.name);
    }
    return map;
  }, [categories, isAr]);

  const boxIdSet = useMemo(() => new Set(boxIds), [boxIds]);

  const selectedBoxGifts = useMemo(() => {
    const byId = new Map(gifts.map((g) => [g.id, g]));
    return boxIds.map((id) => byId.get(id)).filter((g): g is Gift => Boolean(g));
  }, [gifts, boxIds]);

  const toggleGiftInBox = useCallback(
    (gift: Gift) => {
      setBoxIds((prev) => {
        const exists = prev.includes(gift.id);
        if (exists) {
          return prev.filter((id) => id !== gift.id);
        }
        return [gift.id, ...prev];
      });
    },
    [],
  );

  const filteredGifts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const list = gifts.filter((gift) => {
      if (selectedCategoryId !== 'all' && gift.categoryId !== selectedCategoryId) return false;

      if (sizeFilter === 'small' && gift.size >= 2 * 1024 * 1024) return false;
      if (sizeFilter === 'medium' && (gift.size < 2 * 1024 * 1024 || gift.size > 10 * 1024 * 1024))
        return false;
      if (sizeFilter === 'large' && gift.size <= 10 * 1024 * 1024) return false;

      if (durationFilter === 'short' && gift.duration > 5) return false;
      if (durationFilter === 'medium' && (gift.duration <= 5 || gift.duration > 15)) return false;
      if (durationFilter === 'long' && gift.duration <= 15) return false;

      if (q) {
        const catName = (categoryMap.get(gift.categoryId) || '').toLowerCase();
        const matches =
          gift.id.toLowerCase().includes(q) ||
          gift.name.toLowerCase().includes(q) ||
          catName.includes(q);
        if (!matches) return false;
      }

      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'oldest':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'name_asc':
          return a.name.localeCompare(b.name, isAr ? 'ar' : 'en');
        case 'name_desc':
          return b.name.localeCompare(a.name, isAr ? 'ar' : 'en');
        case 'size_desc':
          return b.size - a.size;
        case 'duration_desc':
          return b.duration - a.duration;
        case 'newest':
        default:
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
    });

    return sorted;
  }, [gifts, selectedCategoryId, searchQuery, sizeFilter, durationFilter, sortBy, categoryMap, isAr]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCategoryId, searchQuery, sizeFilter, durationFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredGifts.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * ITEMS_PER_PAGE;
  const pageGifts = filteredGifts.slice(startIdx, startIdx + ITEMS_PER_PAGE);

  useEffect(() => {
    if (pageGifts.length > 0) {
      prewarmEmbeddedCoverShards(pageGifts.map((g) => g.id));
    }
  }, [safePage, selectedCategoryId, searchQuery, sortBy, sizeFilter, durationFilter, gifts.length]);

  const openLightboxForGift = (gift: Gift, sourceList?: Gift[]) => {
    const playUrl = getPreferredPlayUrl(gift);
    setUrgentPlaybackLock(true);
    pauseOtherWarmVideos(playUrl);
    preconnectUrlOrigin(playUrl);
    const pool = sourceList && sourceList.length > 0 ? sourceList : filteredGifts.length > 0 ? filteredGifts : gifts;
    const idx = pool.findIndex((g) => g.id === gift.id);
    if (idx !== -1) {
      setLightboxList(pool);
      setLightboxIndex(idx);
    } else {
      setLightboxList([gift]);
      setLightboxIndex(0);
    }
  };

  // Smooth scroll helpers
  const scrollToSection = (id: string) => {
    if (activeView !== 'showcase') {
      setActiveView('showcase');
      window.setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({behavior: 'smooth'});
      }, 60);
    } else {
      document.getElementById(id)?.scrollIntoView({behavior: 'smooth'});
    }
  };

  // Dev Admin Handlers
  const handleAddCategory = async (name: string, nameEn?: string) => {
    try {
      const res = await createCategory(name, nameEn);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إضافة التصنيف');
    }
  };

  const handleRenameCategory = async (id: string, name: string, nameEn?: string) => {
    try {
      const res = await renameCategory(id, name, nameEn);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تعديل التصنيف');
    }
  };

  const handleDeleteCategory = async (id: string) => {
    try {
      const res = await deleteCategory(id);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حذف التصنيف');
    }
  };

  const handleUpdateGift = async (
    id: string,
    payload: {name?: string; categoryId?: string; featured?: boolean; coverTime?: number | null},
  ) => {
    try {
      const res = await updateGift(id, payload);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحديث بيانات الهدية');
    }
  };

  const handleConfirmDelete = async (gift: Gift) => {
    setIsDeleting(true);
    try {
      const res = await deleteGift(gift.id);
      setDeleteTarget(null);
      setBoxIds((prev) => prev.filter((id) => id !== gift.id));
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حذف الهدية');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleAtomicDeleteAll = async () => {
    try {
      const res = await atomicDeleteAllGifts();
      setBoxIds([]);
      setLightboxIndex(null);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تنفيذ الحذف الذري');
    }
  };

  const handleMergeGift = async (gift: Gift) => {
    setMergingIds((prev) => new Set(prev).add(gift.id));
    try {
      const res = await mergeGiftToCode(gift.id);
      await refreshLibrary();
      notify(
        'success',
        `تم دمج ${gift.id} داخل الكود بنجاح`,
        `تم نسخ الفيديو إلى ${res.entry.file}`,
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'فشل دمج الهدية');
    } finally {
      setMergingIds((prev) => {
        const next = new Set(prev);
        next.delete(gift.id);
        return next;
      });
    }
  };

  const handleUnmergeGift = async (gift: Gift) => {
    setMergingIds((prev) => new Set(prev).add(gift.id));
    try {
      const res = await unmergeGiftFromCode(gift.id);
      await refreshLibrary();
      notify('info', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر فك الدمج');
    } finally {
      setMergingIds((prev) => {
        const next = new Set(prev);
        next.delete(gift.id);
        return next;
      });
    }
  };

  const handleMergeAll = async (ids?: string[]) => {
    if (isMergingAll) return;
    setIsMergingAll(true);
    try {
      const res = await mergeAllGiftsToCode(ids);
      await refreshLibrary();
      notify(res.mergedCount > 0 ? 'success' : 'info', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر دمج الهدايا');
    } finally {
      setIsMergingAll(false);
    }
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await importBackupJson(parsed);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify(
        'error',
        'فشل استيراد النسخة الاحتياطية',
        err instanceof Error ? err.message : 'تأكد من صحة ملف JSON',
      );
    }
  };

  const handleAddFolder = async (payload: {
    title: string;
    url: string;
    previewUrl?: string;
    description?: string;
  }) => {
    try {
      const res = await createFolderLink(payload);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إضافة الفولدر');
    }
  };

  const handleUpdateFolder = async (
    id: string,
    payload: {
      title?: string;
      url?: string;
      previewUrl?: string;
      description?: string;
    },
  ) => {
    try {
      const res = await updateFolderLink(id, payload);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تعديل الفولدر');
    }
  };

  const handleDeleteFolder = async (id: string) => {
    try {
      const res = await deleteFolderLink(id);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حذف الفولدر');
    }
  };

  // Pagination numbers array (matching 1, 2, 3 ... N in video 00:05)
  const paginationPages = useMemo(() => {
    const pages: (number | 'ellipsis')[] = [];
    if (totalPages <= 6) {
      for (let i = 1; i <= totalPages; i += 1) pages.push(i);
    } else {
      pages.push(1);
      if (safePage > 3) pages.push('ellipsis');
      for (let i = Math.max(2, safePage - 1); i <= Math.min(totalPages - 1, safePage + 1); i += 1) {
        pages.push(i);
      }
      if (safePage < totalPages - 2) pages.push('ellipsis');
      pages.push(totalPages);
    }
    return pages;
  }, [totalPages, safePage]);

  const activeCategoryLabel =
    selectedCategoryId === 'all'
      ? isAr
        ? 'كل الهدايا'
        : 'All effects'
      : categoryMap.get(selectedCategoryId) || (isAr ? 'كل الهدايا' : 'All effects');

  const openEffectsStudio = useCallback(() => {
    setActiveView('effects-studio');
    window.scrollTo({top: 0, behavior: 'smooth'});
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-[#05080F] text-[#F1F5F9] overflow-x-clip">
      {/* Top Navigation Bar (hidden during full-page Effects Studio mode) */}
      {activeView !== 'effects-studio' && (
      <header className="sticky top-0 z-30 bg-[#070B14]/92 backdrop-blur-md border-b border-white/[0.06]">
        <div className="min-h-12 sm:h-16 px-2.5 sm:px-6 py-1.5 sm:py-0 flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5 sm:gap-6">
          {/* Zone 1: Brand Logo + Mobile Sidebar Button */}
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 shrink-0">
            {activeView === 'showcase' && (
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(true)}
                className="lg:hidden p-1.5 sm:p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/[0.06] cursor-pointer shrink-0"
                aria-label={isAr ? 'فتح التصنيفات' : 'Open categories'}
              >
                <Menu className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setActiveView('showcase');
                window.scrollTo({top: 0, behavior: 'smooth'});
              }}
              className="inline-flex items-center gap-1.5 sm:gap-2.5 whitespace-nowrap shrink-0 cursor-pointer focus:outline-none"
            >
              <span className="w-6 h-6 sm:w-8 sm:h-8 rounded-md sm:rounded-lg accent-gradient-bg text-[#04120F] flex items-center justify-center shadow-[0_0_20px_rgba(45,212,191,0.3)] shrink-0">
                <Crown className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.4]" />
              </span>
              <span className="font-brand text-xs sm:text-lg font-extrabold tracking-wide text-white">
                AHMED <span className="text-[#2DD4BF]">EFFECTS</span>
              </span>
            </button>
          </div>

          {/* Zone 2: Clean Single-Line Nav Links (Desktop & Tablet) */}
          <nav className="hidden md:flex items-center gap-7 text-xs sm:text-[13px] font-medium text-slate-300">
            <button
              type="button"
              onClick={() => scrollToSection('visual-picks')}
              className="hover:text-[#5EEAD4] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAr ? 'المختارات المميزة' : 'Visual picks'}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('gallery')}
              className="hover:text-[#5EEAD4] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAr ? 'المعرض' : 'Gallery'}
            </button>
            <button
              type="button"
              onClick={openEffectsStudio}
              className="inline-flex items-center gap-1.5 text-[#5EEAD4] hover:text-white font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{isAr ? 'عارض الصيغ' : 'Effects Studio'}</span>
            </button>

            {/* Control Panel link — available in Dev mode and whenever signed in as Manager/Admin */}
            {canShowDashboard && (
              <button
                type="button"
                onClick={() =>
                  setActiveView((v) => (v === 'dashboard' ? 'showcase' : 'dashboard'))
                }
                className={`inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeView === 'dashboard'
                    ? 'text-[#2DD4BF] font-bold'
                    : 'text-[#5EEAD4]/85 hover:text-[#5EEAD4]'
                }`}
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span>{isAr ? 'لوحة التحكم' : 'Dashboard'}</span>
              </button>
            )}
          </nav>

          {/* Zone 3: ID Search & Download + Language Toggle + Gift Box Trigger */}
          <div className="flex flex-wrap items-center justify-end gap-1 sm:gap-2.5 shrink-0 max-w-full">
            {canShowDashboard && (
              <button
                type="button"
                onClick={() =>
                  setActiveView((v) => (v === 'dashboard' ? 'showcase' : 'dashboard'))
                }
                className="md:hidden h-7 sm:h-9 px-1.5 sm:px-2.5 rounded-lg bg-[#2DD4BF]/12 border border-[#2DD4BF]/35 text-[#5EEAD4] text-[10px] sm:text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <LayoutDashboard className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                <span>{isAr ? 'لوحة التحكم' : 'Admin'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setActivationModalOpen(true)}
              className={`h-7 sm:h-9 px-2 sm:px-3 rounded-lg border inline-flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                studioLicense.activated
                  ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-300'
                  : 'bg-amber-500/12 hover:bg-amber-500/22 border-amber-500/35 text-amber-200'
              }`}
              title={
                studioLicense.activated
                  ? isAr
                    ? 'اشتراكك مفعّل — عرض التفاصيل'
                    : 'Active Subscription'
                  : isAr
                    ? 'تسجيل الدخول أو تفعيل الاشتراك بالكود'
                    : 'Sign In or Activate Subscription Code'
              }
            >
              {studioLicense.activated ? (
                <CheckCircle2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <KeyRound className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-400 shrink-0" />
              )}
              <span className="text-[10px] sm:text-xs font-semibold">
                {studioLicense.activated
                  ? isAr
                    ? 'مفعّل'
                    : 'Active'
                  : firebaseUser
                    ? isAr
                      ? 'تفعيل الكود'
                      : 'Activate'
                    : isAr
                      ? 'دخول / تفعيل'
                      : 'Sign In'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIdSearchOpen(true)}
              className="h-7 sm:h-9 px-2 sm:px-3 rounded-lg bg-[#2DD4BF]/12 hover:bg-[#2DD4BF]/22 border border-[#2DD4BF]/35 hover:border-[#2DD4BF]/60 text-[#5EEAD4] inline-flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              aria-label={isAr ? 'بحث بالآيديهات وتنزيل الفيديوهات' : 'Search by IDs & Download'}
              title={isAr ? 'بحث بالآيديهات وتنزيل الفيديوهات' : 'Search by IDs & Download'}
            >
              <Search className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span className="text-[10px] sm:text-xs font-semibold">
                <span className="sm:hidden">{isAr ? 'بحث ID' : 'IDs'}</span>
                <span className="hidden sm:inline">
                  {isAr ? 'بحث بالـ ID وتنزيل' : 'ID Search & Save'}
                </span>
              </span>
            </button>

            <PWAInstallButton lang={lang} />

            <button
              type="button"
              onClick={() => setLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
              className="h-7 sm:h-9 px-1.5 sm:px-3 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[10px] sm:text-xs font-semibold text-slate-200 inline-flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              title={isAr ? 'Switch to English' : 'التبديل للعربية'}
            >
              <Globe className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#2DD4BF]" />
              <span className="font-code">{isAr ? 'EN' : 'AR'}</span>
            </button>

            {/* Gift Box Icon Button (صندوق الهدايا) */}
            <button
              type="button"
              onClick={() => setGiftBoxOpen(true)}
              className="relative h-7 sm:h-9 px-2 sm:px-3 rounded-lg bg-white/[0.05] hover:bg-[#2DD4BF]/15 border border-white/[0.1] hover:border-[#2DD4BF]/45 text-white inline-flex items-center gap-1 sm:gap-2 transition-colors whitespace-nowrap cursor-pointer"
              aria-label={isAr ? 'فتح صندوق الهدايا' : 'Open Gift Box'}
            >
              <GiftIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#2DD4BF]" />
              <span className="text-[10px] sm:text-xs font-semibold">
                {isAr ? 'صندوق الهدايا' : 'Gift Box'}
              </span>
              {selectedBoxGifts.length > 0 && (
                <span className="font-code text-[10px] sm:text-[11px] font-bold px-1 sm:px-1.5 py-0.5 rounded-md accent-gradient-bg text-[#04120F] tabular-nums leading-none">
                  {selectedBoxGifts.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Mobile Quick Nav Strip matching the Desktop header links */}
        {activeView === 'showcase' && (
          <nav className="md:hidden h-8 px-3 border-t border-white/[0.05] bg-[#060A13]/95 flex items-center justify-center gap-6 text-[11px] font-medium text-slate-300">
            <button
              type="button"
              onClick={() => scrollToSection('visual-picks')}
              className="hover:text-[#5EEAD4] transition-colors whitespace-nowrap cursor-pointer"
            >
              {isAr ? 'المختارات المميزة' : 'Visual picks'}
            </button>
            <span className="text-slate-700" aria-hidden="true">
              ·
            </span>
            <button
              type="button"
              onClick={() => scrollToSection('gallery')}
              className="hover:text-[#5EEAD4] transition-colors whitespace-nowrap cursor-pointer"
            >
              {isAr ? 'المعرض' : 'Gallery'}
            </button>
            <span className="text-slate-700" aria-hidden="true">
              ·
            </span>
            <button
              type="button"
              onClick={openEffectsStudio}
              className="text-[#5EEAD4] font-semibold hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              {isAr ? 'عارض الصيغ' : 'Effects Studio'}
            </button>
          </nav>
        )}
      </header>
      )}

      {/* Main Content */}
      {activeView === 'effects-studio' ? (
        <main className="flex-1 flex flex-col">
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center p-10 text-xs text-slate-400">
                {isAr ? 'جاري فتح عارض الصيغ...' : 'Loading Effects Studio...'}
              </div>
            }
          >
            <EffectsStudioPage
              lang={lang}
              libraryGifts={gifts}
              isDevMode={canShowDashboard}
              licenseVersion={studioLicenseVersion}
              onBackToShowcase={() => {
                setActiveView('showcase');
                window.scrollTo({top: 0});
              }}
              onNotify={notify}
            />
          </Suspense>
        </main>
      ) : loading ? (
        <div className="flex-1 flex items-center justify-center p-10">
          <div className="space-y-4 w-full max-w-5xl">
            <div className="h-64 rounded-2xl bg-[#0A101B] animate-pulse" />
            <div className="grid grid-cols-4 md:grid-cols-6 gap-2 sm:gap-4">
              {Array.from({length: 8}).map((_, i) => (
                <div
                  key={i}
                  className="aspect-[9/14] rounded-xl bg-[#0A101B] animate-pulse"
                />
              ))}
            </div>
          </div>
        </div>
      ) : loadError ? (
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="max-w-md w-full rounded-2xl border border-rose-500/30 bg-rose-500/10 p-8 text-center space-y-3">
            <p className="text-sm font-bold text-rose-200">{loadError}</p>
            <button
              type="button"
              onClick={refreshLibrary}
              className="h-9 px-5 rounded-lg accent-gradient-bg text-[#04120F] text-xs font-bold cursor-pointer"
            >
              {isAr ? 'إعادة المحاولة' : 'Retry'}
            </button>
          </div>
        </div>
      ) : activeView === 'dashboard' && canShowDashboard ? (
        <main className="flex-1 min-w-0 w-full">
          {!isAdminAuthorized ? (
            <div className="max-w-md mx-auto px-4 py-12">
              <div className="rounded-2xl bg-[#0A101B] border border-[#2DD4BF]/30 p-6 shadow-2xl">
                <AuthFormView
                  mode="admin"
                  lang={lang}
                  currentUser={firebaseUser}
                  onSuccess={(user) => {
                    if (user) setFirebaseUser(user);
                    setAdminSessionUnlocked(true);
                  }}
                  onCancel={() => {
                    setDashboardTab('gifts');
                    setActiveView('showcase');
                  }}
                  onNotify={notify}
                />
              </div>
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="p-10 text-center text-xs text-slate-400">
                  {isAr ? 'جاري تحميل لوحة التحكم...' : 'Loading dashboard...'}
                </div>
              }
            >
              <DevDashboard
                lang={lang}
                gifts={gifts}
                categories={categories}
                manifest={manifest}
                folders={folders}
                initialTab={dashboardTab}
                isDevMode={isTrueDevEnv}
                onTabChange={setDashboardTab}
                cdnBaseUrl={library?.cdnBaseUrl}
                stats={library?.stats}
                mergingIds={mergingIds}
                isMergingAll={isMergingAll}
                onBackToShowcase={() => {
                  setDashboardTab('gifts');
                  setActiveView('showcase');
                }}
                onPreviewPublishedMode={() => {
                  setSimulatePublished(true);
                  setActiveView('showcase');
                  notify(
                    'info',
                    isAr
                      ? 'أنت الآن تعاين النسخة المنشورة (بدون لوحة التحكم)'
                      : 'Previewing published visitor view (Dashboard hidden)',
                  );
                }}
                onOpenUpload={() => setUploadOpen(true)}
                onOpenFoldersPreview={() => setFoldersModalOpen(true)}
                onMergeSingle={handleMergeGift}
                onUnmergeSingle={handleUnmergeGift}
                onMergeAll={() => handleMergeAll()}
                onInlineUpdateGift={handleUpdateGift}
                onDeleteGift={(g) => setDeleteTarget(g)}
                onPreviewGift={(g) => openLightboxForGift(g, gifts)}
                onAddCategory={handleAddCategory}
                onRenameCategory={handleRenameCategory}
                onDeleteCategory={handleDeleteCategory}
                onAddFolder={handleAddFolder}
                onUpdateFolder={handleUpdateFolder}
                onDeleteFolder={handleDeleteFolder}
                onImportBackup={handleImportBackup}
                onRefreshLibrary={refreshLibrary}
                onAtomicDeleteAll={handleAtomicDeleteAll}
                onAdminLogout={() => {
                  setAdminSessionUnlocked(false);
                  setIsFirestoreAdmin(false);
                  setActiveView('showcase');
                }}
                onNotify={notify}
              />
            </Suspense>
          )}
        </main>
      ) : (
        <div className="flex-1 flex min-w-0">
          {/* Fixed Category Sidebar matching reference video */}
          <ShowcaseSidebar
            lang={lang}
            categories={categories}
            gifts={gifts}
            selectedCategoryId={selectedCategoryId}
            onSelectCategory={(id) => {
              setSelectedCategoryId(id);
              document.getElementById('gallery')?.scrollIntoView({behavior: 'smooth'});
            }}
            onOpenEffectsStudio={openEffectsStudio}
            isOpenMobile={mobileSidebarOpen}
            onCloseMobile={() => setMobileSidebarOpen(false)}
          />

          {/* Right Main Showcase Scroll Column */}
          <main className="flex-1 min-w-0 flex flex-col">
            {/* 1. HERO SECTION with 3D Phone Mockup (00:00) */}
            <HeroSection
              lang={lang}
              gifts={gifts}
              categoriesCount={categories.length}
              mergedCount={library?.stats.mergedGifts ?? 0}
              canShowDashboard={canShowDashboard}
              onExploreGallery={() => scrollToSection('gallery')}
              onSeeVisualPicks={() => scrollToSection('visual-picks')}
              onOpenEffectsStudio={openEffectsStudio}
              onOpenGiftPreview={(g) => openLightboxForGift(g, gifts)}
              onOpenUpload={() => setUploadOpen(true)}
            />

            {/* 2. VISUAL PICKS HORIZONTAL STRIP (00:01) */}
            <VisualPicksCarousel
              lang={lang}
              gifts={gifts}
              categoryMap={categoryMap}
              boxIds={boxIdSet}
              onOpenPreview={(g) => openLightboxForGift(g, gifts)}
              onToggleBox={toggleGiftInBox}
            />

            {/* 3. THE COLLECTION — GALLERY */}
            <section id="gallery" className="flex-1 py-6 sm:py-14">
              <div className="max-w-[1360px] mx-auto px-3 sm:px-8 lg:px-10 space-y-4 sm:space-y-6">
                {/* Gallery Title Row */}
                <div className="flex items-end justify-between gap-4">
                  <div>
                    <p className="text-[10px] sm:text-[11px] font-semibold tracking-[0.18em] uppercase text-[#5EEAD4]/80">
                      {isAr ? 'المجموعة الكاملة' : 'THE COLLECTION'}
                    </p>
                    <h2 className="font-brand text-xl sm:text-4xl font-bold text-white mt-0.5 sm:mt-1 tracking-tight">
                      {isAr ? 'المعرض' : 'Gallery'}
                    </h2>
                  </div>
                  <span className="font-code text-xs sm:text-sm text-slate-400 tabular-nums" dir="ltr">
                    #{filteredGifts.length}
                  </span>
                </div>

                {/* Mobile Quick Category Switcher (visible on mobile/tablet so categories stay one tap away) */}
                <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryId('all')}
                    className={`h-8 px-3 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                      selectedCategoryId === 'all'
                        ? 'bg-[#2DD4BF]/15 border-[#2DD4BF]/45 text-[#5EEAD4]'
                        : 'bg-[#0A101B] border-white/[0.08] text-slate-300'
                    }`}
                  >
                    {isAr ? `الكل (${gifts.length})` : `All (${gifts.length})`}
                  </button>
                  {categories.map((cat) => {
                    const count = gifts.filter((g) => g.categoryId === cat.id).length;
                    if (count === 0) return null;
                    const active = selectedCategoryId === cat.id;
                    const label = isAr ? cat.name : cat.nameEn || cat.name;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategoryId(cat.id)}
                        className={`h-8 px-3 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#2DD4BF]/15 border-[#2DD4BF]/45 text-[#5EEAD4]'
                            : 'bg-[#0A101B] border-white/[0.08] text-slate-300'
                        }`}
                      >
                        {label} ({count})
                      </button>
                    );
                  })}
                </div>

                {/* Search Input + Compact Filters */}
                <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2 sm:gap-3">
                  <div className="relative flex-1 md:max-w-md">
                    <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-500 absolute start-3 sm:start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={
                        isAr ? 'ابحث بالكود أو اسم الهدية...' : 'Search code or name...'
                      }
                      className="w-full h-9 sm:h-10 ps-9 sm:ps-10 pe-3 sm:pe-4 rounded-xl bg-[#0A101B] border border-white/[0.1] text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/55 transition-colors"
                    />
                  </div>

                  <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2">
                    <select
                      value={sizeFilter}
                      onChange={(e) => setSizeFilter(e.target.value as SizeFilter)}
                      className="w-full sm:w-auto min-w-0 h-9 sm:h-10 px-1.5 sm:px-3 rounded-xl bg-[#0A101B] border border-white/[0.1] text-[10px] sm:text-xs text-slate-300 focus:outline-none focus:border-[#2DD4BF]/55 cursor-pointer"
                      aria-label={isAr ? 'الحجم' : 'Size'}
                    >
                      <option value="all">{isAr ? 'الحجم: الكل' : 'Size: All'}</option>
                      <option value="small">{isAr ? 'أقل من 2 MB' : '< 2 MB'}</option>
                      <option value="medium">{isAr ? '2 – 10 MB' : '2 – 10 MB'}</option>
                      <option value="large">{isAr ? 'أكبر من 10 MB' : '> 10 MB'}</option>
                    </select>

                    <select
                      value={durationFilter}
                      onChange={(e) => setDurationFilter(e.target.value as DurationFilter)}
                      className="w-full sm:w-auto min-w-0 h-9 sm:h-10 px-1.5 sm:px-3 rounded-xl bg-[#0A101B] border border-white/[0.1] text-[10px] sm:text-xs text-slate-300 focus:outline-none focus:border-[#2DD4BF]/55 cursor-pointer"
                      aria-label={isAr ? 'المدة' : 'Duration'}
                    >
                      <option value="all">{isAr ? 'المدة: الكل' : 'Duration: All'}</option>
                      <option value="short">{isAr ? 'قصيرة (≤ 5ث)' : 'Short (≤ 5s)'}</option>
                      <option value="medium">{isAr ? 'متوسطة (5–15ث)' : 'Medium (5–15s)'}</option>
                      <option value="long">{isAr ? 'طويلة (> 15ث)' : 'Long (> 15s)'}</option>
                    </select>

                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SortOption)}
                      className="w-full sm:w-auto min-w-0 h-9 sm:h-10 px-1.5 sm:px-3 rounded-xl bg-[#0A101B] border border-white/[0.1] text-[10px] sm:text-xs text-slate-300 focus:outline-none focus:border-[#2DD4BF]/55 cursor-pointer"
                      aria-label={isAr ? 'الترتيب' : 'Sort'}
                    >
                      <option value="newest">{isAr ? 'الأحدث' : 'Newest'}</option>
                      <option value="oldest">{isAr ? 'الأقدم' : 'Oldest'}</option>
                      <option value="name_asc">{isAr ? 'الاسم (أ–ي)' : 'Name A–Z'}</option>
                      <option value="size_desc">{isAr ? 'الأكبر حجماً' : 'Largest size'}</option>
                      <option value="duration_desc">{isAr ? 'الأطول مدة' : 'Longest duration'}</option>
                    </select>
                  </div>
                </div>

                {/* Results Header matching RESULTS / All effects / Showing 1-24 of N */}
                <div className="flex items-end justify-between gap-4 pt-2 border-b border-white/[0.06] pb-4">
                  <div>
                    <p className="text-[10px] font-semibold tracking-[0.16em] uppercase text-slate-500">
                      {isAr ? 'النتائج' : 'RESULTS'}
                    </p>
                    <h3 className="font-brand text-xl sm:text-2xl font-bold text-white mt-0.5">
                      {activeCategoryLabel}
                    </h3>
                  </div>

                  {filteredGifts.length > 0 && (
                    <span className="font-code text-xs text-slate-400 tabular-nums">
                      {isAr
                        ? `عرض ${startIdx + 1}–${Math.min(startIdx + ITEMS_PER_PAGE, filteredGifts.length)} من ${filteredGifts.length}`
                        : `Showing ${startIdx + 1}–${Math.min(startIdx + ITEMS_PER_PAGE, filteredGifts.length)} of ${filteredGifts.length}`}
                    </span>
                  )}
                </div>

                {/* 6-Column Tall Portrait Grid matching 00:02–00:07 */}
                {gifts.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#2DD4BF]/25 bg-[#0A101B]/80 py-16 px-6 text-center max-w-xl mx-auto">
                    <div className="w-14 h-14 mx-auto rounded-2xl bg-[#2DD4BF]/12 border border-[#2DD4BF]/30 text-[#2DD4BF] flex items-center justify-center mb-4">
                      <Sparkles className="w-7 h-7" />
                    </div>
                    <h4 className="text-lg font-bold text-white">
                      {isAr ? 'المعرض جاهز لاستقبال هداياك' : 'Gallery is ready for your gifts'}
                    </h4>
                    <p className="text-xs sm:text-sm text-slate-400 mt-2 leading-relaxed">
                      {canShowDashboard
                        ? isAr
                          ? 'افتح لوحة التحكم أو ارفع ملفات MP4 مباشرة ليتم عرضها هنا ببطاقات طولية ومعاينة داخل إطار الموبايل.'
                          : 'Upload MP4 gift files from the Dev Dashboard to populate the showcase grid.'
                        : isAr
                          ? 'لا توجد هدايا مضافة حالياً.'
                          : 'No gift effects have been published yet.'}
                    </p>
                    {canShowDashboard && (
                      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                        <button
                          type="button"
                          onClick={() => setUploadOpen(true)}
                          className="h-10 px-5 rounded-xl accent-gradient-bg text-[#04120F] font-brand text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                        >
                          <Plus className="w-4 h-4 stroke-[2.5]" />
                          <span>ADD NEW GIFT</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveView('dashboard')}
                          className="h-10 px-5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.12] text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
                        >
                          <LayoutDashboard className="w-4 h-4 text-[#2DD4BF]" />
                          <span>{isAr ? 'فتح لوحة التحكم' : 'Open Dashboard'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : filteredGifts.length === 0 ? (
                  <div className="rounded-xl border border-white/[0.08] bg-[#0A101B] p-12 text-center space-y-3">
                    <p className="text-sm text-slate-300">
                      {isAr
                        ? 'لا توجد نتائج تطابق بحثك أو التصنيف المحدد'
                        : 'No effects match your current search or filter'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedCategoryId('all');
                        setSizeFilter('all');
                        setDurationFilter('all');
                      }}
                      className="h-9 px-4 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-[#5EEAD4] cursor-pointer"
                    >
                      {isAr ? 'عرض جميع الهدايا' : 'Reset filters'}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-1.5 sm:gap-4">
                      {pageGifts.map((gift, idx) => (
                        <PortraitGiftCard
                          key={gift.id}
                          gift={gift}
                          categoryName={categoryMap.get(gift.categoryId) || (isAr ? 'هدايا' : 'Gifts')}
                          lang={lang}
                          inBox={boxIdSet.has(gift.id)}
                          onOpenPreview={(g) => openLightboxForGift(g, filteredGifts)}
                          onToggleBox={toggleGiftInBox}
                          lazy={idx >= 8}
                        />
                      ))}
                    </div>

                    {/* Centered Pagination Bar */}
                    {totalPages > 1 && (
                      <div className="pt-6 sm:pt-8 flex flex-col items-center gap-3">
                        <div className="flex flex-wrap items-center justify-center gap-1 sm:gap-1.5" dir="ltr">
                          <button
                            type="button"
                            disabled={safePage <= 1}
                            onClick={() => {
                              setCurrentPage((p) => Math.max(1, p - 1));
                              document.getElementById('gallery')?.scrollIntoView({behavior: 'smooth'});
                            }}
                            className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg bg-[#0A101B] border border-white/[0.1] hover:border-[#2DD4BF]/40 text-[11px] sm:text-xs text-slate-300 hover:text-white inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                            <span>Prev</span>
                          </button>

                          {paginationPages.map((item, index) =>
                            item === 'ellipsis' ? (
                              <span key={`e-${index}`} className="px-1.5 sm:px-2 text-xs text-slate-500">
                                …
                              </span>
                            ) : (
                              <button
                                key={item}
                                type="button"
                                onClick={() => {
                                  setCurrentPage(item);
                                  document.getElementById('gallery')?.scrollIntoView({behavior: 'smooth'});
                                }}
                                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg font-code text-xs font-semibold transition-colors cursor-pointer ${
                                  item === safePage
                                    ? 'accent-gradient-bg text-[#04120F]'
                                    : 'bg-[#0A101B] border border-white/[0.08] text-slate-300 hover:border-[#2DD4BF]/40 hover:text-white'
                                }`}
                              >
                                {item}
                              </button>
                            ),
                          )}

                          <button
                            type="button"
                            disabled={safePage >= totalPages}
                            onClick={() => {
                              setCurrentPage((p) => Math.min(totalPages, p + 1));
                              document.getElementById('gallery')?.scrollIntoView({behavior: 'smooth'});
                            }}
                            className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg bg-[#0A101B] border border-white/[0.1] hover:border-[#2DD4BF]/40 text-[11px] sm:text-xs text-slate-300 hover:text-white inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer"
                          >
                            <span>Next</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <p className="font-code text-[11px] text-slate-500 tabular-nums text-center">
                          {isAr
                            ? `صفحة ${safePage} من ${totalPages} · عرض ${startIdx + 1}–${Math.min(startIdx + ITEMS_PER_PAGE, filteredGifts.length)} من ${filteredGifts.length}`
                            : `Page ${safePage} of ${totalPages} · Showing ${startIdx + 1}–${Math.min(startIdx + ITEMS_PER_PAGE, filteredGifts.length)} of ${filteredGifts.length}`}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>

            {/* Quiet Footer */}
            <footer className="border-t border-white/[0.06] bg-[#060912] pt-7 pb-20 sm:pb-7 px-4 sm:px-8 lg:px-10">
              <div className="max-w-[1360px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2.5 sm:gap-3 text-xs text-slate-500 text-center sm:text-start">
                <div>
                  <span className="font-brand font-bold text-slate-200">AHMED GIFT LIBRARY</span>
                  <span className="mx-2 text-slate-700">·</span>
                  <span>
                    {isAr
                      ? 'مكتبة هدايا البث المباشر وغرف الصوت'
                      : 'Live gift effects library for streaming & voice rooms'}
                  </span>
                </div>
                <span className="font-code text-[11px]">
                  © {new Date().getFullYear()} Ahmed Effects
                </span>
              </div>
            </footer>
          </main>
        </div>
      )}

      {/* ID Search & Bulk Mobile Video Downloader Modal */}
      {idSearchOpen && (
        <Suspense fallback={null}>
          <IdSearchDownloadModal
            isOpen={idSearchOpen}
            lang={lang}
            gifts={gifts}
            boxGifts={selectedBoxGifts}
            categoryMap={categoryMap}
            onClose={() => setIdSearchOpen(false)}
            onOpenPreview={(g, matchedList) => openLightboxForGift(g, matchedList)}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* Full-Screen Phone Preview Lightbox (00:18–00:25) */}
      <PhoneLightboxModal
        gifts={lightboxList}
        currentIndex={lightboxIndex}
        categoryMap={categoryMap}
        lang={lang}
        boxIds={boxIdSet}
        canShowDashboard={canShowDashboard}
        mergingIds={mergingIds}
        onClose={() => setLightboxIndex(null)}
        onChangeIndex={(next) => setLightboxIndex(next)}
        onToggleBox={toggleGiftInBox}
        onMergeGift={handleMergeGift}
        onOpenDashboard={canShowDashboard ? () => setActiveView('dashboard') : undefined}
        onNotify={notify}
      />

      {/* Slide-Over Gift Box Drawer (صندوق الهدايا 00:08–00:11) */}
      {giftBoxOpen && (
        <Suspense fallback={null}>
          <GiftBoxDrawer
            isOpen={giftBoxOpen}
            lang={lang}
            selectedGifts={selectedBoxGifts}
            canShowDashboard={canShowDashboard}
            isMergingSelected={isMergingAll}
            onClose={() => setGiftBoxOpen(false)}
            onRemoveGift={(id) => setBoxIds((prev) => prev.filter((item) => item !== id))}
            onClearAll={() => setBoxIds([])}
            onOpenPreview={(g) => {
              setGiftBoxOpen(false);
              openLightboxForGift(g, selectedBoxGifts);
            }}
            onMergeSelected={(ids) => handleMergeAll(ids)}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* DEV-ONLY MODALS — code-split & never mounted in published builds */}
      {canShowDashboard && (uploadOpen || deleteTarget) && (
        <Suspense fallback={null}>
          <UploadModal
            isOpen={uploadOpen}
            categories={categories}
            existingGifts={gifts}
            defaultCategoryId={selectedCategoryId}
            onClose={() => setUploadOpen(false)}
            onCompleted={async (uploadedGifts, mergedCount) => {
              await refreshLibrary();
              notify(
                'success',
                `تم رفع ${uploadedGifts.length} هدية بنجاح`,
                mergedCount > 0
                  ? `تم دمج ${mergedCount} هدية داخل الكود تلقائياً`
                  : `المعرّف: ${uploadedGifts[0]?.id}`,
              );
            }}
          />

          <ConfirmDeleteModal
            gift={deleteTarget}
            isDeleting={isDeleting}
            onCancel={() => setDeleteTarget(null)}
            onConfirm={handleConfirmDelete}
          />
        </Suspense>
      )}

      {/* Customer Account & Activation Code Modal (accessible from Showcase) */}
      {activationModalOpen && (
        <Suspense fallback={null}>
          <ActivationGateModal
            isOpen={activationModalOpen}
            lang={lang}
            whatsappPhone={studioLicense.whatsappPhone}
            initialCode={pendingCodeFromUrl}
            activeLicense={studioLicense}
            isAdmin={isAdminAuthorized}
            onClose={() => {
              setActivationModalOpen(false);
              setPendingCodeFromUrl('');
            }}
            onActivated={(nextLicense) => {
              setStudioLicense(nextLicense);
              setStudioLicenseVersion((v) => v + 1);
              setPendingCodeFromUrl('');
              setActivationModalOpen(false);
            }}
            onSignedOut={() => {
              setStudioLicense((prev) => ({
                ...prev,
                activated: false,
                permanent: false,
                plan: undefined,
                expiresAt: null,
                codeMask: undefined,
                licenseToken: null,
              }));
              setStudioLicenseVersion((v) => v + 1);
            }}
            onOpenStudio={openEffectsStudio}
            onOpenDashboard={() => {
              setActivationModalOpen(false);
              setDashboardTab('codes');
              setActiveView('dashboard');
            }}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* Visitor Folders & Download Menu Modal */}
      {foldersModalOpen && (
        <Suspense fallback={null}>
          <FoldersMenuModal
            isOpen={foldersModalOpen}
            lang={lang}
            folders={folders}
            canShowDashboard={canShowDashboard}
            onClose={() => setFoldersModalOpen(false)}
            onOpenDashboardFolders={
              canShowDashboard
                ? () => {
                    setDashboardTab('folders');
                    setActiveView('dashboard');
                  }
                : undefined
            }
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* Bottom-Left Floating Stack: Folders Button DIRECTLY ABOVE WhatsApp Button */}
      {activeView !== 'effects-studio' && (
      <div className="fixed bottom-3 left-3 sm:bottom-5 sm:left-5 z-40 flex flex-col items-start gap-2 sm:gap-3">
        {/* Floating Folders Download & Preview Button (above WhatsApp) */}
        <button
          type="button"
          onClick={() => setFoldersModalOpen(true)}
          aria-label={isAr ? 'مجلدات التنزيل والمعاينة' : 'Download Folders Menu'}
          title={isAr ? 'مجلدات التنزيل والمعاينة' : 'Download Folders Menu'}
          className="group relative flex items-center gap-1.5 sm:gap-2 h-9 sm:h-12 px-2.5 sm:px-4 rounded-full accent-gradient-bg text-[#04120F] shadow-[0_10px_28px_rgba(45,212,191,0.38)] hover:shadow-[0_12px_34px_rgba(45,212,191,0.55)] hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer"
        >
          <FolderDown className="w-4 h-4 sm:w-5 sm:h-5 shrink-0 stroke-[2.2]" />
          <span className="text-[11px] sm:text-xs font-extrabold tracking-wide">
            {isAr ? 'الفولدرات' : 'Folders'}
          </span>
          {folders.length > 0 && (
            <span className="font-code text-[10px] sm:text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-[#04120F]/90 text-[#5EEAD4] tabular-nums leading-none">
              {folders.length}
            </span>
          )}
        </button>

        {/* Floating WhatsApp Direct Contact Watermark Button */}
        <a
          href={`https://wa.me/201027633072?text=${encodeURIComponent(
            isAr
              ? 'مرحباً، أتواصل معكم بخصوص الهدايا والإطارات في مكتبة أحمد'
              : 'Hello, I am reaching out regarding Ahmed Gift Library',
          )}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={isAr ? 'تواصل عبر واتساب' : 'Chat on WhatsApp'}
          title={isAr ? 'تواصل عبر واتساب' : 'Chat on WhatsApp'}
          className="group relative flex items-center gap-1.5 sm:gap-2.5 h-10 sm:h-14 px-3 sm:px-4 rounded-full bg-[#25D366] hover:bg-[#20BD5A] text-white shadow-[0_10px_30px_rgba(37,211,102,0.42)] hover:shadow-[0_12px_36px_rgba(37,211,102,0.58)] hover:scale-105 active:scale-95 transition-all duration-200"
        >
          <span
            className="pointer-events-none absolute inset-0 rounded-full bg-[#25D366]/45 animate-ping opacity-40"
            aria-hidden="true"
          />
          <svg
            viewBox="0 0 32 32"
            fill="currentColor"
            className="relative z-10 w-5 h-5 sm:w-7 sm:h-7 shrink-0"
            aria-hidden="true"
          >
            <path d="M16.01 3.2c-7.07 0-12.8 5.73-12.8 12.8 0 2.26.59 4.46 1.71 6.4L3.1 28.8l6.58-1.73a12.76 12.76 0 0 0 6.33 1.67h.01c7.06 0 12.8-5.73 12.8-12.8 0-3.42-1.33-6.64-3.75-9.05A12.72 12.72 0 0 0 16.01 3.2Zm0 23.38h-.01a10.6 10.6 0 0 1-5.4-1.48l-.39-.23-3.9 1.02 1.04-3.8-.25-.4a10.56 10.56 0 0 1-1.62-5.64c0-5.86 4.77-10.63 10.63-10.63 2.84 0 5.5 1.11 7.51 3.12a10.56 10.56 0 0 1 3.11 7.51c0 5.86-4.77 10.63-10.72 10.63Zm5.83-7.96c-.32-.16-1.89-.93-2.18-1.04-.29-.11-.5-.16-.72.16-.21.32-.82 1.04-1.01 1.25-.19.21-.37.24-.69.08-.32-.16-1.35-.5-2.57-1.59-.95-.85-1.59-1.89-1.78-2.21-.19-.32-.02-.49.14-.65.14-.14.32-.37.48-.56.16-.19.21-.32.32-.53.11-.21.05-.4-.03-.56-.08-.16-.72-1.73-.98-2.37-.26-.62-.52-.54-.72-.55h-.61c-.21 0-.56.08-.85.4-.29.32-1.12 1.09-1.12 2.66 0 1.57 1.15 3.09 1.31 3.3.16.21 2.26 3.45 5.47 4.84.76.33 1.36.53 1.82.68.77.24 1.46.21 2.01.13.61-.09 1.89-.77 2.15-1.52.27-.75.27-1.39.19-1.52-.08-.13-.29-.21-.61-.37Z" />
          </svg>
          <span className="relative z-10 text-[11px] sm:text-xs font-bold tracking-wide">
            {isAr ? 'واتساب' : 'WhatsApp'}
          </span>
        </a>
      </div>
      )}

      {/* Exit Published Preview Helper */}
      {(isTrueDevEnv || isAdminAuthorized) && simulatePublished && (
        <button
          type="button"
          onClick={() => setSimulatePublished(false)}
          className="fixed bottom-5 right-5 z-40 h-10 px-4 rounded-xl bg-[#0A101B]/95 border border-[#2DD4BF]/50 text-xs font-semibold text-[#5EEAD4] shadow-2xl hover:bg-[#10222A] transition-colors cursor-pointer"
        >
          {isAr ? 'العودة لوضع الإدارة (إظهار لوحة التحكم)' : 'Return to Admin Mode (Show Dashboard)'}
        </button>
      )}

      <OfflineIndicator lang={lang} />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
