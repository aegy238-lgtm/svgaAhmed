const SLOT_SAFETY_TIMEOUT_MS = 1400;
const URGENT_LOCK_MAX_MS = 800;
const MAX_WARM_POOL = 8;

function getMaxConcurrentCovers(): number {
  if (typeof window !== 'undefined' && window.innerWidth < 768) {
    return 6;
  }
  return 10;
}

interface QueuedCoverTask {
  id: string;
  priority: number;
  grant: () => void;
}

const activeCoverSlots = new Map<string, number>();
const loadedCoverIds = new Set<string>();
const pendingQueue: QueuedCoverTask[] = [];
const preconnectedOrigins = new Set<string>();

let urgentPlaybackLocked = false;
let urgentLockTimer: number | null = null;

export function preconnectUrlOrigin(rawUrl?: string | null): void {
  if (typeof document === 'undefined' || !rawUrl) return;
  if (!/^https?:\/\//i.test(rawUrl)) return;
  try {
    const origin = new URL(rawUrl).origin;
    if (preconnectedOrigins.has(origin) || origin === window.location.origin) return;
    preconnectedOrigins.add(origin);

    const dnsLink = document.createElement('link');
    dnsLink.rel = 'dns-prefetch';
    dnsLink.href = origin;
    document.head.appendChild(dnsLink);

    const mediaPreLink = document.createElement('link');
    mediaPreLink.rel = 'preconnect';
    mediaPreLink.href = origin;
    document.head.appendChild(mediaPreLink);

    const preLink = document.createElement('link');
    preLink.rel = 'preconnect';
    preLink.href = origin;
    preLink.crossOrigin = 'anonymous';
    document.head.appendChild(preLink);
  } catch {
    // Ignore invalid URLs
  }
}

function flushCoverQueue(): void {
  if (urgentPlaybackLocked) return;
  const maxSlots = getMaxConcurrentCovers();

  while (activeCoverSlots.size < maxSlots && pendingQueue.length > 0) {
    pendingQueue.sort((a, b) => a.priority - b.priority);
    const next = pendingQueue.shift();
    if (!next) break;
    if (activeCoverSlots.has(next.id)) continue;

    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            releaseCoverSlot(next.id);
          }, SLOT_SAFETY_TIMEOUT_MS)
        : 0;

    activeCoverSlots.set(next.id, timer);
    next.grant();
  }
}

export function setUrgentPlaybackLock(active: boolean): void {
  if (urgentLockTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(urgentLockTimer);
    urgentLockTimer = null;
  }

  urgentPlaybackLocked = active;

  if (active && typeof window !== 'undefined') {
    urgentLockTimer = window.setTimeout(() => {
      urgentPlaybackLocked = false;
      urgentLockTimer = null;
      flushCoverQueue();
    }, URGENT_LOCK_MAX_MS);
  } else if (!active) {
    flushCoverQueue();
  }
}

export function hasLoadedCover(giftId: string): boolean {
  return loadedCoverIds.has(giftId);
}

export function rememberLoadedCover(giftId: string): void {
  loadedCoverIds.add(giftId);
  releaseCoverSlot(giftId);
}

export function releaseCoverSlot(giftId: string): void {
  const pendingIdx = pendingQueue.findIndex((item) => item.id === giftId);
  if (pendingIdx !== -1) {
    pendingQueue.splice(pendingIdx, 1);
  }

  const timer = activeCoverSlots.get(giftId);
  if (timer !== undefined) {
    if (timer && typeof window !== 'undefined') {
      window.clearTimeout(timer);
    }
    activeCoverSlots.delete(giftId);
    flushCoverQueue();
  }
}

export function acquireCoverSlot(
  giftId: string,
  priority: number,
  grant: () => void,
): () => void {
  if (loadedCoverIds.has(giftId)) {
    grant();
    return () => {};
  }

  const existingIdx = pendingQueue.findIndex((item) => item.id === giftId);
  if (existingIdx !== -1) {
    pendingQueue.splice(existingIdx, 1);
  }

  if (activeCoverSlots.has(giftId)) {
    grant();
    return () => releaseCoverSlot(giftId);
  }

  if (!urgentPlaybackLocked && activeCoverSlots.size < getMaxConcurrentCovers()) {
    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            releaseCoverSlot(giftId);
          }, SLOT_SAFETY_TIMEOUT_MS)
        : 0;
    activeCoverSlots.set(giftId, timer);
    grant();
  } else {
    pendingQueue.push({id: giftId, priority, grant});
  }

  return () => releaseCoverSlot(giftId);
}

interface WarmPoolEntry {
  url: string;
  video: HTMLVideoElement;
  lastUsed: number;
}

const warmPool: WarmPoolEntry[] = [];
let warmContainer: HTMLDivElement | null = null;
let warmCounter = 0;

function ensureWarmContainer(): HTMLDivElement | null {
  if (typeof document === 'undefined') return null;
  if (warmContainer && document.body.contains(warmContainer)) {
    return warmContainer;
  }
  const div = document.createElement('div');
  div.setAttribute('aria-hidden', 'true');
  div.style.position = 'fixed';
  div.style.width = '1px';
  div.style.height = '1px';
  div.style.left = '-9999px';
  div.style.top = '0';
  div.style.opacity = '0';
  div.style.pointerEvents = 'none';
  div.style.overflow = 'hidden';
  document.body.appendChild(div);
  warmContainer = div;
  return div;
}

/**
 * Pre-buffers the start (t=0) of an MP4 video using an LRU pool
 * of native <video> elements (works seamlessly even without CORS).
 */
export function warmVideoUrl(rawUrl?: string | null): void {
  if (typeof document === 'undefined' || !rawUrl) return;
  if (typeof navigator !== 'undefined') {
    if (navigator.onLine === false) return;
    const conn = (navigator as Navigator & {connection?: {saveData?: boolean}}).connection;
    if (conn?.saveData) return;
  }
  const cleanUrl = rawUrl.split('#')[0].trim();
  if (!cleanUrl || cleanUrl.startsWith('blob:')) return;

  preconnectUrlOrigin(cleanUrl);

  const existing = warmPool.find((item) => item.url === cleanUrl);
  if (existing) {
    existing.lastUsed = ++warmCounter;
    return;
  }

  const container = ensureWarmContainer();
  if (!container) return;

  let targetEntry: WarmPoolEntry;
  if (warmPool.length < MAX_WARM_POOL) {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.style.width = '1px';
    video.style.height = '1px';
    container.appendChild(video);
    targetEntry = {url: cleanUrl, video, lastUsed: ++warmCounter};
    warmPool.push(targetEntry);
  } else {
    warmPool.sort((a, b) => a.lastUsed - b.lastUsed);
    targetEntry = warmPool[0];
    targetEntry.url = cleanUrl;
    targetEntry.lastUsed = ++warmCounter;
  }

  targetEntry.video.src = cleanUrl;
  targetEntry.video.load();
}

export function pauseOtherWarmVideos(activeUrl?: string | null): void {
  const cleanActive = activeUrl ? activeUrl.split('#')[0].trim() : '';
  for (const entry of warmPool) {
    if (!entry.url || entry.url === cleanActive) continue;
    try {
      entry.video.pause();
      entry.video.removeAttribute('src');
      entry.video.load();
      entry.url = '';
    } catch {
      // Ignore cleanup errors
    }
  }
}

export function warmBatchUrls(urls: Array<string | null | undefined>): void {
  for (const url of urls) {
    if (url) warmVideoUrl(url);
  }
}
