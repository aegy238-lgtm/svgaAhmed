import type {Gift, LibraryData} from '../types/gift';

const DB_NAME = 'ahmed_gift_library_db';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const LIBRARY_KEY = 'latest_library_v1';

const VIDEO_CACHE_NAME = 'ahmed-gifts-videos-v1';
const VIDEO_META_STORAGE_KEY = 'ahmed_cached_videos_lru_v1';
const MAX_CACHED_VIDEOS = 35;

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
  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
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

  const rawUrl = gift.videoUrl;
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
