import lottie from 'lottie-web';
import {PAGInit, types as pagTypes} from 'libpag';
import * as SvgaNamespace from 'svgaplayerweb';
import type {Player as SvgaPlayerType, VideoEntity} from 'svgaplayerweb';
import type {
  DualChannelBoxMeta,
  EffectFormatId,
  StudioEffectItem,
} from './effectFormats';
import {resolveRemoteEffectProxyUrl} from './effectFormats';
import {
  authorizeStudioClientExport,
  getStudioAuthHeaders,
} from './studioActivationClient';

export class ActivationRequiredError extends Error {
  readonly codeRequired = true;
  constructor(message = 'يتطلب التحويل إدخال كود التفعيل') {
    super(message);
    this.name = 'ActivationRequiredError';
  }
}

export type StudioCompressionLevel = 'high' | 'balanced' | 'compact' | 'ultra';
export type StudioFpsMode = 'original' | 'custom';

export interface StudioAudioProbeInfo {
  hasAudio: boolean;
  audioCodec?: string;
  audioSampleRate?: number;
  audioChannels?: number;
  hasAlphaChannel?: boolean;
  videoCodec?: string;
  pixFmt?: string;
  durationSec?: number;
  fps?: number;
  width?: number;
  height?: number;
  dualBoxMeta?: DualChannelBoxMeta | null;
  pagAudioBlob?: Blob;
}

export interface StudioConvertOptions {
  item: StudioEffectItem;
  targetFormat: Exclude<EffectFormatId, 'pag' | 'lottie'>;
  audioFile?: File | null;
  audioMode: 'keep' | 'replace' | 'mute';
  fps?: number;
  fpsMode?: StudioFpsMode;
  compressionLevel?: StudioCompressionLevel;
  scalePercent?: 100 | 75 | 50;
  movAlpha?: boolean;
  onStatus?: (message: string, percent?: number) => void;
}

export interface StudioConvertResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  targetFormat: Exclude<EffectFormatId, 'pag' | 'lottie'>;
  durationSec?: number;
  fps?: number;
  framesCount?: number;
  originalSizeBytes?: number;
}

let sharedPagPromise: Promise<pagTypes.PAG> | null = null;
function getSharedPag(): Promise<pagTypes.PAG> {
  if (!sharedPagPromise) {
    sharedPagPromise = PAGInit({locateFile: () => '/wasm/libpag.wasm'}).catch((err) => {
      sharedPagPromise = null;
      throw err;
    });
  }
  return sharedPagPromise;
}

type SvgaModule = {
  Parser: new () => {
    load: (
      url: string,
      success: (videoItem: VideoEntity) => void,
      failure?: (err: Error) => void,
    ) => void;
  };
  Player: new (container: HTMLDivElement) => SvgaPlayerType;
};

function resolveSvgaModule(): SvgaModule {
  const ns = SvgaNamespace as unknown as SvgaModule & {default?: SvgaModule};
  if (ns?.Parser && ns?.Player) return ns;
  if (ns?.default?.Parser && ns?.default?.Player) return ns.default;
  const winSvga =
    typeof window !== 'undefined'
      ? (window as unknown as {SVGA?: SvgaModule}).SVGA
      : undefined;
  if (winSvga?.Parser && winSvga?.Player) return winSvga;
  throw new Error('SVGA player module unavailable');
}

// Adler32 + zlib store fallback + real deflate compressor for SVGA 2.0
function adler32(bytes: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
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
    out[p++] = b === numBlocks - 1 ? 1 : 0;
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

async function zlibCompress(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate');
      // Start draining readable BEFORE writing chunks so CompressionStream backpressure never deadlocks
      const readPromise = new Response(cs.readable).arrayBuffer();
      const writer = cs.writable.getWriter();
      const CHUNK = 131072;
      const writeAll = (async () => {
        for (let offset = 0; offset < raw.length; offset += CHUNK) {
          const end = Math.min(raw.length, offset + CHUNK);
          const slice = new Uint8Array(end - offset);
          slice.set(raw.subarray(offset, end));
          await writer.write(slice);
        }
        await writer.close();
      })();

      const timeoutPromise = new Promise<ArrayBuffer>((_, reject) =>
        setTimeout(() => reject(new Error('CompressionStream timeout')), 12000),
      );
      const [, buf] = await Promise.race([
        Promise.all([writeAll, readPromise]),
        timeoutPromise.then(() => {
          throw new Error('CompressionStream timeout');
        }),
      ]);
      if (buf.byteLength > 0) {
        return new Uint8Array(buf);
      }
    } catch {
      // Fallback to stored zlib wrapper below
    }
  }
  return zlibStore(raw);
}

function concatArrays(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, item) => acc + item.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function encodeVarint(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function pbBytes(fieldNumber: number, data: Uint8Array): Uint8Array {
  const tag = encodeVarint((fieldNumber << 3) | 2);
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
  const tag = encodeVarint((fieldNumber << 3) | 5);
  const out = new Uint8Array(tag.length + 4);
  out.set(tag, 0);
  new DataView(out.buffer).setFloat32(tag.length, num, true);
  return out;
}

function pbInt32(fieldNumber: number, num: number): Uint8Array {
  return new Uint8Array([...encodeVarint((fieldNumber << 3) | 0), ...encodeVarint(num)]);
}

async function buildSvgaFromPngFrames(
  pngFrames: Uint8Array[],
  width: number,
  height: number,
  fps: number,
): Promise<Blob> {
  const totalFrames = pngFrames.length;
  const params = concatArrays([
    pbFloat(1, width),
    pbFloat(2, height),
    pbInt32(3, Math.max(1, Math.round(fps))),
    pbInt32(4, totalFrames),
  ]);

  const layout = concatArrays([
    pbFloat(1, 0),
    pbFloat(2, 0),
    pbFloat(3, width),
    pbFloat(4, height),
  ]);
  // Cache identical zero/one alpha FrameEntity buffers ONCE to avoid O(N^2) heap allocations
  const frameZero = pbBytes(2, concatArrays([pbFloat(1, 0.0), pbBytes(2, layout)]));
  const frameOne = pbBytes(2, concatArrays([pbFloat(1, 1.0), pbBytes(2, layout)]));

  const chunks: Uint8Array[] = [pbString(1, '2.0'), pbBytes(2, params)];

  for (let i = 0; i < totalFrames; i += 1) {
    const key = `f_${i}`;
    chunks.push(pbBytes(3, concatArrays([pbString(1, key), pbBytes(2, pngFrames[i])])));
  }

  for (let i = 0; i < totalFrames; i += 1) {
    const keyBytes = pbString(1, `f_${i}`);
    const bodyLen =
      keyBytes.length + frameOne.length + frameZero.length * Math.max(0, totalFrames - 1);
    const spriteBody = new Uint8Array(bodyLen);
    spriteBody.set(keyBytes, 0);
    let pos = keyBytes.length;
    for (let t = 0; t < totalFrames; t += 1) {
      const src = t === i ? frameOne : frameZero;
      spriteBody.set(src, pos);
      pos += src.length;
    }
    chunks.push(pbBytes(4, spriteBody));
  }

  const movie = concatArrays(chunks);
  const svgaBytes = await zlibCompress(movie);
  return new Blob([new Uint8Array(svgaBytes)], {type: 'application/octet-stream'});
}

function quantizeCanvasColorStep(
  canvas: HTMLCanvasElement,
  step: number,
): void {
  if (step <= 1) return;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) return;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    d[i] = Math.min(255, Math.round(d[i] / step) * step);
    d[i + 1] = Math.min(255, Math.round(d[i + 1] / step) * step);
    d[i + 2] = Math.min(255, Math.round(d[i + 2] / step) * step);
  }
  ctx.putImageData(img, 0, 0);
}

function canvasToPngBytes(
  canvas: HTMLCanvasElement,
  colorStep = 1,
): Promise<Uint8Array> {
  if (colorStep > 1) {
    quantizeCanvasColorStep(canvas, colorStep);
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error('تعذر التقاط إطار PNG'));
        return;
      }
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, 'image/png');
  });
}

function scaleDimensions(
  w: number,
  h: number,
  scalePercent: number,
  maxDim: number,
): {w: number; h: number} {
  const safeW = Math.max(2, w || 360);
  const safeH = Math.max(2, h || 360);
  const factor = Math.max(0.25, Math.min(1, scalePercent / 100));
  const scaledW = safeW * factor;
  const scaledH = safeH * factor;
  const capRatio = Math.min(1, maxDim / Math.max(scaledW, scaledH));
  const outW = Math.max(2, Math.floor((scaledW * capRatio) / 2) * 2);
  const outH = Math.max(2, Math.floor((scaledH * capRatio) / 2) * 2);
  return {w: outW, h: outH};
}

export async function probeStudioEffectMedia(
  item: StudioEffectItem,
): Promise<StudioAudioProbeInfo> {
  if (
    item.format === 'gif' ||
    item.format === 'webp' ||
    item.format === 'apng' ||
    item.format === 'lottie'
  ) {
    return {
      hasAudio: false,
      hasAlphaChannel: true,
    };
  }

  if (item.format === 'pag') {
    if (item.isBuiltInDemo) {
      return {hasAudio: false, hasAlphaChannel: true};
    }
    try {
      const PAG = await getSharedPag();
      let buf = item.arrayBuffer;
      if (!buf && item.file) buf = await item.file.arrayBuffer();
      else if (!buf && item.url) {
        const res = await fetch(resolveRemoteEffectProxyUrl(item.url));
        if (res.ok) buf = await res.arrayBuffer();
      }
      if (!buf) return {hasAudio: false, hasAlphaChannel: true};
      const pagFile = await PAG.PAGFile.load(buf);
      const aBytes = pagFile.audioBytes();
      const hasAudio = Boolean(aBytes && aBytes.length > 0);
      const pagAudioBlob = hasAudio
        ? new Blob([new Uint8Array(aBytes!)], {type: 'audio/mp4'})
        : undefined;
      const durationSec = Number((pagFile.duration() / 1_000_000).toFixed(2));
      const fps = Number((pagFile.frameRate() || 24).toFixed(2));
      const width = pagFile.width();
      const height = pagFile.height();
      pagFile.destroy();
      return {
        hasAudio,
        audioCodec: hasAudio ? 'aac' : undefined,
        hasAlphaChannel: true,
        durationSec,
        fps,
        width,
        height,
        pagAudioBlob,
      };
    } catch {
      return {hasAudio: false, hasAlphaChannel: true};
    }
  }

  if (item.format === 'svga') {
    return {hasAudio: false, hasAlphaChannel: true};
  }

  if (item.isBuiltInDemo) {
    return {hasAudio: false, hasAlphaChannel: true};
  }

  try {
    let res: Response;
    if (item.file) {
      const form = new FormData();
      form.append('file', item.file);
      res = await fetch('/api/studio/probe', {method: 'POST', body: form});
    } else if (item.url) {
      res = await fetch('/api/studio/probe', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({url: item.url}),
      });
    } else {
      return {hasAudio: false, hasAlphaChannel: Boolean(item.hasAlpha)};
    }
    if (!res.ok) return {hasAudio: false, hasAlphaChannel: Boolean(item.hasAlpha)};
    return (await res.json()) as StudioAudioProbeInfo;
  } catch {
    return {hasAudio: false, hasAlphaChannel: Boolean(item.hasAlpha)};
  }
}

async function captureRgbaFramesFromItem(params: {
  item: StudioEffectItem;
  fps: number;
  fpsMode: StudioFpsMode;
  scalePercent: number;
  maxDim: number;
  colorStep: number;
  maxFramesCap: number;
  onProgress?: (pct: number) => void;
}): Promise<{
  frames: Uint8Array[];
  width: number;
  height: number;
  exportFps: number;
  durationSec: number;
  pagAudioBlob?: Blob;
}> {
  const {
    item,
    fps,
    fpsMode,
    scalePercent,
    maxDim,
    colorStep,
    maxFramesCap,
    onProgress,
  } = params;

  // 1. PAG WASM Capture (Exact original duration & frames)
  if (item.format === 'pag') {
    const PAG = await getSharedPag();
    if (item.isBuiltInDemo) {
      const dims = scaleDimensions(360, 360, scalePercent, maxDim);
      const canvas = document.createElement('canvas');
      canvas.width = dims.w;
      canvas.height = dims.h;
      const ctx = canvas.getContext('2d')!;
      const exportFps = fpsMode === 'original' ? 24 : Math.max(8, Math.min(60, fps));
      const total = Math.max(12, Math.round(2 * exportFps));
      const frames: Uint8Array[] = [];
      for (let i = 0; i < total; i += 1) {
        const angle = (i / total) * Math.PI * 2;
        ctx.clearRect(0, 0, dims.w, dims.h);
        ctx.save();
        ctx.translate(dims.w / 2, dims.h / 2);
        ctx.scale(dims.w / 360, dims.h / 360);
        ctx.save();
        ctx.rotate(angle);
        ctx.strokeStyle = '#2DD4BF';
        ctx.lineWidth = 10;
        ctx.setLineDash([70, 24]);
        ctx.beginPath();
        ctx.arc(0, 0, 114, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = 'rgba(45, 212, 191, 0.2)';
        ctx.beginPath();
        ctx.arc(0, 0, 52, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '700 30px Outfit, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText('PAG', 0, 0);
        ctx.restore();
        frames.push(await canvasToPngBytes(canvas, colorStep));
        onProgress?.((i + 1) / total);
      }
      return {frames, width: dims.w, height: dims.h, exportFps, durationSec: 2};
    }

    let buf = item.arrayBuffer;
    if (!buf && item.file) buf = await item.file.arrayBuffer();
    else if (!buf && item.url) {
      const r = await fetch(resolveRemoteEffectProxyUrl(item.url));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      buf = await r.arrayBuffer();
    }
    if (!buf) throw new Error('لا توجد بيانات لملف PAG');

    const pagFile = await PAG.PAGFile.load(buf);
    const aBytes = pagFile.audioBytes();
    const pagAudioBlob =
      aBytes && aBytes.length > 0
        ? new Blob([new Uint8Array(aBytes)], {type: 'audio/mp4'})
        : undefined;

    const dims = scaleDimensions(pagFile.width(), pagFile.height(), scalePercent, maxDim);
    const glCanvas = document.createElement('canvas');
    glCanvas.width = dims.w;
    glCanvas.height = dims.h;
    const pagView = await PAG.PAGView.init(pagFile, glCanvas, {
      useScale: false,
      firstFrame: true,
    });
    if (!pagView) {
      pagFile.destroy();
      throw new Error('تعذر تهيئة عارض PAG للتحويل');
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = dims.w;
    outCanvas.height = dims.h;
    const outCtx = outCanvas.getContext('2d')!;

    const durationSec = Math.max(0.25, pagFile.duration() / 1_000_000);
    const sourceFps = Math.max(6, Math.min(60, pagFile.frameRate() || 24));
    let exportFps =
      fpsMode === 'original' ? Math.round(sourceFps) : Math.max(6, Math.min(60, Math.round(fps)));
    let totalFrames = Math.max(2, Math.round(durationSec * exportFps));
    if (totalFrames > maxFramesCap) {
      totalFrames = maxFramesCap;
      exportFps = Math.max(6, Number((totalFrames / durationSec).toFixed(2)));
    }
    const frames: Uint8Array[] = [];

    try {
      for (let i = 0; i < totalFrames; i += 1) {
        pagView.setProgress(totalFrames > 1 ? i / (totalFrames - 1) : 0);
        await pagView.flush();
        const bmp = await pagView.makeSnapshot();
        outCtx.clearRect(0, 0, dims.w, dims.h);
        outCtx.drawImage(bmp, 0, 0, dims.w, dims.h);
        bmp.close();
        frames.push(await canvasToPngBytes(outCanvas, colorStep));
        onProgress?.((i + 1) / totalFrames);
      }
    } finally {
      pagView.destroy();
      pagFile.destroy();
    }

    return {
      frames,
      width: dims.w,
      height: dims.h,
      exportFps,
      durationSec: Number(durationSec.toFixed(2)),
      pagAudioBlob,
    };
  }

  // 2. Lottie Vector -> Exact frames & duration
  if (item.format === 'lottie') {
    let data = item.lottieData;
    if (!data && item.file) {
      data = JSON.parse(await item.file.text()) as Record<string, unknown>;
    } else if (!data && item.url) {
      const r = await fetch(resolveRemoteEffectProxyUrl(item.url));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      data = (await r.json()) as Record<string, unknown>;
    }
    if (!data) throw new Error('بيانات Lottie غير متاحة');

    const rawW = Number(data.w || 400);
    const rawH = Number(data.h || 400);
    const dims = scaleDimensions(rawW, rawH, scalePercent, maxDim);
    const container = document.createElement('div');
    container.style.cssText = `position:fixed;left:-9999px;top:-9999px;width:${dims.w}px;height:${dims.h}px;pointer-events:none;`;
    document.body.appendChild(container);

    const anim = lottie.loadAnimation({
      container,
      renderer: 'canvas',
      loop: false,
      autoplay: false,
      animationData: structuredClone(data),
    });

    const frames: Uint8Array[] = [];
    let exportFps = 24;
    let durationSec = 2;
    try {
      await new Promise((r) => setTimeout(r, 60));
      const totalAnimFrames = Math.max(1, anim.totalFrames || 60);
      const sourceFr = Math.max(6, Math.min(60, Number(data.fr || 30)));
      durationSec = Math.max(0.25, totalAnimFrames / sourceFr);

      exportFps =
        fpsMode === 'original' ? Math.round(sourceFr) : Math.max(6, Math.min(60, Math.round(fps)));
      let exportCount =
        fpsMode === 'original'
          ? Math.max(2, Math.round(totalAnimFrames))
          : Math.max(2, Math.round(durationSec * exportFps));
      if (exportCount > maxFramesCap) {
        exportCount = maxFramesCap;
        exportFps = Math.max(6, Number((exportCount / durationSec).toFixed(2)));
      }

      const innerCanvas = container.querySelector('canvas');
      if (!innerCanvas) throw new Error('تعذر إنشاء لوحة Lottie للتحويل');

      for (let i = 0; i < exportCount; i += 1) {
        const targetFrame =
          exportCount > 1 ? (i / (exportCount - 1)) * (totalAnimFrames - 1) : 0;
        anim.goToAndStop(targetFrame, true);
        frames.push(await canvasToPngBytes(innerCanvas, colorStep));
        onProgress?.((i + 1) / exportCount);
      }
    } finally {
      anim.destroy();
      container.remove();
    }

    return {
      frames,
      width: dims.w,
      height: dims.h,
      exportFps,
      durationSec: Number(durationSec.toFixed(2)),
    };
  }

  // 3. SVGA -> Exact frames & FPS
  if (item.format === 'svga') {
    const {Parser, Player} = resolveSvgaModule();
    let url = item.url;
    let tempBlobUrl: string | null = null;
    if (!url && item.arrayBuffer) {
      tempBlobUrl = URL.createObjectURL(
        new Blob([item.arrayBuffer], {type: 'application/octet-stream'}),
      );
      url = tempBlobUrl;
    } else if (!url && item.file) {
      tempBlobUrl = URL.createObjectURL(item.file);
      url = tempBlobUrl;
    } else if (url && /^https?:\/\//i.test(url)) {
      url = resolveRemoteEffectProxyUrl(url);
    }
    if (!url) throw new Error('مصدر SVGA غير متاح');

    const entity = await new Promise<VideoEntity>((resolve, reject) => {
      const parser = new Parser();
      parser.load(url!, resolve, (err) =>
        reject(err instanceof Error ? err : new Error('تعذر فك ملف SVGA')),
      );
    });
    if (tempBlobUrl) URL.revokeObjectURL(tempBlobUrl);

    const dims = scaleDimensions(
      Number(entity.videoSize?.width || 360),
      Number(entity.videoSize?.height || 360),
      scalePercent,
      maxDim,
    );
    const container = document.createElement('div');
    container.style.cssText = `position:fixed;left:-9999px;top:-9999px;width:${dims.w}px;height:${dims.h}px;pointer-events:none;`;
    document.body.appendChild(container);

    const player = new Player(container);
    player.loops = 1;
    player.clearsAfterStop = false;
    player.setVideoItem(entity);

    const svgaFps = Math.max(6, Math.min(60, Number(entity.FPS || 20)));
    const svgaFrames = Math.max(1, Number(entity.frames || 24));
    const durationSec = Math.max(0.25, svgaFrames / svgaFps);
    let exportFps =
      fpsMode === 'original' ? Math.round(svgaFps) : Math.max(6, Math.min(60, Math.round(fps)));
    let targetCount =
      fpsMode === 'original' ? svgaFrames : Math.max(2, Math.round(durationSec * exportFps));
    if (targetCount > maxFramesCap) {
      targetCount = maxFramesCap;
      exportFps = Math.max(6, Number((targetCount / durationSec).toFixed(2)));
    }

    const frames: Uint8Array[] = [];
    try {
      const canvas = container.querySelector('canvas');
      if (!canvas) throw new Error('تعذر قراءة لوحة SVGA');

      for (let i = 0; i < targetCount; i += 1) {
        const frameIdx =
          targetCount > 1
            ? Math.min(svgaFrames - 1, Math.round((i / (targetCount - 1)) * (svgaFrames - 1)))
            : 0;
        player.stepToFrame(frameIdx, false);
        await new Promise((r) => requestAnimationFrame(r));
        frames.push(await canvasToPngBytes(canvas, colorStep));
        onProgress?.((i + 1) / targetCount);
      }
    } finally {
      player.stopAnimation(true);
      player.clear();
      container.remove();
    }
    return {
      frames,
      width: dims.w,
      height: dims.h,
      exportFps,
      durationSec: Number(durationSec.toFixed(2)),
    };
  }

  // 4. Built-in Dual-Channel / VAP / YYEVA demo
  if (item.isBuiltInDemo) {
    const dims = scaleDimensions(360, 360, scalePercent, maxDim);
    const canvas = document.createElement('canvas');
    canvas.width = dims.w;
    canvas.height = dims.h;
    const ctx = canvas.getContext('2d')!;
    const exportFps = fpsMode === 'original' ? 24 : Math.max(8, Math.min(60, fps));
    const total = Math.max(12, Math.round(2 * exportFps));
    const frames: Uint8Array[] = [];
    for (let i = 0; i < total; i += 1) {
      const angle = (i / total) * Math.PI * 2;
      ctx.clearRect(0, 0, dims.w, dims.h);
      ctx.save();
      ctx.translate(dims.w / 2, dims.h / 2);
      ctx.scale(dims.w / 360, dims.h / 360);
      const grad = ctx.createRadialGradient(0, 0, 10, 0, 0, 128);
      grad.addColorStop(0, '#5EEAD4');
      grad.addColorStop(0.6, 'rgba(16,185,129,0.85)');
      grad.addColorStop(1, 'rgba(16,185,129,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, 128, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(angle);
      ctx.fillStyle = '#FBBF24';
      ctx.beginPath();
      ctx.moveTo(0, -52);
      ctx.lineTo(40, 0);
      ctx.lineTo(0, 52);
      ctx.lineTo(-40, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      frames.push(await canvasToPngBytes(canvas, colorStep));
      onProgress?.((i + 1) / total);
    }
    return {frames, width: dims.w, height: dims.h, exportFps, durationSec: 2};
  }

  // 5. Animated Raster (GIF / WebP / APNG) -> SVGA
  if (item.url && (item.format === 'gif' || item.format === 'webp' || item.format === 'apng')) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('تعذر تحميل الصورة للتحويل'));
      img.src = resolveRemoteEffectProxyUrl(item.url!);
    });
    let probedDuration = item.durationSec || 2.5;
    let probedFps = item.fps || 18;
    try {
      const info = await probeStudioEffectMedia(item);
      if (info.durationSec && info.durationSec > 0) probedDuration = info.durationSec;
      if (info.fps && info.fps >= 6) probedFps = info.fps;
    } catch {
      // keep defaults
    }
    let exportFps =
      fpsMode === 'original' ? Math.min(24, Math.round(probedFps)) : Math.max(6, Math.min(30, fps));
    let count = Math.max(6, Math.round(probedDuration * exportFps));
    if (count > maxFramesCap) {
      count = maxFramesCap;
      exportFps = Math.max(6, Number((count / probedDuration).toFixed(2)));
    }
    const dims = scaleDimensions(img.naturalWidth, img.naturalHeight, scalePercent, maxDim);
    const c = document.createElement('canvas');
    c.width = dims.w;
    c.height = dims.h;
    const ctx = c.getContext('2d')!;
    const frames: Uint8Array[] = [];
    const intervalMs = Math.max(30, Math.round(1000 / exportFps));
    for (let i = 0; i < count; i += 1) {
      ctx.clearRect(0, 0, dims.w, dims.h);
      ctx.drawImage(img, 0, 0, dims.w, dims.h);
      frames.push(await canvasToPngBytes(c, colorStep));
      await new Promise((r) => setTimeout(r, intervalMs));
      onProgress?.((i + 1) / count);
    }
    return {
      frames,
      width: dims.w,
      height: dims.h,
      exportFps,
      durationSec: Number(probedDuration.toFixed(2)),
    };
  }

  // 6. Video (MP4 / MOV / VAP / YYEVA / Dual Channel) -> SVGA (Exact full duration!)
  if (item.url) {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.src = resolveRemoteEffectProxyUrl(item.url);
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('تعذر تحميل الفيديو للتحويل'));
    });

    const isDual =
      item.format === 'vap' || item.format === 'yyeva' || item.format === 'dual-channel';
    const boxMeta = item.dualBoxMeta;
    const layout = item.dualLayout || 'auto';
    const vw = video.videoWidth;
    const vh = video.videoHeight;

    let rx = 0;
    let ry = 0;
    let rw = vw;
    let rh = vh;
    let ax = 0;
    let ay = 0;
    let aw = vw;
    let ah = vh;

    if (isDual) {
      if (layout === 'auto' && boxMeta) {
        [rx, ry, rw, rh] = boxMeta.rgbFrame;
        [ax, ay, aw, ah] = boxMeta.alphaFrame;
      } else {
        const eff = layout === 'auto' ? (vw >= vh ? 'rgb-left' : 'rgb-top') : layout;
        if (eff === 'alpha-left') {
          ax = 0; ay = 0; aw = Math.floor(vw / 2); ah = vh;
          rx = aw; ry = 0; rw = vw - aw; rh = vh;
        } else if (eff === 'rgb-top') {
          rx = 0; ry = 0; rw = vw; rh = Math.floor(vh / 2);
          ax = 0; ay = rh; aw = vw; ah = vh - rh;
        } else if (eff === 'alpha-top') {
          ax = 0; ay = 0; aw = vw; ah = Math.floor(vh / 2);
          rx = 0; ry = ah; rw = vw; rh = vh - ah;
        } else {
          rx = 0; ry = 0; rw = Math.floor(vw / 2); rh = vh;
          ax = rw; ay = 0; aw = vw - rw; ah = vh;
        }
      }
    }

    const dims = scaleDimensions(rw, rh, scalePercent, maxDim);
    const c = document.createElement('canvas');
    c.width = dims.w;
    c.height = dims.h;
    const ctx = c.getContext('2d', {willReadFrequently: true})!;
    const alphaCanvas = isDual ? document.createElement('canvas') : null;
    if (alphaCanvas) {
      alphaCanvas.width = dims.w;
      alphaCanvas.height = dims.h;
    }
    const alphaCtx = alphaCanvas ? alphaCanvas.getContext('2d', {willReadFrequently: true}) : null;

    const duration = Math.max(0.25, video.duration || item.durationSec || 2);
    let exportFps =
      fpsMode === 'original'
        ? Math.max(8, Math.min(30, Math.round(item.fps || 24)))
        : Math.max(8, Math.min(30, Math.round(fps)));
    let count = Math.max(4, Math.round(duration * exportFps));
    if (count > maxFramesCap) {
      count = maxFramesCap;
      exportFps = Math.max(6, Number((count / duration).toFixed(2)));
    }

    const frames: Uint8Array[] = [];
    for (let i = 0; i < count; i += 1) {
      video.currentTime = count > 1 ? Math.min(duration - 0.01, (i / (count - 1)) * duration) : 0;
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
      });
      ctx.clearRect(0, 0, dims.w, dims.h);
      if (isDual && alphaCtx) {
        ctx.drawImage(video, rx, ry, rw, rh, 0, 0, dims.w, dims.h);
        alphaCtx.drawImage(video, ax, ay, aw, ah, 0, 0, dims.w, dims.h);
        const rgbData = ctx.getImageData(0, 0, dims.w, dims.h);
        const maskData = alphaCtx.getImageData(0, 0, dims.w, dims.h);
        const rPx = rgbData.data;
        const mPx = maskData.data;
        for (let p = 0; p < rPx.length; p += 4) {
          rPx[p + 3] = Math.round(0.299 * mPx[p] + 0.587 * mPx[p + 1] + 0.114 * mPx[p + 2]);
        }
        ctx.putImageData(rgbData, 0, 0);
      } else {
        ctx.drawImage(video, 0, 0, dims.w, dims.h);
      }
      frames.push(await canvasToPngBytes(c, colorStep));
      onProgress?.((i + 1) / count);
    }
    return {
      frames,
      width: dims.w,
      height: dims.h,
      exportFps,
      durationSec: Number(duration.toFixed(2)),
    };
  }

  throw new Error('مصدر غير مدعوم لالتقاط الإطارات');
}

export async function convertEffectFile(
  options: StudioConvertOptions,
): Promise<StudioConvertResult> {
  const {
    item,
    targetFormat,
    audioFile,
    audioMode,
    fps = 24,
    fpsMode = 'original',
    compressionLevel = 'balanced',
    scalePercent = 100,
    movAlpha = false,
    onStatus,
  } = options;

  const originalSizeBytes = item.sizeBytes || item.file?.size || item.arrayBuffer?.byteLength;

  const needsFrameCapture =
    item.format === 'pag' ||
    item.format === 'svga' ||
    item.format === 'lottie' ||
    Boolean(item.isBuiltInDemo);

  // Fast client SVGA builder ONLY when source needs browser WASM/SVG rendering (PAG / Lottie / SVGA / Demo).
  // Video & raster inputs (MP4, VAP, YYEVA, Dual Channel, MOV, GIF, WebP, APNG) convert to SVGA via fast server FFmpeg + native zlib!
  if (targetFormat === 'svga' && needsFrameCapture) {
    try {
      await authorizeStudioClientExport();
    } catch (err) {
      throw new ActivationRequiredError(
        err instanceof Error ? err.message : 'يتطلب التحويل إدخال كود التفعيل',
      );
    }
    const svgaMaxDimMap: Record<StudioCompressionLevel, number> = {
      high: 840,
      balanced: 640,
      compact: 480,
      ultra: 360,
    };
    const svgaColorStepMap: Record<StudioCompressionLevel, number> = {
      high: 1,
      balanced: 1,
      compact: 8,
      ultra: 16,
    };

    onStatus?.('جاري التقاط جميع الإطارات بالمدة الأصلية...', 12);
    const captured = await captureRgbaFramesFromItem({
      item,
      fps,
      fpsMode,
      scalePercent,
      maxDim: svgaMaxDimMap[compressionLevel],
      colorStep: svgaColorStepMap[compressionLevel],
      maxFramesCap: 480,
      onProgress: (p) => {
        onStatus?.(
          `جاري تجهيز الإطارات (${Math.round(p * 100)}%)...`,
          Math.round(12 + p * 68),
        );
      },
    });
    onStatus?.('جاري ضغط وبناء ملف SVGA 2.0...', 88);
    const blob = await buildSvgaFromPngFrames(
      captured.frames,
      captured.width,
      captured.height,
      captured.exportFps,
    );
    const baseName = item.name.replace(/\.[^/.]+$/, '');
    onStatus?.('اكتمل التحويل والضغط بنجاح', 100);
    return {
      blob,
      fileName: `${baseName || 'effect'}.svga`,
      mimeType: 'application/octet-stream',
      targetFormat: 'svga',
      durationSec: captured.durationSec,
      fps: captured.exportFps,
      framesCount: captured.frames.length,
      originalSizeBytes,
    };
  }

  const form = new FormData();
  form.append('sourceFormat', item.format);
  form.append('targetFormat', targetFormat);
  form.append('audioMode', audioMode);
  form.append('preserveOriginalTiming', fpsMode === 'original' ? 'true' : 'false');
  form.append('compressionLevel', compressionLevel);
  form.append('scalePercent', String(scalePercent));
  form.append('dualLayout', item.dualLayout || 'auto');
  form.append('movAlpha', movAlpha ? 'true' : 'false');

  let capturedMeta: {durationSec?: number; exportFps?: number; framesCount?: number} = {};

  if (needsFrameCapture) {
    onStatus?.('جاري رندرة جميع الإطارات بالمدة والفريمات الأصلية...', 10);
    const captured = await captureRgbaFramesFromItem({
      item,
      fps,
      fpsMode,
      scalePercent,
      maxDim: 1080,
      colorStep: 1,
      maxFramesCap: 1500,
      onProgress: (p) => {
        onStatus?.(
          `جاري تجهيز الإطارات (${Math.round(p * 100)}%)...`,
          Math.round(10 + p * 55),
        );
      },
    });
    capturedMeta = {
      durationSec: captured.durationSec,
      exportFps: captured.exportFps,
      framesCount: captured.frames.length,
    };
    form.append('fps', String(captured.exportFps));
    captured.frames.forEach((bytes, idx) => {
      form.append(
        'frames',
        new Blob([new Uint8Array(bytes)], {type: 'image/png'}),
        `frame_${String(idx).padStart(5, '0')}.png`,
      );
    });
    if (audioMode === 'replace' && audioFile) {
      form.append('audioFile', audioFile);
    } else if (audioMode === 'keep' && captured.pagAudioBlob) {
      form.append('audioFile', captured.pagAudioBlob, 'pag-audio.m4a');
    }
  } else {
    form.append('fps', String(fps));
    onStatus?.('جاري إرسال الملف إلى محرك التحويل والضغط...', 25);
    if (item.file) {
      form.append('sourceFile', item.file);
    } else if (item.arrayBuffer) {
      form.append(
        'sourceFile',
        new Blob([item.arrayBuffer]),
        item.name || `source.${item.format}`,
      );
    } else if (item.url) {
      form.append('sourceUrl', item.url);
    } else {
      throw new Error('لم يتم العثور على مصدر الملف');
    }

    if (audioMode === 'replace' && audioFile) {
      form.append('audioFile', audioFile);
    }
  }

  onStatus?.('جاري المعالجة والضغط عبر FFmpeg...', 76);
  const res = await fetch('/api/studio/convert', {
    method: 'POST',
    credentials: 'include',
    headers: getStudioAuthHeaders(),
    body: form,
  });

  if (!res.ok) {
    let errMsg = `فشل التحويل (${res.status})`;
    let codeRequired = false;
    try {
      const json = (await res.json()) as {error?: string; codeRequired?: boolean};
      if (json.error) errMsg = json.error;
      if (json.codeRequired) codeRequired = true;
    } catch {
      // Ignore JSON error parse
    }
    if (res.status === 403 && codeRequired) {
      throw new ActivationRequiredError(errMsg);
    }
    throw new Error(errMsg);
  }

  const blob = await res.blob();
  const headerName = res.headers.get('X-Converted-Filename');
  const headerDuration = Number(res.headers.get('X-Converted-Duration'));
  const ext = res.headers.get('X-Converted-Extension') || targetFormat;
  const baseName = item.name.replace(/\.[^/.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '_');
  const fileName = headerName || `${baseName || 'effect'}-${targetFormat}.${ext}`;

  onStatus?.('تم التحويل والضغط بنجاح', 100);
  return {
    blob,
    fileName,
    mimeType: blob.type || 'application/octet-stream',
    targetFormat,
    durationSec:
      Number.isFinite(headerDuration) && headerDuration > 0
        ? headerDuration
        : capturedMeta.durationSec,
    fps: capturedMeta.exportFps,
    framesCount: capturedMeta.framesCount,
    originalSizeBytes,
  };
}
