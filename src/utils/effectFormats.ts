import type {Gift} from '../types/gift';

export type EffectFormatId =
  | 'pag'
  | 'svga'
  | 'lottie'
  | 'vap'
  | 'yyeva'
  | 'dual-channel'
  | 'gif'
  | 'webp'
  | 'apng'
  | 'mp4'
  | 'mov';

export type DualChannelLayout = 'auto' | 'rgb-left' | 'alpha-left' | 'rgb-top' | 'alpha-top';

export interface DualChannelBoxMeta {
  kind: 'vapc' | 'yyeva' | 'manual';
  videoWidth: number;
  videoHeight: number;
  renderWidth: number;
  renderHeight: number;
  fps?: number;
  totalFrames?: number;
  rgbFrame: [number, number, number, number]; // [x, y, w, h] in pixels
  alphaFrame: [number, number, number, number]; // [x, y, w, h] in pixels
  rawJson?: Record<string, unknown>;
}

export interface EffectFormatMeta {
  id: EffectFormatId;
  label: string;
  shortLabel: string;
  extensions: string[];
  accept: string;
  alphaSupport: string;
  alphaSupportEn: string;
  descriptionAr: string;
  descriptionEn: string;
  engineAr: string;
  engineEn: string;
}

export const EFFECT_FORMATS: EffectFormatMeta[] = [
  {
    id: 'pag',
    label: 'PAG',
    shortLabel: 'PAG',
    extensions: ['.pag'],
    accept: '.pag',
    alphaSupport: 'شفافية كاملة (WASM + WebGL)',
    alphaSupportEn: 'Full Alpha (WASM + WebGL)',
    descriptionAr:
      'صيغة Portable Animated Graphics عالية الأداء من Tencent لعرض هدايا After Effects بالمتجهات والفيديو والشفافية.',
    descriptionEn:
      'High-performance Portable Animated Graphics format rendering After Effects vectors, video, and alpha via WebAssembly.',
    engineAr: 'محرك libpag WASM + WebGL',
    engineEn: 'libpag WASM + WebGL',
  },
  {
    id: 'svga',
    label: 'SVGA',
    shortLabel: 'SVGA',
    extensions: ['.svga'],
    accept: '.svga',
    alphaSupport: 'شفافية كاملة (متجهات + Bitmaps)',
    alphaSupportEn: 'Full Alpha (Vectors + Bitmaps)',
    descriptionAr:
      'ملفات SVGA المضغوطة الخاصة بهدايا البث المباشر وغرف الصوت، تعمل بإطارات خفيفة وسلسة مع الشفافية.',
    descriptionEn:
      'Compact SVGA vector & sprite animation archives built for live-streaming and voice-room gifts.',
    engineAr: 'مشغل SVGA Web Player',
    engineEn: 'SVGA Web Player',
  },
  {
    id: 'lottie',
    label: 'Lottie',
    shortLabel: 'Lottie',
    extensions: ['.json', '.lottie'],
    accept: '.json,.lottie,application/json',
    alphaSupport: 'شفافية SVG / Canvas نقية',
    alphaSupportEn: 'Pure SVG / Canvas Alpha',
    descriptionAr:
      'رسوميات Lottie المتجهية بصيغة JSON الدقيقة لكل الشاشات مع تحكم بالسرعة والتكرار وشريط التقدم.',
    descriptionEn:
      'Resolution-independent Lottie JSON vector animations with live speed, loop, and timeline scrubbing.',
    engineAr: 'محرك Lottie Web SVG/Canvas',
    engineEn: 'lottie-web SVG Renderer',
  },
  {
    id: 'vap',
    label: 'VAP',
    shortLabel: 'VAP',
    extensions: ['.mp4'],
    accept: '.mp4,video/mp4',
    alphaSupport: 'دمج Alpha من صندوق vapc داخل MP4',
    alphaSupportEn: 'MP4 vapc Alpha Compositing',
    descriptionAr:
      'تقنية Video Animation Player التي تحفظ بيانات الـ RGB وقناة الشفافية Alpha مع إحداثيات صندوق vapc داخل MP4.',
    descriptionEn:
      'Tencent VAP MP4 effect with embedded vapc atom metadata separating RGB color and Alpha matte.',
    engineAr: 'مستخرج vapc + Shader WebGL',
    engineEn: 'vapc Box Parser + WebGL Shader',
  },
  {
    id: 'yyeva',
    label: 'YYEVA',
    shortLabel: 'YYEVA',
    extensions: ['.mp4'],
    accept: '.mp4,video/mp4',
    alphaSupport: 'دمج Alpha من صندوق yyeva داخل MP4',
    alphaSupportEn: 'MP4 yyeva Alpha Compositing',
    descriptionAr:
      'تنسيق YYEVA المتطور لهدايا البث المباشر مع دعم قراءة إحداثيات yyeva ودمج الشفافية بالزمن الحقيقي.',
    descriptionEn:
      'YYEVA live gift MP4 format with yyeva metadata atom extraction and real-time WebGL alpha blending.',
    engineAr: 'مستخرج yyeva + Shader WebGL',
    engineEn: 'yyeva Atom Parser + WebGL Shader',
  },
  {
    id: 'dual-channel',
    label: 'Dual Channel',
    shortLabel: 'Dual',
    extensions: ['.mp4', '.webm', '.mov'],
    accept: '.mp4,.webm,.mov,video/mp4,video/webm,video/quicktime',
    alphaSupport: 'دمج RGB + Alpha بترتيب يدوي أو تلقائي',
    alphaSupportEn: 'Split RGB + Alpha WebGL Blend',
    descriptionAr:
      'فيديوهات القناة المزدوجة (نصف للألوان ونصف لقناع الشفافية Alpha) مع إمكانية التبديل بين الدمج والقنوات المنفصلة.',
    descriptionEn:
      'Side-by-side or stacked RGB + Alpha matte video streams composited into clean transparent effects.',
    engineAr: 'معالج Dual-Channel WebGL',
    engineEn: 'Dual-Channel WebGL Compositor',
  },
  {
    id: 'gif',
    label: 'GIF',
    shortLabel: 'GIF',
    extensions: ['.gif'],
    accept: '.gif,image/gif',
    alphaSupport: 'شفافية 1-Bit (GIF89a)',
    alphaSupportEn: '1-Bit Index Alpha (GIF89a)',
    descriptionAr:
      'صور GIF المتحركة الكلاسيكية المتوافقة مع جميع المنصات مع تحليل عدد الإطارات والأبعاد الفعلية.',
    descriptionEn:
      'Animated GIF89a/GIF87a effects with binary header inspection for dimensions and frame count.',
    engineAr: 'عرض مباشر + فاحص GIF89a',
    engineEn: 'Native Decoder + GIF89a Inspector',
  },
  {
    id: 'webp',
    label: 'WebP',
    shortLabel: 'WebP',
    extensions: ['.webp'],
    accept: '.webp,image/webp',
    alphaSupport: 'شفافية 8-Bit Lossy / Lossless',
    alphaSupportEn: '8-Bit Alpha Transparency',
    descriptionAr:
      'ملفات WebP المتحركة عالية الكفاءة بحجم صغير وشفافية كاملة 8-bit لإطارات وملصقات البث.',
    descriptionEn:
      'Animated WebP with 8-bit alpha channel and RIFF VP8X/ANIM metadata inspection.',
    engineAr: 'عرض مباشر + فاحص RIFF WebP',
    engineEn: 'Native Decoder + RIFF WebP Inspector',
  },
  {
    id: 'apng',
    label: 'APNG',
    shortLabel: 'APNG',
    extensions: ['.apng', '.png'],
    accept: '.apng,.png,image/apng,image/png',
    alphaSupport: 'شفافية RGBA كاملة 24/32-Bit',
    alphaSupportEn: 'Full 32-Bit RGBA Transparency',
    descriptionAr:
      'صور PNG المتحركة (APNG) بنقاء ألوان RGBA كامل دون فقدان جودة الحواف، مثالية للأوسمة والإطارات.',
    descriptionEn:
      'Animated PNG (acTL/fcTL/fdAT) with lossless 32-bit RGBA transparency and crisp alpha edges.',
    engineAr: 'عرض مباشر + فاحص acTL APNG',
    engineEn: 'Native Decoder + acTL Chunk Inspector',
  },
  {
    id: 'mp4',
    label: 'MP4',
    shortLabel: 'MP4',
    extensions: ['.mp4', '.m4v'],
    accept: '.mp4,.m4v,video/mp4',
    alphaSupport: 'فيديو قياسي H.264 / H.265',
    alphaSupportEn: 'Standard H.264 / HEVC Video',
    descriptionAr:
      'ملفات فيديو MP4 القياسية للهدايا الكاملة والدخوليات مع تحكم في السرعة والتكرار والصوت والأبعاد.',
    descriptionEn:
      'Standard MP4 H.264/HEVC full-screen effects with speed, loop, mute, and frame-seek controls.',
    engineAr: 'مشغل HTML5 Video عالي الدقة',
    engineEn: 'HD HTML5 Video Engine',
  },
  {
    id: 'mov',
    label: 'MOV',
    shortLabel: 'MOV',
    extensions: ['.mov'],
    accept: '.mov,video/quicktime',
    alphaSupport: 'QuickTime / HEVC Alpha (سفاري)',
    alphaSupportEn: 'QuickTime / HEVC Alpha',
    descriptionAr:
      'ملفات Apple QuickTime (.mov) لبرامج المونتاج وتأثيرات After Effects مع دعم التشغيل وفحص الكودك.',
    descriptionEn:
      'QuickTime .mov containers from After Effects & motion workflows with codec playback diagnostics.',
    engineAr: 'مشغل QuickTime / Media Engine',
    engineEn: 'QuickTime Media Engine',
  },
];

export const FORMAT_META_MAP = new Map<EffectFormatId, EffectFormatMeta>(
  EFFECT_FORMATS.map((f) => [f.id, f]),
);

export interface StudioEffectItem {
  id: string;
  name: string;
  format: EffectFormatId;
  sourceKind: 'demo' | 'upload' | 'url' | 'library';
  url?: string;
  file?: File;
  arrayBuffer?: ArrayBuffer;
  lottieData?: Record<string, unknown>;
  sizeBytes?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  fps?: number;
  framesCount?: number;
  hasAlpha?: boolean;
  dualBoxMeta?: DualChannelBoxMeta | null;
  dualLayout?: DualChannelLayout;
  extraNotes?: string[];
  isBuiltInDemo?: boolean;
}

export function formatBytesCompact(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function resolveRemoteEffectProxyUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return trimmed;
  if (
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('/') ||
    (typeof window !== 'undefined' && trimmed.startsWith(window.location.origin))
  ) {
    return trimmed;
  }
  return `/api/proxy-effect?url=${encodeURIComponent(trimmed)}`;
}

// ============================================================================
// Pure-TS Binary Parsers (MP4 vapc/yyeva, GIF, WebP, APNG, Lottie)
// ============================================================================

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  const end = Math.min(bytes.length, start + len);
  for (let i = start; i < end; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readU16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0;
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8)) >>> 0;
}

function readU24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)) >>> 0;
}

function tryParseJsonFromBytes(slice: Uint8Array): Record<string, unknown> | null {
  try {
    const text = new TextDecoder('utf-8', {fatal: false}).decode(slice);
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace === -1 || lastBrace <= firstBrace) return null;
    const candidate = text.slice(firstBrace, lastBrace + 1);
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function tryDecodeBase64Bytes(slice: Uint8Array): Uint8Array | null {
  try {
    const text = new TextDecoder('ascii', {fatal: false}).decode(slice).trim();
    if (!text || text.length < 8 || !/^[A-Za-z0-9+/=\r\n]+$/.test(text)) return null;
    const clean = text.replace(/[\r\n]/g, '');
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function tryInflateBytes(slice: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  for (const algo of ['deflate', 'deflate-raw'] as const) {
    try {
      const ds = new DecompressionStream(algo);
      const readPromise = new Response(ds.readable).arrayBuffer();
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(slice.byteLength);
      copy.set(slice);
      await writer.write(copy);
      await writer.close();
      const buf = await readPromise;
      if (buf.byteLength > 0) return new Uint8Array(buf);
    } catch {
      // Try next algorithm
    }
  }
  return null;
}

function parseFrameTuple(val: unknown): [number, number, number, number] | null {
  if (!Array.isArray(val) || val.length < 4) return null;
  const nums = val.slice(0, 4).map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

export async function inspectMp4AlphaBoxes(
  bytes: Uint8Array,
): Promise<DualChannelBoxMeta | null> {
  if (bytes.length < 16) return null;
  const CONTAINER_TYPES = new Set([
    'moov',
    'udta',
    'meta',
    'ilst',
    'trak',
    'mdia',
    'minf',
    'stbl',
  ]);
  const found: Array<{type: string; payload: Uint8Array}> = [];

  const scan = (start: number, end: number, depth: number) => {
    if (depth > 7) return;
    let pos = start;
    while (pos + 8 <= end) {
      let size = readU32BE(bytes, pos);
      const type = readAscii(bytes, pos + 4, 4);
      let headerSize = 8;

      if (size === 1) {
        if (pos + 16 > end) break;
        const hi = readU32BE(bytes, pos + 8);
        const lo = readU32BE(bytes, pos + 12);
        size = hi * 4294967296 + lo;
        headerSize = 16;
      } else if (size === 0) {
        size = end - pos;
      }

      if (size < headerSize || pos + size > end) break;

      const boxEnd = pos + size;
      if (type === 'vapc') {
        found.push({
          type: 'vapc',
          payload: bytes.subarray(pos + headerSize, boxEnd),
        });
      } else if (type === 'yyev' || type === 'free' || type === 'uuid' || type === 'data') {
        const payload = bytes.subarray(pos + headerSize, boxEnd);
        if (type === 'yyev' || payload.length >= 16) {
          found.push({
            type: type === 'yyev' ? 'yyeva' : 'candidate',
            payload,
          });
        }
      } else if (CONTAINER_TYPES.has(type) || type === '©cmt') {
        const innerStart =
          type === 'meta' && pos + headerSize + 4 <= boxEnd ? pos + headerSize + 4 : pos + headerSize;
        scan(innerStart, boxEnd, depth + 1);
      }
      pos = boxEnd;
    }
  };

  scan(0, bytes.length, 0);

  // Fallback raw signature search if atoms reside outside standard moov/udta hierarchy
  if (found.length === 0) {
    const markerSearch = (marker: string) => {
      const m0 = marker.charCodeAt(0);
      const m1 = marker.charCodeAt(1);
      const m2 = marker.charCodeAt(2);
      const m3 = marker.charCodeAt(3);
      for (let i = 4; i + 8 < bytes.length; i += 1) {
        if (bytes[i] === m0 && bytes[i + 1] === m1 && bytes[i + 2] === m2 && bytes[i + 3] === m3) {
          const boxSize = readU32BE(bytes, i - 4);
          if (boxSize >= 12 && boxSize <= 2 * 1024 * 1024 && i - 4 + boxSize <= bytes.length) {
            return bytes.subarray(i + 4, i - 4 + boxSize);
          }
        }
      }
      return null;
    };

    const vapcPayload = markerSearch('vapc');
    if (vapcPayload) found.push({type: 'vapc', payload: vapcPayload});
    const yyevPayload = markerSearch('yyev');
    if (yyevPayload) found.push({type: 'yyeva', payload: yyevPayload});
  }

  for (const item of found) {
    let json = tryParseJsonFromBytes(item.payload);
    if (!json && item.payload.length > 4) {
      const inflated = await tryInflateBytes(item.payload);
      if (inflated) json = tryParseJsonFromBytes(inflated);
    }
    if (!json && item.payload.length > 8) {
      const b64 = tryDecodeBase64Bytes(item.payload);
      if (b64) {
        json = tryParseJsonFromBytes(b64);
        if (!json) {
          const inflatedB64 = await tryInflateBytes(b64);
          if (inflatedB64) json = tryParseJsonFromBytes(inflatedB64);
        }
      }
    }

    // Determine whether candidate box actually contains a VAP or YYEVA descriptor
    let resolvedType = item.type;
    if (resolvedType === 'candidate') {
      if (json && typeof json.info === 'object' && json.info !== null) {
        resolvedType = 'vapc';
      } else if (
        json &&
        (typeof json.descript === 'object' ||
          json.isEffect !== undefined ||
          (json.rgbFrame && json.alphaFrame))
      ) {
        resolvedType = 'yyeva';
      } else {
        continue;
      }
    }

    if (resolvedType === 'vapc') {
      const info = (json?.info && typeof json.info === 'object'
        ? json.info
        : json) as Record<string, unknown> | null;
      const vw = Number(info?.videoW || info?.vw || 0);
      const vh = Number(info?.videoH || info?.vh || 0);
      const rw = Number(info?.w || 0);
      const rh = Number(info?.h || 0);
      const rgbFrame = parseFrameTuple(info?.rgbFrame);
      const alphaFrame = parseFrameTuple(info?.aFrame || info?.alphaFrame);

      if (rgbFrame && alphaFrame) {
        return {
          kind: 'vapc',
          videoWidth: vw || Math.max(rgbFrame[0] + rgbFrame[2], alphaFrame[0] + alphaFrame[2]),
          videoHeight: vh || Math.max(rgbFrame[1] + rgbFrame[3], alphaFrame[1] + alphaFrame[3]),
          renderWidth: rw || rgbFrame[2],
          renderHeight: rh || rgbFrame[3],
          fps: Number(info?.fps || 0) || undefined,
          totalFrames: Number(info?.f || 0) || undefined,
          rgbFrame,
          alphaFrame,
          rawJson: json || undefined,
        };
      }
      return {
        kind: 'vapc',
        videoWidth: vw || 1000,
        videoHeight: vh || 500,
        renderWidth: rw || 500,
        renderHeight: rh || 500,
        rgbFrame: [0, 0, 500, 500],
        alphaFrame: [500, 0, 500, 500],
        rawJson: json || undefined,
      };
    }

    if (resolvedType === 'yyeva') {
      const descript = (json?.descript && typeof json.descript === 'object'
        ? json.descript
        : json) as Record<string, unknown> | null;
      const vw = Number(descript?.width || 0);
      const vh = Number(descript?.height || 0);
      const rgbFrame = parseFrameTuple(descript?.rgbFrame);
      const alphaFrame = parseFrameTuple(descript?.alphaFrame || descript?.aFrame);
      if (rgbFrame && alphaFrame) {
        return {
          kind: 'yyeva',
          videoWidth: vw || Math.max(rgbFrame[0] + rgbFrame[2], alphaFrame[0] + alphaFrame[2]),
          videoHeight: vh || Math.max(rgbFrame[1] + rgbFrame[3], alphaFrame[1] + alphaFrame[3]),
          renderWidth: Number(descript?.effectWidth || rgbFrame[2]) || rgbFrame[2],
          renderHeight: Number(descript?.effectHeight || rgbFrame[3]) || rgbFrame[3],
          fps: Number(descript?.fps || 0) || undefined,
          totalFrames: Number(descript?.frames || descript?.totalFrames || 0) || undefined,
          rgbFrame,
          alphaFrame,
          rawJson: json || undefined,
        };
      }
      return {
        kind: 'yyeva',
        videoWidth: vw || 1000,
        videoHeight: vh || 500,
        renderWidth: vw ? Math.floor(vw / 2) : 500,
        renderHeight: vh || 500,
        rgbFrame: [0, 0, vw ? Math.floor(vw / 2) : 500, vh || 500],
        alphaFrame: [vw ? Math.floor(vw / 2) : 500, 0, vw ? Math.floor(vw / 2) : 500, vh || 500],
        rawJson: json || undefined,
      };
    }
  }

  return null;
}

export function parseGifHeader(bytes: Uint8Array): {
  width: number;
  height: number;
  framesCount: number;
  version: string;
} | null {
  if (bytes.length < 13) return null;
  const sig = readAscii(bytes, 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null;
  const width = readU16LE(bytes, 6);
  const height = readU16LE(bytes, 8);
  let frames = 0;
  for (let i = 10; i + 2 < bytes.length; i += 1) {
    if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 0x04) {
      frames += 1;
    }
  }
  return {
    width,
    height,
    framesCount: Math.max(1, frames),
    version: sig,
  };
}

export function parseWebpHeader(bytes: Uint8Array): {
  width: number;
  height: number;
  animated: boolean;
  hasAlpha: boolean;
  framesCount: number;
} | null {
  if (bytes.length < 24) return null;
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') return null;

  let width = 0;
  let height = 0;
  let animated = false;
  let hasAlpha = false;
  let framesCount = 0;

  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const fourcc = readAscii(bytes, pos, 4);
    const chunkSize =
      (bytes[pos + 4] |
        (bytes[pos + 5] << 8) |
        (bytes[pos + 6] << 16) |
        (bytes[pos + 7] << 24)) >>>
      0;
    const dataStart = pos + 8;

    if (fourcc === 'VP8X' && dataStart + 10 <= bytes.length) {
      const flags = bytes[dataStart];
      hasAlpha = Boolean(flags & 0x10);
      animated = Boolean(flags & 0x02);
      width = readU24LE(bytes, dataStart + 4) + 1;
      height = readU24LE(bytes, dataStart + 7) + 1;
    } else if (fourcc === 'ANIM') {
      animated = true;
    } else if (fourcc === 'ANMF') {
      framesCount += 1;
    } else if (fourcc === 'VP8L' && dataStart + 5 <= bytes.length && width === 0) {
      const b1 = bytes[dataStart + 1];
      const b2 = bytes[dataStart + 2];
      const b3 = bytes[dataStart + 3];
      const b4 = bytes[dataStart + 4];
      width = 1 + (((b2 & 0x3f) << 8) | b1);
      height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
      hasAlpha = Boolean(b4 & 0x10);
    } else if (fourcc === 'VP8 ' && dataStart + 10 <= bytes.length && width === 0) {
      width = readU16LE(bytes, dataStart + 6) & 0x3fff;
      height = readU16LE(bytes, dataStart + 8) & 0x3fff;
    }

    const padded = chunkSize + (chunkSize & 1);
    if (padded === 0) break;
    pos = dataStart + padded;
  }

  return {
    width,
    height,
    animated,
    hasAlpha,
    framesCount: Math.max(animated ? 1 : 0, framesCount),
  };
}

export function parsePngApngHeader(bytes: Uint8Array): {
  width: number;
  height: number;
  isAnimated: boolean;
  framesCount: number;
  plays: number;
  hasAlpha: boolean;
} | null {
  if (bytes.length < 33) return null;
  if (
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    return null;
  }
  let width = 0;
  let height = 0;
  let hasAlpha = false;
  let isAnimated = false;
  let framesCount = 1;
  let plays = 0;

  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const len = readU32BE(bytes, pos);
    const type = readAscii(bytes, pos + 4, 4);
    const dataStart = pos + 8;

    if (type === 'IHDR' && dataStart + 13 <= bytes.length) {
      width = readU32BE(bytes, dataStart);
      height = readU32BE(bytes, dataStart + 4);
      const colorType = bytes[dataStart + 9];
      hasAlpha = colorType === 4 || colorType === 6;
    } else if (type === 'acTL' && dataStart + 8 <= bytes.length) {
      isAnimated = true;
      framesCount = readU32BE(bytes, dataStart);
      plays = readU32BE(bytes, dataStart + 4);
    } else if (type === 'tRNS') {
      hasAlpha = true;
    } else if (type === 'IEND') {
      break;
    }
    pos = dataStart + len + 4;
  }

  return {width, height, isAnimated, framesCount, plays, hasAlpha};
}

export function parseLottieMeta(json: Record<string, unknown>): {
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  framesCount: number;
  layersCount: number;
} {
  const w = Number(json.w || 512);
  const h = Number(json.h || 512);
  const fr = Number(json.fr || 30);
  const ip = Number(json.ip || 0);
  const op = Number(json.op || 60);
  const framesCount = Math.max(1, Math.round(op - ip));
  const durationSec = fr > 0 ? Number((framesCount / fr).toFixed(2)) : 0;
  const layersCount = Array.isArray(json.layers) ? json.layers.length : 0;
  return {
    width: Number.isFinite(w) ? w : 512,
    height: Number.isFinite(h) ? h : 512,
    fps: Number.isFinite(fr) ? fr : 30,
    durationSec,
    framesCount,
    layersCount,
  };
}

export async function inspectAndBuildEffectItem(options: {
  id: string;
  name: string;
  preferredFormat?: EffectFormatId;
  file?: File;
  url?: string;
  arrayBuffer?: ArrayBuffer;
}): Promise<StudioEffectItem> {
  const {id, name, preferredFormat, file, url} = options;
  const lowerName = (file?.name || url || name).split(/[?#]/)[0].toLowerCase();

  let arrayBuffer = options.arrayBuffer;
  if (!arrayBuffer && file) {
    arrayBuffer = await file.arrayBuffer();
  }

  const bytes = arrayBuffer ? new Uint8Array(arrayBuffer) : null;
  let detected: EffectFormatId = preferredFormat || 'mp4';

  // 1. Magic byte + extension inspection
  if (lowerName.endsWith('.pag') || (bytes && readAscii(bytes, 0, 3) === 'PAG')) {
    detected = 'pag';
  } else if (lowerName.endsWith('.svga')) {
    detected = 'svga';
  } else if (lowerName.endsWith('.json') || lowerName.endsWith('.lottie')) {
    detected = 'lottie';
  } else if (lowerName.endsWith('.gif') || (bytes && parseGifHeader(bytes))) {
    detected = 'gif';
  } else if (lowerName.endsWith('.webp') || (bytes && parseWebpHeader(bytes))) {
    detected = 'webp';
  } else if (lowerName.endsWith('.apng')) {
    detected = 'apng';
  } else if (lowerName.endsWith('.png') || (bytes && parsePngApngHeader(bytes))) {
    detected = 'apng';
  } else if (lowerName.endsWith('.mov')) {
    detected = 'mov';
  } else if (bytes && bytes.length >= 16 && readAscii(bytes, 4, 4) === 'ftyp') {
    const brand = readAscii(bytes, 8, 4);
    if (brand === 'qt  ') {
      detected = 'mov';
    } else {
      const boxMeta = await inspectMp4AlphaBoxes(bytes);
      if (boxMeta?.kind === 'vapc') detected = 'vap';
      else if (boxMeta?.kind === 'yyeva') detected = 'yyeva';
      else if (
        preferredFormat === 'vap' ||
        preferredFormat === 'yyeva' ||
        preferredFormat === 'dual-channel' ||
        /dual|alpha|matte|vap|yyeva/i.test(lowerName)
      ) {
        detected = preferredFormat || 'dual-channel';
      } else {
        detected = 'mp4';
      }
    }
  } else if (lowerName.endsWith('.webm')) {
    detected = preferredFormat === 'dual-channel' ? 'dual-channel' : 'mp4';
  } else if (lowerName.endsWith('.mp4')) {
    if (
      preferredFormat === 'vap' ||
      preferredFormat === 'yyeva' ||
      preferredFormat === 'dual-channel'
    ) {
      detected = preferredFormat;
    } else {
      detected = 'mp4';
    }
  }

  const base: StudioEffectItem = {
    id,
    name,
    format: detected,
    sourceKind: file ? 'upload' : 'url',
    file,
    url: file ? URL.createObjectURL(file) : url,
    arrayBuffer,
    sizeBytes: file?.size ?? arrayBuffer?.byteLength,
  };

  if (detected === 'lottie' && bytes) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
      const meta = parseLottieMeta(parsed);
      return {
        ...base,
        lottieData: parsed,
        width: meta.width,
        height: meta.height,
        fps: meta.fps,
        durationSec: meta.durationSec,
        framesCount: meta.framesCount,
        hasAlpha: true,
        extraNotes: [`${meta.layersCount} layers`],
      };
    } catch {
      return base;
    }
  }

  if (detected === 'gif' && bytes) {
    const gif = parseGifHeader(bytes);
    if (gif) {
      return {
        ...base,
        width: gif.width,
        height: gif.height,
        framesCount: gif.framesCount,
        hasAlpha: true,
        extraNotes: [gif.version],
      };
    }
  }

  if (detected === 'webp' && bytes) {
    const webp = parseWebpHeader(bytes);
    if (webp) {
      return {
        ...base,
        width: webp.width,
        height: webp.height,
        framesCount: webp.framesCount || 1,
        hasAlpha: webp.hasAlpha,
        extraNotes: [webp.animated ? 'Animated WebP' : 'Static WebP'],
      };
    }
  }

  if (detected === 'apng' && bytes) {
    const png = parsePngApngHeader(bytes);
    if (png) {
      return {
        ...base,
        width: png.width,
        height: png.height,
        framesCount: png.framesCount,
        hasAlpha: png.hasAlpha,
        extraNotes: [png.isAnimated ? 'acTL APNG' : 'PNG Image'],
      };
    }
  }

  if (
    (detected === 'vap' || detected === 'yyeva' || detected === 'dual-channel') &&
    bytes
  ) {
    const boxMeta = await inspectMp4AlphaBoxes(bytes);
    if (boxMeta) {
      return {
        ...base,
        width: boxMeta.renderWidth,
        height: boxMeta.renderHeight,
        fps: boxMeta.fps,
        framesCount: boxMeta.totalFrames,
        hasAlpha: true,
        dualBoxMeta: boxMeta,
        dualLayout: 'auto',
        extraNotes: [`${boxMeta.kind.toUpperCase()} Box Detected`],
      };
    }
    return {
      ...base,
      hasAlpha: true,
      dualLayout: 'rgb-left',
      extraNotes: ['Manual Split Layout'],
    };
  }

  return base;
}

// ============================================================================
// Pure-TS Real Sample Binary Generators (so every one of the 11 tabs runs live)
// ============================================================================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i += 1) {
    s1 = (s1 + bytes[i]) % MOD;
    s2 = (s2 + s1) % MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535;
  const numBlocks = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
  let p = 0;
  out[p++] = 0x78;
  out[p++] = 0x01;

  let offset = 0;
  for (let b = 0; b < numBlocks; b += 1) {
    const len = Math.min(MAX_BLOCK, raw.length - offset);
    const isLast = b === numBlocks - 1 ? 1 : 0;
    out[p++] = isLast;
    out[p++] = len & 0xff;
    out[p++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[p++] = nlen & 0xff;
    out[p++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(offset, offset + len), p);
      p += len;
      offset += len;
    }
  }

  const adler = adler32(raw);
  out[p++] = (adler >>> 24) & 0xff;
  out[p++] = (adler >>> 16) & 0xff;
  out[p++] = (adler >>> 8) & 0xff;
  out[p++] = adler & 0xff;
  return out;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const len = data.length;
  out[0] = (len >>> 24) & 0xff;
  out[1] = (len >>> 16) & 0xff;
  out[2] = (len >>> 8) & 0xff;
  out[3] = len & 0xff;
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + len));
  const cOff = 8 + len;
  out[cOff] = (crc >>> 24) & 0xff;
  out[cOff + 1] = (crc >>> 16) & 0xff;
  out[cOff + 2] = (crc >>> 8) & 0xff;
  out[cOff + 3] = crc & 0xff;
  return out;
}

function concatUint8Arrays(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function renderRgbaFrameToScanlines(
  width: number,
  height: number,
  drawPixel: (x: number, y: number) => [number, number, number, number],
): Uint8Array {
  const stride = 1 + width * 4;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = drawPixel(x, y);
      const px = rowStart + 1 + x * 4;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }
  return zlibStore(raw);
}

function buildStaticPngBytes(
  width: number,
  height: number,
  drawPixel: (x: number, y: number) => [number, number, number, number],
): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = renderRgbaFrameToScanlines(width, height, drawPixel);
  return concatUint8Arrays([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', new Uint8Array(0)),
  ]);
}

function generateAnimatedApngBlob(): {blob: Blob; bytes: Uint8Array} {
  const width = 96;
  const height = 96;
  const frames = 16;
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA

  const actl = new Uint8Array(8);
  new DataView(actl.buffer).setUint32(0, frames);
  new DataView(actl.buffer).setUint32(4, 0); // infinite loop

  const chunks: Uint8Array[] = [sig, makePngChunk('IHDR', ihdr), makePngChunk('acTL', actl)];
  let seq = 0;

  const makeFctl = (frameIdx: number) => {
    const fctl = new Uint8Array(26);
    const view = new DataView(fctl.buffer);
    view.setUint32(0, seq++);
    view.setUint32(4, width);
    view.setUint32(8, height);
    view.setUint32(12, 0);
    view.setUint32(16, 0);
    view.setUint16(20, 60); // 60/1000s = 60ms
    view.setUint16(22, 1000);
    fctl[24] = 0; // dispose none
    fctl[25] = 0; // blend source
    void frameIdx;
    return makePngChunk('fcTL', fctl);
  };

  for (let f = 0; f < frames; f += 1) {
    const phase = (f / frames) * Math.PI * 2;
    const compressed = renderRgbaFrameToScanlines(width, height, (x, y) => {
      const dx = x - width / 2;
      const dy = y - height / 2;
      const dist = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const ringRadius = 28 + Math.sin(phase) * 4;
      const ringDiff = Math.abs(dist - ringRadius);
      const orbX = Math.cos(phase) * 28 + width / 2;
      const orbY = Math.sin(phase) * 28 + height / 2;
      const orbDist = Math.hypot(x - orbX, y - orbY);

      if (orbDist < 7.5) {
        const a = Math.round(Math.max(0, Math.min(1, (7.5 - orbDist) / 2.2)) * 255);
        return [255, 232, 130, a];
      }
      if (ringDiff < 4.5) {
        const glow = Math.max(0, 1 - ringDiff / 4.5);
        const wave = 0.5 + 0.5 * Math.cos(angle * 3 - phase * 2);
        const r = Math.round(45 + wave * 60);
        const g = Math.round(212 + wave * 35);
        const b = Math.round(191 + wave * 40);
        return [r, g, b, Math.round(glow * 245)];
      }
      if (dist < 14) {
        const core = 1 - dist / 14;
        return [45, 212, 191, Math.round(core * 120)];
      }
      return [0, 0, 0, 0];
    });

    chunks.push(makeFctl(f));
    if (f === 0) {
      chunks.push(makePngChunk('IDAT', compressed));
    } else {
      const fdat = new Uint8Array(4 + compressed.length);
      new DataView(fdat.buffer).setUint32(0, seq++);
      fdat.set(compressed, 4);
      chunks.push(makePngChunk('fdAT', fdat));
    }
  }

  chunks.push(makePngChunk('IEND', new Uint8Array(0)));
  const bytes = concatUint8Arrays(chunks);
  const blobBytes = new Uint8Array(bytes.byteLength);
  blobBytes.set(bytes);
  return {blob: new Blob([blobBytes], {type: 'image/apng'}), bytes};
}

function generateAnimatedGifBlob(): {blob: Blob; bytes: Uint8Array} {
  // Uncompressed LZW GIF89a with transparent palette index 0 (4-color palette, minCodeSize = 2, clear=4, eoi=5)
  const width = 64;
  const height = 64;
  const frames = 12;
  const out: number[] = [];

  const pushStr = (s: string) => {
    for (let i = 0; i < s.length; i += 1) out.push(s.charCodeAt(i));
  };
  const pushU16 = (v: number) => {
    out.push(v & 0xff, (v >>> 8) & 0xff);
  };

  pushStr('GIF89a');
  pushU16(width);
  pushU16(height);
  out.push(0x91, 0x00, 0x00); // GCT flag=1, 4 colors (2 bits)

  // Global Color Table: 0=transparent, 1=teal #2DD4BF, 2=emerald #10B981, 3=gold #FBBF24
  out.push(0, 0, 0);
  out.push(45, 212, 191);
  out.push(16, 185, 129);
  out.push(251, 191, 36);

  // Netscape 2.0 infinite loop extension
  out.push(0x21, 0xff, 0x0b);
  pushStr('NETSCAPE2.0');
  out.push(0x03, 0x01, 0x00, 0x00, 0x00);

  for (let f = 0; f < frames; f += 1) {
    const angle = (f / frames) * Math.PI * 2;
    // Graphic Control Extension: disposal=2 (restore bg), transparent flag=1, delay=7 (70ms), transparent index=0
    out.push(0x21, 0xf9, 0x04, 0x09, 0x07, 0x00, 0x00, 0x00);

    // Image Descriptor
    out.push(0x2c);
    pushU16(0);
    pushU16(0);
    pushU16(width);
    pushU16(height);
    out.push(0x00);

    // Image Data: LZW minCodeSize=3 -> clear=8, eoi=9, codes fit in 4 bits cleanly (two pixels packed or 1 code per 4 bits -> 1 byte = 2 nibbles, wait: write clear every 6 pixels so code width stays 4 bits!)
    out.push(0x03); // LZW minimum code size 3 (clear=8, eoi=9)
    const packedBytes: number[] = [];
    let bitBuf = 0;
    let bitCount = 0;
    const writeCode4 = (code: number) => {
      bitBuf |= (code & 0x0f) << bitCount;
      bitCount += 4;
      while (bitCount >= 8) {
        packedBytes.push(bitBuf & 0xff);
        bitBuf >>>= 8;
        bitCount -= 8;
      }
    };

    writeCode4(8); // Clear code
    let sinceClear = 0;
    const orbX = width / 2 + Math.cos(angle) * 18;
    const orbY = height / 2 + Math.sin(angle) * 18;

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const dx = x - width / 2;
        const dy = y - height / 2;
        const dist = Math.hypot(dx, dy);
        const od = Math.hypot(x - orbX, y - orbY);
        let color = 0;
        if (od < 5.5) color = 3;
        else if (Math.abs(dist - 18) < 2.2) color = 1;
        else if (dist < 8) color = 2;

        writeCode4(color);
        sinceClear += 1;
        // Clear before dictionary fills 16 entries (8..15 -> max 6 literals safely)
        if (sinceClear >= 6) {
          writeCode4(8);
          sinceClear = 0;
        }
      }
    }
    writeCode4(9); // EOI
    if (bitCount > 0) packedBytes.push(bitBuf & 0xff);

    for (let i = 0; i < packedBytes.length; i += 255) {
      const slice = packedBytes.slice(i, i + 255);
      out.push(slice.length, ...slice);
    }
    out.push(0x00); // Block terminator
  }

  out.push(0x3b); // Trailer
  const bytes = new Uint8Array(out);
  const blobBytes = new Uint8Array(bytes.byteLength);
  blobBytes.set(bytes);
  return {blob: new Blob([blobBytes], {type: 'image/gif'}), bytes};
}

async function generateAnimatedWebpBlob(): Promise<{blob: Blob; bytes: Uint8Array} | null> {
  if (typeof document === 'undefined') return null;
  const width = 128;
  const height = 128;
  const frames = 12;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const frameChunks: Uint8Array[] = [];
  for (let f = 0; f < frames; f += 1) {
    const t = (f / frames) * Math.PI * 2;
    ctx.clearRect(0, 0, width, height);

    // Outer glowing ring
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.rotate(t);
    ctx.strokeStyle = '#2DD4BF';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, 0, 42, 0, Math.PI * 1.45);
    ctx.stroke();

    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 30, Math.PI * 0.4, Math.PI * 1.7);
    ctx.stroke();

    ctx.fillStyle = '#5EEAD4';
    ctx.beginPath();
    ctx.arc(42, 0, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.9),
    );
    if (!webpBlob) return null;
    const buf = new Uint8Array(await webpBlob.arrayBuffer());
    if (readAscii(buf, 0, 4) !== 'RIFF' || readAscii(buf, 8, 4) !== 'WEBP') return null;

    // Extract inner chunks (VP8 / VP8L / ALPH) after 12-byte RIFF header
    const inner = buf.subarray(12);
    const anmfPayload = new Uint8Array(16 + inner.length + (inner.length & 1));
    const dv = new DataView(anmfPayload.buffer);
    // frameX(3)=0, frameY(3)=0, frameWidth-1(3), frameHeight-1(3), duration(3)=70ms, flags=0x02 (do not blend, dispose background)
    anmfPayload[6] = (width - 1) & 0xff;
    anmfPayload[7] = ((width - 1) >>> 8) & 0xff;
    anmfPayload[9] = (height - 1) & 0xff;
    anmfPayload[10] = ((height - 1) >>> 8) & 0xff;
    anmfPayload[12] = 70; // 70ms duration
    anmfPayload[15] = 0x02;
    anmfPayload.set(inner, 16);
    void dv;

    const anmfChunk = new Uint8Array(8 + anmfPayload.length);
    anmfChunk.set([0x41, 0x4e, 0x4d, 0x46], 0); // ANMF
    new DataView(anmfChunk.buffer).setUint32(4, anmfPayload.length, true);
    anmfChunk.set(anmfPayload, 8);
    frameChunks.push(anmfChunk);
  }

  // VP8X (10 bytes): alpha (0x10) | animation (0x02) = 0x12
  const vp8x = new Uint8Array(18);
  vp8x.set([0x56, 0x50, 0x38, 0x58], 0);
  new DataView(vp8x.buffer).setUint32(4, 10, true);
  vp8x[8] = 0x12;
  vp8x[12] = (width - 1) & 0xff;
  vp8x[13] = ((width - 1) >>> 8) & 0xff;
  vp8x[15] = (height - 1) & 0xff;
  vp8x[16] = ((height - 1) >>> 8) & 0xff;

  // ANIM (6 bytes): bg color ARGB=0, loopCount=0
  const anim = new Uint8Array(14);
  anim.set([0x41, 0x4e, 0x49, 0x4d], 0);
  new DataView(anim.buffer).setUint32(4, 6, true);

  const body = concatUint8Arrays([vp8x, anim, ...frameChunks]);
  const riff = new Uint8Array(12 + body.length);
  riff.set([0x52, 0x49, 0x46, 0x46], 0);
  new DataView(riff.buffer).setUint32(4, 4 + body.length, true);
  riff.set([0x57, 0x45, 0x42, 0x50], 8);
  riff.set(body, 12);

  const blobBytes = new Uint8Array(riff.byteLength);
  blobBytes.set(riff);
  return {blob: new Blob([blobBytes], {type: 'image/webp'}), bytes: riff};
}

// Minimal SVGA 2.0 Protobuf Encoder for the built-in interactive SVGA demo
function encodeVarint(value: number): number[] {
  const bytes: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
  return bytes;
}

function pbTag(fieldNumber: number, wireType: number): number[] {
  return encodeVarint((fieldNumber << 3) | wireType);
}

function pbBytes(fieldNumber: number, data: Uint8Array): Uint8Array {
  const tag = pbTag(fieldNumber, 2);
  const len = encodeVarint(data.length);
  const out = new Uint8Array(tag.length + len.length + data.length);
  out.set(tag, 0);
  out.set(len, tag.length);
  out.set(data, tag.length + len.length);
  return out;
}

function pbString(fieldNumber: number, str: string): Uint8Array {
  return pbBytes(fieldNumber, new TextEncoder().encode(str));
}

function pbFloat(fieldNumber: number, num: number): Uint8Array {
  const tag = pbTag(fieldNumber, 5);
  const out = new Uint8Array(tag.length + 4);
  out.set(tag, 0);
  new DataView(out.buffer).setFloat32(tag.length, num, true);
  return out;
}

function pbInt32(fieldNumber: number, num: number): Uint8Array {
  const tag = pbTag(fieldNumber, 0);
  const val = encodeVarint(num);
  return new Uint8Array([...tag, ...val]);
}

function generateSampleSvgaBlob(): {blob: Blob; bytes: Uint8Array} {
  const size = 128;
  const ringPng = buildStaticPngBytes(size, size, (x, y) => {
    const dx = x - size / 2;
    const dy = y - size / 2;
    const d = Math.hypot(dx, dy);
    if (Math.abs(d - 44) < 5) {
      const a = Math.round((1 - Math.abs(d - 44) / 5) * 245);
      return [45, 212, 191, a];
    }
    if (d < 16) {
      return [251, 191, 36, Math.round((1 - d / 16) * 220)];
    }
    return [0, 0, 0, 0];
  });

  const params = concatUint8Arrays([
    pbFloat(1, 360),
    pbFloat(2, 360),
    pbInt32(3, 30),
    pbInt32(4, 48),
  ]);

  const mapEntry = concatUint8Arrays([pbString(1, 'ring'), pbBytes(2, ringPng)]);

  const frames: Uint8Array[] = [];
  for (let i = 0; i < 48; i += 1) {
    const t = (i / 48) * Math.PI * 2;
    const scale = 0.88 + 0.14 * Math.sin(t);
    const cos = Math.cos(t) * scale;
    const sin = Math.sin(t) * scale;
    const layout = concatUint8Arrays([
      pbFloat(1, 0),
      pbFloat(2, 0),
      pbFloat(3, size),
      pbFloat(4, size),
    ]);
    // Rotate around center (64,64) and place at canvas center (180,180)
    const cx = size / 2;
    const cy = size / 2;
    const tx = 180 - (cos * cx - sin * cy);
    const ty = 180 - (sin * cx + cos * cy);
    const transform = concatUint8Arrays([
      pbFloat(1, cos),
      pbFloat(2, sin),
      pbFloat(3, -sin),
      pbFloat(4, cos),
      pbFloat(5, tx),
      pbFloat(6, ty),
    ]);
    frames.push(
      pbBytes(
        2,
        concatUint8Arrays([pbFloat(1, 0.72 + 0.28 * Math.cos(t)), pbBytes(2, layout), pbBytes(3, transform)]),
      ),
    );
  }

  const sprite = concatUint8Arrays([pbString(1, 'ring'), ...frames]);
  const movie = concatUint8Arrays([
    pbString(1, '2.0'),
    pbBytes(2, params),
    pbBytes(3, mapEntry),
    pbBytes(4, sprite),
  ]);

  const svgaBytes = zlibStore(movie);
  const blobBytes = new Uint8Array(svgaBytes.byteLength);
  blobBytes.set(svgaBytes);
  return {blob: new Blob([blobBytes], {type: 'application/octet-stream'}), bytes: svgaBytes};
}

export function createSampleLottieJson(): Record<string, unknown> {
  return {
    v: '5.9.0',
    fr: 30,
    ip: 0,
    op: 60,
    w: 400,
    h: 400,
    nm: 'Ahmed Crown Pulse Demo',
    ddd: 0,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: 'Outer Ring',
        sr: 1,
        ks: {
          o: {
            a: 1,
            k: [
              {t: 0, s: [40]},
              {t: 30, s: [100]},
              {t: 60, s: [40]},
            ],
          },
          r: {
            a: 1,
            k: [
              {t: 0, s: [0]},
              {t: 60, s: [360]},
            ],
          },
          p: {a: 0, k: [200, 200, 0]},
          a: {a: 0, k: [0, 0, 0]},
          s: {
            a: 1,
            k: [
              {t: 0, s: [92, 92, 100]},
              {t: 30, s: [106, 106, 100]},
              {t: 60, s: [92, 92, 100]},
            ],
          },
        },
        shapes: [
          {
            ty: 'gr',
            nm: 'Ring Group',
            it: [
              {ty: 'el', p: {a: 0, k: [0, 0]}, s: {a: 0, k: [230, 230]}},
              {
                ty: 'st',
                c: {a: 0, k: [0.176, 0.831, 0.749, 1]},
                o: {a: 0, k: 100},
                w: {a: 0, k: 14},
                lc: 2,
                d: [{n: 'd', nm: 'dash', v: {a: 0, k: 120}}, {n: 'g', nm: 'gap', v: {a: 0, k: 45}}],
              },
              {ty: 'tr', p: {a: 0, k: [0, 0]}, a: {a: 0, k: [0, 0]}, s: {a: 0, k: [100, 100]}, r: {a: 0, k: 0}, o: {a: 0, k: 100}},
            ],
          },
        ],
        ip: 0,
        op: 60,
        st: 0,
      },
      {
        ddd: 0,
        ind: 2,
        ty: 4,
        nm: 'Gold Star Core',
        sr: 1,
        ks: {
          o: {a: 0, k: 100},
          r: {
            a: 1,
            k: [
              {t: 0, s: [0]},
              {t: 60, s: [-180]},
            ],
          },
          p: {a: 0, k: [200, 200, 0]},
          a: {a: 0, k: [0, 0, 0]},
          s: {
            a: 1,
            k: [
              {t: 0, s: [85, 85, 100]},
              {t: 30, s: [115, 115, 100]},
              {t: 60, s: [85, 85, 100]},
            ],
          },
        },
        shapes: [
          {
            ty: 'gr',
            nm: 'Star Group',
            it: [
              {
                ty: 'sr',
                sy: 1,
                pt: {a: 0, k: 6},
                p: {a: 0, k: [0, 0]},
                r: {a: 0, k: 0},
                ir: {a: 0, k: 42},
                is: {a: 0, k: 0},
                or: {a: 0, k: 82},
                os: {a: 0, k: 0},
              },
              {ty: 'fl', c: {a: 0, k: [0.984, 0.749, 0.141, 1]}, o: {a: 0, k: 95}},
              {ty: 'st', c: {a: 0, k: [0.369, 0.918, 0.831, 1]}, o: {a: 0, k: 100}, w: {a: 0, k: 5}},
              {ty: 'tr', p: {a: 0, k: [0, 0]}, a: {a: 0, k: [0, 0]}, s: {a: 0, k: [100, 100]}, r: {a: 0, k: 0}, o: {a: 0, k: 100}},
            ],
          },
        ],
        ip: 0,
        op: 60,
        st: 0,
      },
    ],
  };
}

export async function createBuiltInDemoEffect(
  format: EffectFormatId,
  libraryGifts: Gift[],
): Promise<StudioEffectItem | null> {
  switch (format) {
    case 'pag':
      return {
        id: 'demo-pag',
        name: 'PAG WASM Interactive Demo',
        format: 'pag',
        sourceKind: 'demo',
        width: 400,
        height: 400,
        fps: 30,
        durationSec: 2,
        hasAlpha: true,
        isBuiltInDemo: true,
        extraNotes: ['libpag WASM Composition'],
      };

    case 'svga': {
      const svga = generateSampleSvgaBlob();
      return {
        id: 'demo-svga',
        name: 'SVGA 2.0 Vector Ring Demo',
        format: 'svga',
        sourceKind: 'demo',
        url: URL.createObjectURL(svga.blob),
        arrayBuffer: new Uint8Array(svga.bytes).buffer,
        sizeBytes: svga.bytes.byteLength,
        width: 360,
        height: 360,
        fps: 30,
        framesCount: 48,
        durationSec: 1.6,
        hasAlpha: true,
        isBuiltInDemo: true,
        extraNotes: ['SVGA 2.0 Protobuf'],
      };
    }

    case 'lottie': {
      const json = createSampleLottieJson();
      const meta = parseLottieMeta(json);
      return {
        id: 'demo-lottie',
        name: 'Crown Pulse Vector.json',
        format: 'lottie',
        sourceKind: 'demo',
        lottieData: json,
        sizeBytes: JSON.stringify(json).length,
        width: meta.width,
        height: meta.height,
        fps: meta.fps,
        framesCount: meta.framesCount,
        durationSec: meta.durationSec,
        hasAlpha: true,
        isBuiltInDemo: true,
        extraNotes: [`${meta.layersCount} layers`],
      };
    }

    case 'vap':
    case 'yyeva':
    case 'dual-channel': {
      const boxKind = format === 'vap' ? 'vapc' : format === 'yyeva' ? 'yyeva' : 'manual';
      const labelMap = {
        vap: 'VAP (vapc) Alpha Composite Demo',
        yyeva: 'YYEVA (yyeva) Alpha Composite Demo',
        'dual-channel': 'Dual-Channel RGB + Alpha Demo',
      };
      return {
        id: `demo-${format}`,
        name: labelMap[format],
        format,
        sourceKind: 'demo',
        width: 360,
        height: 360,
        fps: 60,
        durationSec: 3,
        hasAlpha: true,
        isBuiltInDemo: true,
        dualLayout: 'rgb-left',
        dualBoxMeta: {
          kind: boxKind,
          videoWidth: 720,
          videoHeight: 360,
          renderWidth: 360,
          renderHeight: 360,
          fps: 60,
          rgbFrame: [0, 0, 360, 360],
          alphaFrame: [360, 0, 360, 360],
        },
        extraNotes: [
          format === 'vap'
            ? 'vapc [RGB | Alpha]'
            : format === 'yyeva'
              ? 'yyeva [RGB | Alpha]'
              : 'Split RGB + Alpha Matte',
        ],
      };
    }

    case 'gif': {
      const gif = generateAnimatedGifBlob();
      return {
        id: 'demo-gif',
        name: 'Emerald Orbit.gif',
        format: 'gif',
        sourceKind: 'demo',
        url: URL.createObjectURL(gif.blob),
        sizeBytes: gif.bytes.byteLength,
        width: 64,
        height: 64,
        framesCount: 12,
        durationSec: 0.84,
        hasAlpha: true,
        isBuiltInDemo: true,
        extraNotes: ['GIF89a Transparent'],
      };
    }

    case 'webp': {
      const webp = await generateAnimatedWebpBlob();
      if (!webp) return null;
      return {
        id: 'demo-webp',
        name: 'Neon Ring.webp',
        format: 'webp',
        sourceKind: 'demo',
        url: URL.createObjectURL(webp.blob),
        sizeBytes: webp.bytes.byteLength,
        width: 128,
        height: 128,
        framesCount: 12,
        durationSec: 0.84,
        hasAlpha: true,
        isBuiltInDemo: true,
        extraNotes: ['Animated RIFF WebP'],
      };
    }

    case 'apng': {
      const apng = generateAnimatedApngBlob();
      return {
        id: 'demo-apng',
        name: 'Emerald Glow.apng',
        format: 'apng',
        sourceKind: 'demo',
        url: URL.createObjectURL(apng.blob),
        sizeBytes: apng.bytes.byteLength,
        width: 96,
        height: 96,
        framesCount: 16,
        durationSec: 0.96,
        hasAlpha: true,
        isBuiltInDemo: true,
        extraNotes: ['acTL 32-bit RGBA'],
      };
    }

    case 'mp4': {
      const featured = libraryGifts.filter((g) => g.featured);
      const pick = featured[0] ?? libraryGifts[0];
      if (!pick) return null;
      return {
        id: `lib-${pick.id}`,
        name: `${pick.id} · ${pick.name}`,
        format: 'mp4',
        sourceKind: 'library',
        url: pick.videoUrl,
        sizeBytes: pick.size,
        width: pick.width,
        height: pick.height,
        durationSec: pick.duration,
        hasAlpha: false,
        extraNotes: ['H.264 / Library'],
      };
    }

    case 'mov': {
      const pick = libraryGifts[1] ?? libraryGifts[0];
      if (!pick) return null;
      return {
        id: `demo-mov`,
        name: `Sample QuickTime Preview (${pick.id})`,
        format: 'mov',
        sourceKind: 'demo',
        url: pick.videoUrl,
        sizeBytes: pick.size,
        width: pick.width,
        height: pick.height,
        durationSec: pick.duration,
        hasAlpha: false,
        isBuiltInDemo: true,
        extraNotes: ['Drop .mov file to test local QuickTime codec'],
      };
    }
  }
}
