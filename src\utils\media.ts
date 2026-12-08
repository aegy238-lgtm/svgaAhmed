import type {Gift} from '../types/gift';

export interface ExtractedVideoInfo {
  duration: number;
  width: number;
  height: number;
  playable: boolean;
  thumbnailBlob: Blob | null;
  thumbnailPreviewUrl: string | null;
}

/**
 * Extracts duration, dimensions, playability, and a JPEG thumbnail from a local MP4 File
 * using an offscreen video element + canvas. Never rejects — falls back cleanly.
 */
export function extractVideoMetadata(file: File): Promise<ExtractedVideoInfo> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';

    let settled = false;
    const finish = (info: ExtractedVideoInfo) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
      resolve(info);
    };

    const timer = window.setTimeout(() => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      finish({
        duration,
        width,
        height,
        playable: width > 0 && height > 0 && duration > 0,
        thumbnailBlob: null,
        thumbnailPreviewUrl: null,
      });
    }, 6000);

    const captureFrame = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      const isPlayable = width > 0 && height > 0 && duration > 0;
      // No thumbnail image generation (project size optimization): preview uses the video frame via #t=.
      finish({
        duration,
        width,
        height,
        playable: isPlayable,
        thumbnailBlob: null,
        thumbnailPreviewUrl: null,
      });
    };

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const seekTarget =
        duration > 2.0
          ? Math.min(Math.max(duration * 0.45, 2.2), 5.0)
          : duration > 0.6
            ? duration * 0.45
            : 0.05;
      try {
        video.currentTime = Math.min(seekTarget, Math.max(0, duration - 0.05));
      } catch {
        captureFrame();
      }
    };

    video.onseeked = () => {
      captureFrame();
    };

    video.onerror = () => {
      finish({duration: 0, width: 0, height: 0, playable: false, thumbnailBlob: null, thumbnailPreviewUrl: null});
    };

    video.src = objectUrl;
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / 1024 ** idx;
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDateArabic(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export function cleanFileNameToTitle(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^/.]+$/, '');
  return withoutExt.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'هدية جديدة';
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Returns a video URL seeked to a specific second to use as a visual preview frame.
 * This avoids storing/generating separate thumbnail image files.
 */
export function getGiftPreviewFrameSrc(
  gift: Pick<Gift, 'videoUrl' | 'duration'> | null | undefined,
  seekSeconds?: number,
): string {
  const url = gift?.videoUrl || '';
  if (!url) return '';
  const d = gift?.duration ?? 0;
  const t =
    typeof seekSeconds === 'number'
      ? Math.max(0, seekSeconds)
      : d > 2 ? Math.min(d * 0.25, 2.5) : d > 0.6 ? Math.max(0.1, d * 0.25) : 0.1;
  const safe = Number.isFinite(t) ? t.toFixed(2) : '0.50';
  // Preserve existing hash/query safely
  const joiner = url.includes('#') ? '' : `#t=${safe}`;
  if (joiner) return `${url}${joiner}`;
  // If URL already has a fragment, append/replace t param-like fragment is tricky; fallback to appending via query-less approach
  return url.replace(/#t=[\d.]+/, `#t=${safe}`).includes('#t=') ? url.replace(/#t=[\d.]+/, `#t=${safe}`) : `${url}&t=${safe}`;
}

// Legacy name kept as no-op source (thumbnails disabled to keep project size small)
export function getGiftThumbnailSrc(
  _gift: Pick<Gift, 'thumbnailUrl' | 'updatedAt' | 'mergedAt'> | null | undefined,
): string {
  return '';
}

const packedDataUrlCache = new Map<string, string>();
let thumbIndexPromise: Promise<Record<string, number>> | null = null;
const thumbPackPromises = new Map<number, Promise<void>>();

function loadThumbIndex(): Promise<Record<string, number>> {
  if (!thumbIndexPromise) {
    thumbIndexPromise = fetch('/thumbs/index.json')
      .then((res) => {
        const ct = res.headers.get('content-type') || '';
        return res.ok && ct.includes('application/json')
          ? (res.json() as Promise<Record<string, number>>)
          : {};
      })
      .catch(() => ({}));
  }
  return thumbIndexPromise;
}

function loadThumbPack(packNum: number): Promise<void> {
  const existing = thumbPackPromises.get(packNum);
  if (existing) return existing;
  const promise = fetch(`/thumbs/pack-${packNum}.json`)
    .then((res) => {
      const ct = res.headers.get('content-type') || '';
      return res.ok && ct.includes('application/json')
        ? (res.json() as Promise<Record<string, string>>)
        : {};
    })
    .then((entries) => {
      for (const [id, b64] of Object.entries(entries)) {
        if (typeof b64 === 'string' && b64.length > 0) {
          packedDataUrlCache.set(id, `data:image/jpeg;base64,${b64}`);
        }
      }
    })
    .catch(() => {});
  thumbPackPromises.set(packNum, promise);
  return promise;
}

export async function resolvePackedThumbDataUrl(giftId: string): Promise<string | null> {
  if (!giftId) return null;
  const cached = packedDataUrlCache.get(giftId);
  if (cached) return cached;
  const index = await loadThumbIndex();
  const packNum = index[giftId];
  if (!packNum) return null;
  await loadThumbPack(packNum);
  return packedDataUrlCache.get(giftId) ?? null;
}

