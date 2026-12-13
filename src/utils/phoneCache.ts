import type {Gift, LibraryData} from '../types/gift';

const DB_NAME = 'ahmed_gift_library_db';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const LIBRARY_KEY = 'latest_library_v4';
const LEGACY_LIBRARY_KEYS = ['latest_library_v3', 'latest_library_v2', 'latest_library_v1'];

const VIDEO_CACHE_NAME = 'ahmed-gifts-videos-v2';
const COVER_CACHE_NAME = 'ahmed-gifts-covers-v3';
const LEGACY_COVER_CACHE_NAME = 'ahmed-gifts-covers-v1';
const VIDEO_META_STORAGE_KEY = 'ahmed_cached_videos_lru_v2';
const CLEANUP_MARKER_KEY = 'ahmed_library_reset_v4_done';
const MAX_CACHED_VIDEOS = 45;

const memoryCoverUrls = new Map<string, string>();
const memoryVideoUrls = new Map<string, string>();
const MAX_MEMORY_VIDEO_URLS = 24;
let cleanedLegacyCoverCache = false;
let streamProxyAvailable: boolean | null = null;
let streamProxyProbe: Promise<boolean> | null = null;
let coverProxyAvailable: boolean | null = null;
let coverProxyProbe: Promise<boolean> | null = null;

function purgeLegacyCoverCacheOnce(): void {
  if (cleanedLegacyCoverCache) return;
  cleanedLegacyCoverCache = true;
  if (typeof caches !== 'undefined') {
    void caches.delete(LEGACY_COVER_CACHE_NAME).catch(() => {});
    void caches.delete('ahmed-gifts-server-covers-v1').catch(() => {});
  }
  try {
    if (typeof localStorage !== 'undefined' && !localStorage.getItem(CLEANUP_MARKER_KEY)) {
      localStorage.setItem(CLEANUP_MARKER_KEY, '1');
      localStorage.removeItem('ahmed_cached_videos_lru_v1');
      localStorage.removeItem('ahmed_gift_box_ids_v1');
      if (typeof caches !== 'undefined') {
        for (const name of [
          'ahmed-gifts-videos-v1',
          'ahmed-gifts-covers-v2',
          'ahmed-gifts-static-covers-v1',
          'ahmed-gifts-server-covers-v2',
          'ahmed-gifts-cover-shards-v1',
          'library-data-cache',
          'local-videos-cache',
        ]) {
          void caches.delete(name).catch(() => {});
        }
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

function isKnownBackendHost(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname.toLowerCase();
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h.endsWith('.run.app') ||
    h.endsWith('.workers.dev') ||
    h.endsWith('.vercel.app')
  );
}

function isCoverHostLikelyAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h.endsWith('.run.app');
}

export function isStreamProxyLikelyAvailable(): boolean {
  if (streamProxyAvailable !== null) return streamProxyAvailable;
  return isKnownBackendHost();
}

export function isCoverProxyLikelyAvailable(): boolean {
  if (coverProxyAvailable !== null) return coverProxyAvailable;
  return isCoverHostLikelyAvailable();
}

export function markCoverProxyUnavailable(): void {
  if (coverProxyAvailable === null) {
    coverProxyAvailable = false;
  }
}

export function probeStreamProxySupport(sampleGiftId = 'GIFT_000001'): Promise<boolean> {
  if (streamProxyAvailable !== null) {
    return Promise.resolve(streamProxyAvailable);
  }
  if (!streamProxyProbe) {
    streamProxyProbe = fetch(`/api/stream/${encodeURIComponent(sampleGiftId)}`, {
      method: 'HEAD',
    })
      .then((res) => {
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        const ok =
          (res.ok || res.status === 206 || res.status === 404) &&
          !ct.includes('text/html') &&
          (ct.includes('video/') ||
            ct.includes('application/json') ||
            ct.includes('octet-stream') ||
            ct === '');
        streamProxyAvailable = ok;
        return ok;
      })
      .catch(() => {
        streamProxyAvailable = false;
        return false;
      });
  }
  return streamProxyProbe;
}

export function probeCoverProxySupport(sampleGiftId = 'GIFT_000001'): Promise<boolean> {
  if (coverProxyAvailable !== null) {
    return Promise.resolve(coverProxyAvailable);
  }
  if (!coverProxyProbe) {
    coverProxyProbe = fetch(`/api/cover/${encodeURIComponent(sampleGiftId)}`, {
      method: 'HEAD',
    })
      .then((res) => {
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        const ok = res.ok && ct.includes('image/') && !ct.includes('text/html');
        coverProxyAvailable = ok;
        return ok;
      })
      .catch(() => {
        coverProxyAvailable = false;
        return false;
      });
  }
  return coverProxyProbe;
}

export function getSameOriginStreamUrl(giftId: string): string {
  return `/api/stream/${encodeURIComponent(giftId)}`;
}

export function getStaticCoverUrl(gift: Pick<Gift, 'id'>): string {
  return `/covers/${encodeURIComponent(gift.id)}.webp`;
}

export function getSameOriginCoverUrl(gift: Pick<Gift, 'id' | 'coverTime'>): string {
  const base = `/api/cover/${encodeURIComponent(gift.id)}`;
  if (typeof gift.coverTime === 'number' && Number.isFinite(gift.coverTime) && gift.coverTime > 0) {
    return `${base}?t=${Number(gift.coverTime.toFixed(2))}`;
  }
  return base;
}

export function getPreferredPlayUrl(gift: Gift): string {
  const mem = memoryVideoUrls.get(gift.id);
  if (mem) return mem;
  const url = gift.videoUrl || '';
  if (url) return url;
  if (isStreamProxyLikelyAvailable()) {
    return getSameOriginStreamUrl(gift.id);
  }
  return '';
}

export function getMemoryVideoUrl(giftId: string): string | null {
  return memoryVideoUrls.get(giftId) ?? null;
}

export function rememberMemoryVideoUrl(giftId: string, blobUrl: string): void {
  if (!giftId || !blobUrl) return;
  if (memoryVideoUrls.has(giftId)) {
    memoryVideoUrls.delete(giftId);
  }
  memoryVideoUrls.set(giftId, blobUrl);
  while (memoryVideoUrls.size > MAX_MEMORY_VIDEO_URLS) {
    const oldestKey = memoryVideoUrls.keys().next().value;
    if (!oldestKey) break;
    const oldestUrl = memoryVideoUrls.get(oldestKey);
    memoryVideoUrls.delete(oldestKey);
    if (oldestUrl && oldestUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(oldestUrl);
      } catch {
        // Ignore revoke errors
      }
    }
  }
}

export function getMemoryCoverUrl(giftId: string): string | null {
  return memoryCoverUrls.get(giftId) ?? null;
}

export async function getCachedCoverUrl(giftId: string): Promise<string | null> {
  purgeLegacyCoverCacheOnce();
  const inMem = memoryCoverUrls.get(giftId);
  if (inMem) return inMem;
  if (typeof caches === 'undefined') return null;

  try {
    const cache = await caches.open(COVER_CACHE_NAME);
    const key = `/_cache/covers/${encodeURIComponent(giftId)}.webp`;
    const match = await cache.match(key);
    if (!match || !match.ok) return null;
    const blob = await match.blob();
    if (blob.size < 120) return null;
    const objectUrl = URL.createObjectURL(blob);
    memoryCoverUrls.set(giftId, objectUrl);
    return objectUrl;
  } catch {
    return null;
  }
}

export async function saveCachedCoverBlob(giftId: string, blob: Blob): Promise<string | null> {
  purgeLegacyCoverCacheOnce();
  if (blob.size < 120) return null;
  const existing = memoryCoverUrls.get(giftId);
  if (existing) return existing;

  const objectUrl = URL.createObjectURL(blob);
  memoryCoverUrls.set(giftId, objectUrl);

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(COVER_CACHE_NAME);
      const key = `/_cache/covers/${encodeURIComponent(giftId)}.webp`;
      await cache.put(
        key,
        new Response(blob, {
          status: 200,
          headers: {
            'Content-Type': blob.type || 'image/webp',
            'Cache-Control': 'public, max-age=31536000',
          },
        }),
      );
    } catch {
      // Ignore quota errors
    }
  }

  return objectUrl;
}

interface CachedLibrarySnapshot {
  key: string;
  cachedAt: number;
  library: LibraryData;
}

interface CachedVideoEntry {
  url: string;
  giftId: string;
  cachedAt: number;
  size: number;
}

const activeCachePromises = new Map<string, Promise<void>>();

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, {keyPath: 'key'});
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readCachedLibrarySnapshot(): Promise<LibraryData | null> {
  purgeLegacyCoverCacheOnce();
  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const legacyKey of LEGACY_LIBRARY_KEYS) {
        try {
          store.delete(legacyKey);
        } catch {
          // Ignore legacy key delete errors
        }
      }
      const req = store.get(LIBRARY_KEY);
      req.onsuccess = () => {
        const record = req.result as CachedLibrarySnapshot | undefined;
        if (record?.library && Array.isArray(record.library.gifts)) {
          resolve(record.library);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveCachedLibrarySnapshot(library: LibraryData): Promise<void> {
  if (!library || !Array.isArray(library.gifts)) return;
  const db = await openDb();
  if (!db) return;

  const cleanSnapshot: LibraryData = {
    ...library,
    // Keep dev-only flag strictly controlled by live server check, never stale-cached
    isDevMode: false,
    manifest: [],
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const payload: CachedLibrarySnapshot = {
        key: LIBRARY_KEY,
        cachedAt: Date.now(),
        library: cleanSnapshot,
      };
      store.put(payload);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function readVideoLru(): CachedVideoEntry[] {
  try {
    const raw = localStorage.getItem(VIDEO_META_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CachedVideoEntry[]) : [];
  } catch {
    return [];
  }
}

function writeVideoLru(entries: CachedVideoEntry[]): void {
  try {
    localStorage.setItem(VIDEO_META_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

function isDataSaverEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (
    navigator as Navigator & {
      connection?: {saveData?: boolean; effectiveType?: string};
    }
  ).connection;
  return Boolean(conn?.saveData || conn?.effectiveType === 'slow-2g');
}

function normalizeCacheKeyUrl(rawUrl: string): string {
  const clean = rawUrl.split('#')[0].trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  if (typeof window !== 'undefined') {
    return new URL(clean, window.location.origin).toString();
  }
  return clean;
}

export async function getCachedVideoBlob(urls: string[]): Promise<Blob | null> {
  if (typeof caches === 'undefined' || urls.length === 0) return null;
  try {
    const cache = await caches.open(VIDEO_CACHE_NAME);
    for (const rawUrl of urls) {
      const key = normalizeCacheKeyUrl(rawUrl);
      if (!key) continue;
      const match = await cache.match(key);
      if (!match || !match.ok) continue;
      const ct = (match.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/json')) continue;
      const blob = await match.blob();
      if (blob.size >= 1024) {
        return blob.type && blob.type.includes('video/')
          ? blob
          : new Blob([blob], {type: 'video/mp4'});
      }
    }
  } catch {
    // Ignore cache read failures
  }
  return null;
}

export async function cacheGiftVideoInBackground(gift: Gift): Promise<void> {
  if (typeof caches === 'undefined' || !gift || isDataSaverEnabled()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const rawUrl = isStreamProxyLikelyAvailable()
    ? getSameOriginStreamUrl(gift.id)
    : gift.videoUrl;
  if (!rawUrl || rawUrl.startsWith('blob:')) return;

  const cacheKey = normalizeCacheKeyUrl(rawUrl);
  if (!cacheKey) return;

  if (activeCachePromises.has(cacheKey)) {
    return activeCachePromises.get(cacheKey);
  }

  const task = (async () => {
    try {
      const cache = await caches.open(VIDEO_CACHE_NAME);
      const existing = await cache.match(cacheKey);
      if (existing) {
        // Touch LRU timestamp
        const list = readVideoLru().filter((item) => item.url !== cacheKey);
        list.unshift({
          url: cacheKey,
          giftId: gift.id,
          cachedAt: Date.now(),
          size: gift.size || 0,
        });
        writeVideoLru(list.slice(0, MAX_CACHED_VIDEOS));
        return;
      }

      const isSameOrigin =
        typeof window !== 'undefined' && cacheKey.startsWith(window.location.origin);

      const res = await fetch(cacheKey, {
        mode: isSameOrigin ? 'same-origin' : 'cors',
        credentials: isSameOrigin ? 'same-origin' : 'omit',
      });

      if (!res.ok) return;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/json')) return;

      const contentLength = Number(res.headers.get('content-length') || 0);
      // Avoid filling phone storage with single oversized >25MB files
      if (contentLength > 25 * 1024 * 1024) return;

      await cache.put(cacheKey, res.clone());

      const list = readVideoLru().filter((item) => item.url !== cacheKey);
      list.unshift({
        url: cacheKey,
        giftId: gift.id,
        cachedAt: Date.now(),
        size: contentLength || gift.size || 0,
      });

      while (list.length > MAX_CACHED_VIDEOS) {
        const evicted = list.pop();
        if (evicted?.url) {
          await cache.delete(evicted.url);
        }
      }
      writeVideoLru(list);
    } catch {
      // Cross-origin without CORS or offline — silently skip without affecting playback
    } finally {
      activeCachePromises.delete(cacheKey);
    }
  })();

  activeCachePromises.set(cacheKey, task);
  return task;
}

export async function cacheDownloadedVideoResponse(
  url: string,
  giftId: string,
  blob: Blob,
): Promise<void> {
  if (typeof caches === 'undefined' || blob.size < 1024) return;
  const cacheKey = normalizeCacheKeyUrl(url);
  if (!cacheKey) return;
  try {
    const cache = await caches.open(VIDEO_CACHE_NAME);
    const response = new Response(blob, {
      status: 200,
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(blob.size),
      },
    });
    await cache.put(cacheKey, response);

    const list = readVideoLru().filter((item) => item.url !== cacheKey);
    list.unshift({
      url: cacheKey,
      giftId,
      cachedAt: Date.now(),
      size: blob.size,
    });
    while (list.length > MAX_CACHED_VIDEOS) {
      const evicted = list.pop();
      if (evicted?.url) {
        await cache.delete(evicted.url);
      }
    }
    writeVideoLru(list);
  } catch {
    // Ignore quota errors
  }
}

let didScheduleInitialPrewarm = false;

/**
 * Quietly caches the top featured/newest gifts (Hero & top Visual Picks) into CacheStorage
 * after initial page paint so opening them plays instantaneously (0ms).
 */
export function prewarmInitialGiftsInBackground(gifts: Gift[], maxCount = 2): void {
  if (didScheduleInitialPrewarm || !gifts || gifts.length === 0) return;
  if (typeof caches === 'undefined' || isDataSaverEnabled()) return;
  if (typeof navigator !== 'undefined') {
    if (navigator.onLine === false) return;
    const conn = (navigator as Navigator & {connection?: {effectiveType?: string}}).connection;
    if (conn?.effectiveType === '2g' || conn?.effectiveType === '3g') return;
  }
  didScheduleInitialPrewarm = true;

  const featured = gifts.filter((g) => g.featured);
  const pool = [...featured, ...gifts];
  const chosen: Gift[] = [];
  const seen = new Set<string>();
  for (const g of pool) {
    if (!g || !g.id || seen.has(g.id)) continue;
    seen.add(g.id);
    chosen.push(g);
    if (chosen.length >= maxCount) break;
  }

  const runPrewarm = () => {
    void (async () => {
      for (const gift of chosen) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
        await cacheGiftVideoInBackground(gift);
      }
    })();
  };

  if (typeof window !== 'undefined') {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: {timeout: number}) => number;
    };
    window.setTimeout(() => {
      if (typeof win.requestIdleCallback === 'function') {
        win.requestIdleCallback(runPrewarm, {timeout: 3000});
      } else {
        runPrewarm();
      }
    }, 3200);
  }
}

