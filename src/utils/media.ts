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

      if (!isPlayable) {
        finish({
          duration,
          width,
          height,
          playable: false,
          thumbnailBlob: null,
          thumbnailPreviewUrl: null,
        });
        return;
      }

      try {
        const maxDim = 480;
        const scale = Math.min(1, maxDim / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish({duration, width, height, playable: true, thumbnailBlob: null, thumbnailPreviewUrl: null});
          return;
        }
        ctx.fillStyle = '#080A0F';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        canvas.toBlob(
          (blob) => {
            if (!blob) {
              finish({duration, width, height, playable: true, thumbnailBlob: null, thumbnailPreviewUrl: null});
              return;
            }
            const previewUrl = URL.createObjectURL(blob);
            finish({
              duration,
              width,
              height,
              playable: true,
              thumbnailBlob: blob,
              thumbnailPreviewUrl: previewUrl,
            });
          },
          'image/jpeg',
          0.84,
        );
      } catch {
        finish({duration, width, height, playable: true, thumbnailBlob: null, thumbnailPreviewUrl: null});
      }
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

export function getGiftThumbnailSrc(
  gift: Pick<Gift, 'thumbnailUrl' | 'updatedAt' | 'mergedAt'> | null | undefined,
): string {
  const raw = gift?.thumbnailUrl || '';
  if (!raw) return '';
  if (!raw.startsWith('/') || raw.includes('?')) return raw;
  const tag = gift?.updatedAt || gift?.mergedAt;
  return tag ? `${raw}?v=${encodeURIComponent(tag)}` : raw;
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

