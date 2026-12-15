import type {GiftFormat} from '../types/gift';

export interface ExtractedVideoInfo {
  duration: number;
  width: number;
  height: number;
  playable: boolean;
}

export function inferGiftFormat(
  urlOrPath?: string | null,
  explicitFormat?: string | null,
): GiftFormat {
  const cleanUrl = (urlOrPath || '').split(/[?#]/)[0].trim().toLowerCase();
  if (cleanUrl.endsWith('.svga')) return 'svga';
  if (cleanUrl.endsWith('.webp')) return 'webp';
  if (cleanUrl.endsWith('.png')) return 'png';
  if (cleanUrl.endsWith('.mp4')) return 'mp4';

  const exp = (explicitFormat || '').trim().toLowerCase();
  if (exp === 'svga' || exp === 'webp' || exp === 'png' || exp === 'mp4') {
    return exp;
  }
  return 'mp4';
}

export function isAnimatedGiftFormat(format: GiftFormat): boolean {
  return format === 'mp4' || format === 'svga' || format === 'webp';
}

export function getMimeTypeForFormat(format: GiftFormat): string {
  switch (format) {
    case 'svga':
      return 'application/octet-stream';
    case 'webp':
      return 'image/webp';
    case 'png':
      return 'image/png';
    default:
      return 'video/mp4';
  }
}

/**
 * Computes the timestamp (in seconds) within a video to display as the paused outer cover.
 * Uses explicit coverTime when provided, otherwise picks a smart midpoint frame (~45% of duration).
 */
export function computeGiftCoverTime(
  duration?: number | null,
  explicitCoverTime?: number | null,
): number {
  const safeDuration =
    typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : 0;

  if (
    typeof explicitCoverTime === 'number' &&
    Number.isFinite(explicitCoverTime) &&
    explicitCoverTime > 0
  ) {
    if (safeDuration > 0.25) {
      return Number(
        Math.min(explicitCoverTime, Math.max(0.05, safeDuration - 0.12)).toFixed(2),
      );
    }
    return Number(explicitCoverTime.toFixed(2));
  }

  if (safeDuration > 2.0) {
    return Number(Math.min(Math.max(safeDuration * 0.45, 1.8), 4.5).toFixed(2));
  }
  if (safeDuration > 0.6) {
    return Number((safeDuration * 0.45).toFixed(2));
  }
  if (safeDuration > 0) {
    return Number(Math.max(0.05, safeDuration * 0.35).toFixed(2));
  }
  return 1.2;
}

export function parseCoverTimeInput(raw: string | number | null | undefined): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const str = typeof raw === 'string' ? raw.trim() : String(raw);
  if (!str) return undefined;
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0 || num >= 36000) return undefined;
  return Number(num.toFixed(2));
}

/**
 * Extracts duration, dimensions, and playability from a local MP4 File
 * without generating or storing any JPEG thumbnail images.
 */
export function extractVideoMetadata(file: File): Promise<ExtractedVideoInfo> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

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
      });
    }, 6000);

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      finish({
        duration,
        width,
        height,
        playable: width > 0 && height > 0 && duration > 0,
      });
    };

    video.onerror = () => {
      finish({duration: 0, width: 0, height: 0, playable: false});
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
