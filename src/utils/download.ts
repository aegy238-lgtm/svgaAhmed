import type {Gift, GiftFormat} from '../types/gift';
import {getMimeTypeForFormat, inferGiftFormat} from './media';
import {cacheDownloadedVideoResponse, getCachedVideoBlob} from './phoneCache';

let proxyCheckPromise: Promise<boolean> | null = null;
let cachedProxyAvailable: boolean | null = null;

export function getGiftBackendDownloadUrl(giftId: string): string {
  return `/api/gifts/${encodeURIComponent(giftId)}/download`;
}

/**
 * Checks once whether the same-origin backend MP4 download endpoint is active
 * (Node server or Cloudflare Worker) vs a pure static SPA build.
 */
export function probeBackendDownloadSupport(sampleGiftId = 'GIFT_000001'): Promise<boolean> {
  if (cachedProxyAvailable !== null) {
    return Promise.resolve(cachedProxyAvailable);
  }
  if (!proxyCheckPromise) {
    proxyCheckPromise = fetch(getGiftBackendDownloadUrl(sampleGiftId), {
      method: 'HEAD',
      cache: 'no-store',
    })
      .then((res) => {
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        const available =
          (res.ok || res.status === 404) &&
          !ct.includes('text/html') &&
          (ct.includes('video/') || ct.includes('application/json') || ct.includes('octet-stream'));
        cachedProxyAvailable = available;
        return available;
      })
      .catch(() => {
        cachedProxyAvailable = false;
        return false;
      });
  }
  return proxyCheckPromise;
}

export function isDownloadProxyKnownAvailable(): boolean {
  return cachedProxyAvailable === true;
}

/**
 * Fires a direct download link WITHOUT any prior async await so mobile browsers
 * (Android Chrome, iOS Safari, Samsung Internet, in-app browsers) keep the
 * transient user-gesture activation and hand off straight to the OS Download Manager.
 */
export function triggerSynchronousAnchorDownload(
  href: string,
  fileName: string,
  openNewTab = false,
): void {
  const a = document.createElement('a');
  a.href = href;
  if (!openNewTab) {
    a.download = fileName;
  } else {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  a.style.position = 'fixed';
  a.style.left = '-9999px';
  a.style.top = '0';
  a.style.opacity = '0';
  a.style.pointerEvents = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    if (a.parentNode) {
      a.parentNode.removeChild(a);
    }
  }, 4000);
}

/**
 * Hidden iframe trigger for multi-file downloads so page state stays intact
 * while Content-Disposition: attachment responses stream to the mobile Download Manager.
 */
function triggerHiddenIframeDownload(href: string): void {
  const iframe = document.createElement('iframe');
  iframe.src = href;
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.width = '1px';
  iframe.style.height = '1px';
  iframe.style.left = '-9999px';
  iframe.style.top = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  window.setTimeout(() => {
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }, 60000);
}

async function fetchAndSaveSameOriginBlob(
  url: string,
  giftId: string,
  fileName: string,
  format: GiftFormat,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const res = await fetch(url, {signal});
    if (!res.ok) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html') || ct.includes('application/json')) return false;
    const blob = await res.blob();
    if (blob.size < 128) return false;
    const typedBlob =
      blob.type && !blob.type.includes('text/html')
        ? blob
        : new Blob([blob], {type: getMimeTypeForFormat(format)});
    if (format === 'mp4') {
      void cacheDownloadedVideoResponse(url, giftId, typedBlob);
    }
    const objectUrl = URL.createObjectURL(typedBlob);
    triggerSynchronousAnchorDownload(objectUrl, fileName);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return false;
  }
}

/**
 * Triggers immediate download on both mobile and desktop browsers.
 * - Serves straight from phone CacheStorage if already cached (works offline!).
 * - Uses same-origin backend proxy or cached blob when online.
 * - Falls back cleanly to direct external URL in a new tab when needed.
 */
export async function downloadGiftMp4(
  gift: Gift,
  options?: {signal?: AbortSignal; isSecondaryBatchItem?: boolean},
): Promise<void> {
  const format = inferGiftFormat(gift.externalVideoUrl || gift.videoUrl, gift.format);
  const fileName = `${gift.id}.${format}`;
  const backendUrl = getGiftBackendDownloadUrl(gift.id);
  const candidateUrls = [gift.videoUrl, gift.fallbackVideoUrl, backendUrl].filter(
    (u): u is string => Boolean(u && u.trim()),
  );

  // Instant offline/cached download if already cached on the phone
  const cachedBlob = await getCachedVideoBlob(candidateUrls);
  if (cachedBlob) {
    const objectUrl = URL.createObjectURL(cachedBlob);
    triggerSynchronousAnchorDownload(objectUrl, fileName);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    return;
  }

  const localRelativeUrl =
    gift.videoUrl && !/^https?:\/\//i.test(gift.videoUrl) ? gift.videoUrl : null;

  let proxyAvailable = cachedProxyAvailable;
  if (proxyAvailable === null) {
    proxyAvailable = await probeBackendDownloadSupport(gift.id);
  }

  if (proxyAvailable) {
    if (options?.isSecondaryBatchItem) {
      triggerHiddenIframeDownload(backendUrl);
    } else {
      triggerSynchronousAnchorDownload(backendUrl, fileName);
    }
    return;
  }

  if (localRelativeUrl) {
    const ok = await fetchAndSaveSameOriginBlob(
      localRelativeUrl,
      gift.id,
      fileName,
      format,
      options?.signal,
    );
    if (ok) return;
    triggerSynchronousAnchorDownload(localRelativeUrl, fileName);
    return;
  }

  const directExternal = gift.externalVideoUrl || gift.videoUrl;
  if (directExternal) {
    triggerSynchronousAnchorDownload(directExternal, fileName, true);
    return;
  }

  throw new Error('Video source is unavailable');
}
