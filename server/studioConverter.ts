import {spawn} from 'child_process';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

export interface ServerDualBoxMeta {
  kind: 'vapc' | 'yyeva';
  videoWidth: number;
  videoHeight: number;
  renderWidth: number;
  renderHeight: number;
  fps?: number;
  totalFrames?: number;
  rgbFrame: [number, number, number, number];
  alphaFrame: [number, number, number, number];
}

export interface MediaProbeResult {
  hasAudio: boolean;
  audioCodec?: string;
  audioSampleRate?: number;
  audioChannels?: number;
  videoCodec?: string;
  pixFmt?: string;
  hasAlphaChannel: boolean;
  width?: number;
  height?: number;
  durationSec?: number;
  fps?: number;
  dualBoxMeta?: ServerDualBoxMeta | null;
}

export type StudioTargetFormat =
  | 'mp4'
  | 'mov'
  | 'vap'
  | 'yyeva'
  | 'dual-channel'
  | 'svga'
  | 'gif'
  | 'webp'
  | 'apng';

export type CompressionLevel = 'high' | 'balanced' | 'compact' | 'ultra';

function runCommand(
  cmd: string,
  args: string[],
  timeoutMs = 300000,
): Promise<{code: number; stdout: string; stderr: string}> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, {stdio: ['ignore', 'pipe', 'pipe']});
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore kill errors
        }
        reject(new Error(`${cmd} timed out after ${Math.round(timeoutMs / 1000)}s`));
      }
    }, timeoutMs);

    proc.stdout.on('data', (d: Buffer) => outChunks.push(d));
    proc.stderr.on('data', (d: Buffer) => errChunks.push(d));
    proc.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve({
          code: code ?? 1,
          stdout: Buffer.concat(outChunks).toString('utf8'),
          stderr: Buffer.concat(errChunks).toString('utf8'),
        });
      }
    });
  });
}

function parseFractionFps(raw: unknown): number | undefined {
  if (typeof raw !== 'string' || !raw.includes('/')) return undefined;
  const [nStr, dStr] = raw.split('/');
  const n = Number(nStr);
  const d = Number(dStr);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0) return undefined;
  return Number((n / d).toFixed(2));
}

function tryParseJsonBuf(buf: Buffer): Record<string, unknown> | null {
  try {
    const text = buf.toString('utf8');
    const first = text.indexOf('{');
    const last = text.lastIndexOf('}');
    if (first === -1 || last <= first) return null;
    const obj = JSON.parse(text.slice(first, last + 1));
    return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function parseTuple4(val: unknown): [number, number, number, number] | null {
  if (!Array.isArray(val) || val.length < 4) return null;
  const nums = val.slice(0, 4).map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

export function inspectMp4AlphaBoxesServer(inputPath: string): ServerDualBoxMeta | null {
  try {
    const stat = fs.statSync(inputPath);
    if (!stat.isFile() || stat.size < 16 || stat.size > 200 * 1024 * 1024) {
      return null;
    }
    const bytes = fs.readFileSync(inputPath);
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
    const found: Array<{type: string; payload: Buffer}> = [];

    const scan = (start: number, end: number, depth: number) => {
      if (depth > 7) return;
      let pos = start;
      while (pos + 8 <= end) {
        let size = bytes.readUInt32BE(pos);
        const type = bytes.subarray(pos + 4, pos + 8).toString('ascii');
        let headerSize = 8;
        if (size === 1) {
          if (pos + 16 > end) break;
          size = Number(bytes.readBigUInt64BE(pos + 8));
          headerSize = 16;
        } else if (size === 0) {
          size = end - pos;
        }
        if (size < headerSize || pos + size > end) break;
        const boxEnd = pos + size;
        if (type === 'vapc') {
          found.push({type: 'vapc', payload: bytes.subarray(pos + headerSize, boxEnd)});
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
            type === 'meta' && pos + headerSize + 4 <= boxEnd
              ? pos + headerSize + 4
              : pos + headerSize;
          scan(innerStart, boxEnd, depth + 1);
        }
        pos = boxEnd;
      }
    };

    scan(0, bytes.length, 0);

    if (found.length === 0) {
      for (const marker of ['vapc', 'yyev'] as const) {
        const idx = bytes.indexOf(marker, 4);
        if (idx >= 4) {
          const boxSize = bytes.readUInt32BE(idx - 4);
          if (boxSize >= 12 && boxSize <= 2 * 1024 * 1024 && idx - 4 + boxSize <= bytes.length) {
            found.push({
              type: marker === 'vapc' ? 'vapc' : 'yyeva',
              payload: bytes.subarray(idx + 4, idx - 4 + boxSize),
            });
          }
        }
      }
    }

    for (const item of found) {
      let json = tryParseJsonBuf(item.payload);
      if (!json && item.payload.length > 4) {
        for (const fn of [zlib.inflateSync, zlib.inflateRawSync]) {
          try {
            json = tryParseJsonBuf(fn(item.payload));
            if (json) break;
          } catch {
            // Try next inflate mode
          }
        }
      }
      if (!json && item.payload.length > 8) {
        try {
          const b64 = Buffer.from(item.payload.toString('ascii').trim(), 'base64');
          json = tryParseJsonBuf(b64);
          if (!json) {
            for (const fn of [zlib.inflateSync, zlib.inflateRawSync]) {
              try {
                json = tryParseJsonBuf(fn(b64));
                if (json) break;
              } catch {
                // Ignore
              }
            }
          }
        } catch {
          // Ignore
        }
      }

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
        const rgbFrame = parseTuple4(info?.rgbFrame);
        const alphaFrame = parseTuple4(info?.aFrame || info?.alphaFrame);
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
          };
        }
      }

      if (resolvedType === 'yyeva') {
        const descript = (json?.descript && typeof json.descript === 'object'
          ? json.descript
          : json) as Record<string, unknown> | null;
        const vw = Number(descript?.width || 0);
        const vh = Number(descript?.height || 0);
        const rgbFrame = parseTuple4(descript?.rgbFrame);
        const alphaFrame = parseTuple4(descript?.alphaFrame || descript?.aFrame);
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
          };
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

export async function probeMediaFile(inputPathOrUrl: string): Promise<MediaProbeResult> {
  const res = await runCommand(
    'ffprobe',
    [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      inputPathOrUrl,
    ],
    20000,
  );

  if (res.code !== 0 || !res.stdout) {
    throw new Error('تعذر فحص ملف الميديا عبر ffprobe');
  }

  const parsed = JSON.parse(res.stdout) as {
    format?: {duration?: string};
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      pix_fmt?: string;
      width?: number;
      height?: number;
      sample_rate?: string;
      channels?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
    }>;
  };

  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const pixFmt = videoStream?.pix_fmt || '';
  const hasAlphaChannel = /yuva|rgba|bgra|argb|abgr|pal8|ya8/i.test(pixFmt);
  const durationNum = Number(
    videoStream?.duration || parsed.format?.duration || 0,
  );
  const dualBoxMeta = fs.existsSync(inputPathOrUrl)
    ? inspectMp4AlphaBoxesServer(inputPathOrUrl)
    : null;

  return {
    hasAudio: Boolean(audioStream),
    audioCodec: audioStream?.codec_name,
    audioSampleRate: audioStream?.sample_rate ? Number(audioStream.sample_rate) : undefined,
    audioChannels: audioStream?.channels,
    videoCodec: videoStream?.codec_name,
    pixFmt: pixFmt || undefined,
    hasAlphaChannel: hasAlphaChannel || Boolean(dualBoxMeta),
    width: videoStream?.width,
    height: videoStream?.height,
    durationSec:
      Number.isFinite(durationNum) && durationNum > 0
        ? Number(durationNum.toFixed(2))
        : undefined,
    fps:
      parseFractionFps(videoStream?.avg_frame_rate) ||
      parseFractionFps(videoStream?.r_frame_rate),
    dualBoxMeta,
  };
}

function makeMp4Box(type: string, payload: Buffer): Buffer {
  const box = Buffer.alloc(8 + payload.length);
  box.writeUInt32BE(box.length, 0);
  box.write(type.slice(0, 4), 4, 'ascii');
  payload.copy(box, 8);
  return box;
}

/**
 * Appends a genuine vapc or yyev atom inside moov/udta when moov resides at the end of the file
 * (default FFmpeg MP4 output without faststart), keeping all mdat stco/co64 chunk offsets 100% intact.
 */
export function injectMp4AlphaAtom(
  mp4Buffer: Buffer,
  kind: 'vapc' | 'yyeva',
  renderWidth: number,
  renderHeight: number,
  fps = 24,
  totalFrames = 48,
): Buffer {
  const safeW = Math.max(2, Math.floor(renderWidth / 2) * 2);
  const safeH = Math.max(2, Math.floor(renderHeight / 2) * 2);
  const videoW = safeW * 2;
  const videoH = safeH;

  let customAtom: Buffer;
  if (kind === 'vapc') {
    const json = JSON.stringify({
      info: {
        v: 2,
        f: totalFrames,
        w: safeW,
        h: safeH,
        fps: Math.max(1, Math.round(fps || 24)),
        videoW,
        videoH,
        orien: 0,
        isVapx: 0,
        rgbFrame: [0, 0, safeW, safeH],
        aFrame: [safeW, 0, safeW, safeH],
      },
    });
    customAtom = makeMp4Box('vapc', Buffer.from(json, 'utf8'));
  } else {
    const json = JSON.stringify({
      descript: {
        width: videoW,
        height: videoH,
        isEffect: 1,
        version: 1,
        fps: Math.max(1, Math.round(fps || 24)),
        rgbFrame: [0, 0, safeW, safeH],
        alphaFrame: [safeW, 0, safeW, safeH],
      },
      effect: [],
    });
    const deflated = zlib.deflateSync(Buffer.from(json, 'utf8'));
    customAtom = makeMp4Box('yyev', deflated);
  }

  const udtaBox = makeMp4Box('udta', customAtom);

  let pos = 0;
  let moovOffset = -1;
  let moovSize = 0;
  let mdatOffset = -1;

  while (pos + 8 <= mp4Buffer.length) {
    let size = mp4Buffer.readUInt32BE(pos);
    const type = mp4Buffer.subarray(pos + 4, pos + 8).toString('ascii');
    if (size === 1 && pos + 16 <= mp4Buffer.length) {
      size = Number(mp4Buffer.readBigUInt64BE(pos + 8));
    } else if (size === 0) {
      size = mp4Buffer.length - pos;
    }
    if (size < 8 || pos + size > mp4Buffer.length) break;
    if (type === 'moov') {
      moovOffset = pos;
      moovSize = size;
    } else if (type === 'mdat') {
      mdatOffset = pos;
    }
    pos += size;
  }

  if (moovOffset !== -1 && moovOffset > mdatOffset) {
    const moovEnd = moovOffset + moovSize;
    const before = mp4Buffer.subarray(0, moovEnd);
    const after = mp4Buffer.subarray(moovEnd);
    const out = Buffer.concat([before, udtaBox, after]);
    out.writeUInt32BE(moovSize + udtaBox.length, moovOffset);
    return out;
  }

  return Buffer.concat([mp4Buffer, udtaBox]);
}

// Ultra-fast server-side SVGA 2.0 Protobuf + zlib builder (zero N^2 allocations)
function encodeVarintArr(value: number): number[] {
  const out: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function pbBytesBuf(fieldNumber: number, data: Buffer): Buffer {
  const tag = Buffer.from(encodeVarintArr((fieldNumber << 3) | 2));
  const len = Buffer.from(encodeVarintArr(data.length));
  return Buffer.concat([tag, len, data]);
}

function pbStringBuf(fieldNumber: number, str: string): Buffer {
  return pbBytesBuf(fieldNumber, Buffer.from(str, 'utf8'));
}

function pbFloatBuf(fieldNumber: number, num: number): Buffer {
  const tag = Buffer.from(encodeVarintArr((fieldNumber << 3) | 5));
  const f = Buffer.allocUnsafe(4);
  f.writeFloatLE(num, 0);
  return Buffer.concat([tag, f]);
}

function pbInt32Buf(fieldNumber: number, num: number): Buffer {
  return Buffer.from([
    ...encodeVarintArr((fieldNumber << 3) | 0),
    ...encodeVarintArr(num),
  ]);
}

function buildSvgaFileBufferFromPngPaths(
  pngPaths: string[],
  width: number,
  height: number,
  fps: number,
  deflateLevel: number,
): Buffer {
  const totalFrames = pngPaths.length;
  const params = Buffer.concat([
    pbFloatBuf(1, width),
    pbFloatBuf(2, height),
    pbInt32Buf(3, Math.max(1, Math.round(fps))),
    pbInt32Buf(4, totalFrames),
  ]);

  const layout = Buffer.concat([
    pbFloatBuf(1, 0),
    pbFloatBuf(2, 0),
    pbFloatBuf(3, width),
    pbFloatBuf(4, height),
  ]);
  // Pre-build identical frame entities ONCE so building N sprites is O(N) memory, not O(N^2) objects
  const frameZero = pbBytesBuf(2, Buffer.concat([pbFloatBuf(1, 0.0), pbBytesBuf(2, layout)]));
  const frameOne = pbBytesBuf(2, Buffer.concat([pbFloatBuf(1, 1.0), pbBytesBuf(2, layout)]));

  const chunks: Buffer[] = [pbStringBuf(1, '2.0'), pbBytesBuf(2, params)];

  for (let i = 0; i < totalFrames; i += 1) {
    const key = `f_${i}`;
    const pngBuf = fs.readFileSync(pngPaths[i]);
    chunks.push(pbBytesBuf(3, Buffer.concat([pbStringBuf(1, key), pbBytesBuf(2, pngBuf)])));
  }

  for (let i = 0; i < totalFrames; i += 1) {
    const keyBuf = pbStringBuf(1, `f_${i}`);
    const spriteBodyLen =
      keyBuf.length + frameOne.length + frameZero.length * Math.max(0, totalFrames - 1);
    const spritePayload = Buffer.allocUnsafe(spriteBodyLen);
    let offset = 0;
    keyBuf.copy(spritePayload, offset);
    offset += keyBuf.length;
    for (let t = 0; t < totalFrames; t += 1) {
      const src = t === i ? frameOne : frameZero;
      src.copy(spritePayload, offset);
      offset += src.length;
    }
    chunks.push(pbBytesBuf(4, spritePayload));
  }

  const movieBuf = Buffer.concat(chunks);
  return zlib.deflateSync(movieBuf, {level: deflateLevel});
}

export interface ConvertStudioParams {
  sourcePath?: string;
  framesDir?: string;
  sourceFormat: string;
  targetFormat: StudioTargetFormat;
  audioPath?: string;
  audioMode: 'keep' | 'replace' | 'mute';
  fps?: number;
  preserveOriginalTiming?: boolean;
  compressionLevel?: CompressionLevel;
  scalePercent?: number;
  dualLayout?: 'auto' | 'rgb-left' | 'alpha-left' | 'rgb-top' | 'alpha-top';
  movAlpha?: boolean;
  outputDir: string;
}

function formatFfmpegError(stderr: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        Boolean(l) &&
        !l.startsWith('ffmpeg version') &&
        !l.startsWith('built with') &&
        !l.startsWith('configuration:') &&
        !l.startsWith('lib'),
    );
  const tail = lines.slice(-4).join(' · ');
  return tail.slice(0, 260) || 'خطأ غير متوقع في محرك FFmpeg';
}

function isWebpFile(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, hdr, 0, 12, 0);
    fs.closeSync(fd);
    return (
      bytesRead >= 12 &&
      hdr.subarray(0, 4).toString('ascii') === 'RIFF' &&
      hdr.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  } catch {
    return filePath.toLowerCase().endsWith('.webp');
  }
}

async function decodeWebpWithImageMagick(
  inputPath: string,
  outputDir: string,
): Promise<{
  framesDir: string;
  fps: number;
  durationSec: number;
  width?: number;
  height?: number;
}> {
  const framesDir = path.join(outputDir, 'webp_decoded_frames');
  fs.mkdirSync(framesDir, {recursive: true});

  let delaysCs: number[] = [];
  let imgW: number | undefined;
  let imgH: number | undefined;
  try {
    const idRes = await runCommand(
      'identify',
      ['-format', '%T|%w|%h\n', inputPath],
      30000,
    );
    if (idRes.code === 0 && idRes.stdout) {
      const rows = idRes.stdout
        .split(/\r?\n/)
        .map((r) => r.trim())
        .filter(Boolean);
      for (const row of rows) {
        const [tStr, wStr, hStr] = row.split('|');
        const t = Number(tStr);
        delaysCs.push(Number.isFinite(t) && t > 0 ? t : 8);
        if (!imgW && Number(wStr) > 0) imgW = Number(wStr);
        if (!imgH && Number(hStr) > 0) imgH = Number(hStr);
      }
    }
  } catch {
    delaysCs = [];
  }

  const convRes = await runCommand(
    'convert',
    [inputPath, '-coalesce', '-scene', '1', path.join(framesDir, 'frame_%05d.png')],
    120000,
  );

  const generated = fs
    .readdirSync(framesDir)
    .filter((f) => f.endsWith('.png'))
    .sort();
  if (convRes.code !== 0 || generated.length === 0) {
    throw new Error(
      `تعذر فك إطارات ملف WebP: ${convRes.stderr.split('\n').slice(-2).join(' ').slice(0, 180)}`,
    );
  }

  const totalCs =
    delaysCs.length > 0
      ? delaysCs.reduce((acc, v) => acc + v, 0)
      : generated.length * 8;
  const durationSec = Math.max(0.2, Number((totalCs / 100).toFixed(2)));
  const fps =
    generated.length > 1
      ? Math.max(6, Math.min(60, Math.round(generated.length / durationSec)))
      : 24;

  return {framesDir, fps, durationSec, width: imgW, height: imgH};
}

export async function convertStudioEffect(params: ConvertStudioParams): Promise<{
  outputPath: string;
  fileName: string;
  mimeType: string;
  extension: string;
  durationSec?: number;
}> {
  const {
    sourcePath: rawSourcePath,
    framesDir: rawFramesDir,
    sourceFormat,
    targetFormat,
    audioPath,
    audioMode,
    fps = 24,
    preserveOriginalTiming = true,
    compressionLevel = 'balanced',
    scalePercent = 100,
    dualLayout = 'auto',
    movAlpha = false,
    outputDir,
  } = params;

  let sourcePath = rawSourcePath;
  let framesDir = rawFramesDir;
  let effectiveFps = fps;
  let preDecodedDurationSec: number | undefined;
  let preDecodedWidth: number | undefined;
  let preDecodedHeight: number | undefined;

  // FFmpeg 4.x fails on animated RIFF WebP chunks — decode cleanly via ImageMagick coalesce
  if (
    !framesDir &&
    sourcePath &&
    (sourceFormat === 'webp' || sourcePath.toLowerCase().endsWith('.webp') || isWebpFile(sourcePath))
  ) {
    const decoded = await decodeWebpWithImageMagick(sourcePath, outputDir);
    framesDir = decoded.framesDir;
    if (preserveOriginalTiming) {
      effectiveFps = decoded.fps;
    }
    preDecodedDurationSec = decoded.durationSec;
    preDecodedWidth = decoded.width;
    preDecodedHeight = decoded.height;
    sourcePath = undefined;
  }

  const isFromFrames = Boolean(framesDir);

  let frameInputExt: 'webp' | 'png' = 'png';
  if (framesDir && fs.existsSync(framesDir)) {
    const frameFiles = fs.readdirSync(framesDir);
    if (frameFiles.some((f) => f.endsWith('.webp')) && !frameFiles.some((f) => f.endsWith('.png'))) {
      frameInputExt = 'webp';
    }
  }

  let probe: MediaProbeResult | null = null;
  if (sourcePath) {
    try {
      probe = await probeMediaFile(sourcePath);
    } catch {
      probe = null;
    }
  }

  let audioProbe: MediaProbeResult | null = null;
  if (audioPath) {
    try {
      audioProbe = await probeMediaFile(audioPath);
    } catch {
      audioProbe = null;
    }
    if (audioProbe && !audioProbe.hasAudio) {
      throw new Error('ملف الصوت المرفوع لا يحتوي على مسار صوتي صالح');
    }
  }

  const sourceBoxMeta = probe?.dualBoxMeta ?? null;
  const isSourceSplitVideo =
    !isFromFrames &&
    (sourceFormat === 'vap' ||
      sourceFormat === 'yyeva' ||
      sourceFormat === 'dual-channel' ||
      Boolean(sourceBoxMeta));

  const resolvedSourceFps =
    probe?.fps && probe.fps >= 4 && probe.fps <= 60 ? probe.fps : effectiveFps;
  const safeFps = Math.max(
    6,
    Math.min(
      60,
      Math.round(preserveOriginalTiming && !isFromFrames ? resolvedSourceFps : effectiveFps),
    ),
  );
  const safeScale = Math.max(0.25, Math.min(1, Number(scalePercent || 100) / 100));

  const compressionMap: Record<
    CompressionLevel,
    {
      crf: string;
      preset: string;
      audioBitrate: string;
      webpQuality: string;
      gifColors: number;
      gifDither: string;
      apngQuantizeColors: number | null;
      proresQ: string;
      svgaMaxDim: number;
      svgaDeflateLevel: number;
      rasterMaxDim: number;
    }
  > = {
    high: {
      crf: '18',
      preset: 'fast',
      audioBitrate: '192k',
      webpQuality: '90',
      gifColors: 256,
      gifDither: 'sierra2_4a',
      apngQuantizeColors: null,
      proresQ: '4',
      svgaMaxDim: 840,
      svgaDeflateLevel: 6,
      rasterMaxDim: 1080,
    },
    balanced: {
      crf: '24',
      preset: 'medium',
      audioBitrate: '128k',
      webpQuality: '75',
      gifColors: 128,
      gifDither: 'bayer:bayer_scale=3',
      apngQuantizeColors: null,
      proresQ: '9',
      svgaMaxDim: 640,
      svgaDeflateLevel: 7,
      rasterMaxDim: 800,
    },
    compact: {
      crf: '29',
      preset: 'medium',
      audioBitrate: '96k',
      webpQuality: '56',
      gifColors: 64,
      gifDither: 'bayer:bayer_scale=2',
      apngQuantizeColors: 192,
      proresQ: '15',
      svgaMaxDim: 480,
      svgaDeflateLevel: 9,
      rasterMaxDim: 600,
    },
    ultra: {
      crf: '33',
      preset: 'slow',
      audioBitrate: '64k',
      webpQuality: '40',
      gifColors: 32,
      gifDither: 'none',
      apngQuantizeColors: 96,
      proresQ: '22',
      svgaMaxDim: 360,
      svgaDeflateLevel: 9,
      rasterMaxDim: 450,
    },
  };
  const comp = compressionMap[compressionLevel] ?? compressionMap.balanced;

  const hasKnownDimensions = Boolean(
    (probe?.width && probe?.height) || (sourceBoxMeta?.videoWidth && sourceBoxMeta?.videoHeight),
  );

  const resolveSplitRects = (): {
    rx: number;
    ry: number;
    rw: number;
    rh: number;
    ax: number;
    ay: number;
    aw: number;
    ah: number;
  } => {
    const srcW = probe?.width || sourceBoxMeta?.videoWidth || preDecodedWidth || 720;
    const srcH = probe?.height || sourceBoxMeta?.videoHeight || preDecodedHeight || 720;

    if (dualLayout === 'auto' && sourceBoxMeta) {
      let [rx, ry, rw, rh] = sourceBoxMeta.rgbFrame;
      let [ax, ay, aw, ah] = sourceBoxMeta.alphaFrame;
      rx = Math.max(0, Math.min(srcW - 2, Math.round(rx)));
      ry = Math.max(0, Math.min(srcH - 2, Math.round(ry)));
      rw = Math.max(2, Math.min(srcW - rx, Math.round(rw)));
      rh = Math.max(2, Math.min(srcH - ry, Math.round(rh)));
      ax = Math.max(0, Math.min(srcW - 2, Math.round(ax)));
      ay = Math.max(0, Math.min(srcH - 2, Math.round(ay)));
      aw = Math.max(2, Math.min(srcW - ax, Math.round(aw)));
      ah = Math.max(2, Math.min(srcH - ay, Math.round(ah)));
      rw = Math.max(2, Math.floor(rw / 2) * 2);
      rh = Math.max(2, Math.floor(rh / 2) * 2);
      aw = Math.max(2, Math.floor(aw / 2) * 2);
      ah = Math.max(2, Math.floor(ah / 2) * 2);
      return {rx, ry, rw, rh, ax, ay, aw, ah};
    }

    const effLayout =
      dualLayout === 'auto' ? (srcW >= srcH ? 'rgb-left' : 'rgb-top') : dualLayout;
    const halfW = Math.max(2, Math.floor(srcW / 2));
    const halfH = Math.max(2, Math.floor(srcH / 2));
    if (effLayout === 'alpha-left') {
      return {rx: halfW, ry: 0, rw: srcW - halfW, rh: srcH, ax: 0, ay: 0, aw: halfW, ah: srcH};
    }
    if (effLayout === 'rgb-top') {
      return {rx: 0, ry: 0, rw: srcW, rh: halfH, ax: 0, ay: halfH, aw: srcW, ah: srcH - halfH};
    }
    if (effLayout === 'alpha-top') {
      return {rx: 0, ry: halfH, rw: srcW, rh: srcH - halfH, ax: 0, ay: 0, aw: srcW, ah: halfH};
    }
    return {rx: 0, ry: 0, rw: halfW, rh: srcH, ax: halfW, ay: 0, aw: srcW - halfW, ah: srcH};
  };

  const resolveSymbolicSplitExpr = () => {
    const halfW = 'trunc(iw/4)*2';
    const halfH = 'trunc(ih/4)*2';
    const fullW = 'trunc(iw/2)*2';
    const fullH = 'trunc(ih/2)*2';
    if (dualLayout === 'alpha-left') {
      return {
        rgbCrop: `crop=${halfW}:${fullH}:${halfW}:0`,
        alphaCrop: `crop=${halfW}:${fullH}:0:0`,
      };
    }
    if (dualLayout === 'rgb-top') {
      return {
        rgbCrop: `crop=${fullW}:${halfH}:0:0`,
        alphaCrop: `crop=${fullW}:${halfH}:0:${halfH}`,
      };
    }
    if (dualLayout === 'alpha-top') {
      return {
        rgbCrop: `crop=${fullW}:${halfH}:0:${halfH}`,
        alphaCrop: `crop=${fullW}:${halfH}:0:0`,
      };
    }
    if (dualLayout === 'auto') {
      return {
        rgbCrop: `crop='if(gte(iw,ih),${halfW},${fullW})':'if(gte(iw,ih),${fullH},${halfH})':0:0`,
        alphaCrop: `crop='if(gte(iw,ih),${halfW},${fullW})':'if(gte(iw,ih),${fullH},${halfH})':'if(gte(iw,ih),${halfW},0)':'if(gte(iw,ih),0,${halfH})'`,
      };
    }
    return {
      rgbCrop: `crop=${halfW}:${fullH}:0:0`,
      alphaCrop: `crop=${halfW}:${fullH}:${halfW}:0`,
    };
  };

  const getSplitDeconstructFilter = (): string => {
    if (!hasKnownDimensions && !sourceBoxMeta) {
      const sym = resolveSymbolicSplitExpr();
      return `[0:v]split=2[sr][sa];[sr]${sym.rgbCrop},format=rgba[rgb];[sa]${sym.alphaCrop},format=gray[alpha];[rgb][alpha]alphamerge,format=rgba`;
    }
    const {rx, ry, rw, rh, ax, ay, aw, ah} = resolveSplitRects();
    const alphaScale = aw !== rw || ah !== rh ? `,scale=${rw}:${rh}:flags=bicubic` : '';
    return `[0:v]split=2[sr][sa];[sr]crop=${rw}:${rh}:${rx}:${ry},format=rgba[rgb];[sa]crop=${aw}:${ah}:${ax}:${ay}${alphaScale},format=gray[alpha];[rgb][alpha]alphamerge,format=rgba`;
  };

  const getSplitRgbOnlyFilter = (): string => {
    if (!hasKnownDimensions && !sourceBoxMeta) {
      const sym = resolveSymbolicSplitExpr();
      return `[0:v]${sym.rgbCrop}`;
    }
    const {rx, ry, rw, rh} = resolveSplitRects();
    return `[0:v]crop=${rw}:${rh}:${rx}:${ry}`;
  };

  const scaleExpr =
    safeScale < 0.99
      ? `scale=trunc(iw*${safeScale.toFixed(2)}/2)*2:trunc(ih*${safeScale.toFixed(2)}/2)*2:flags=lanczos`
      : 'scale=trunc(iw/2)*2:trunc(ih/2)*2';

  const rasterScaleExpr =
    `scale='min(iw*${safeScale.toFixed(2)},${comp.rasterMaxDim})':'min(ih*${safeScale.toFixed(2)},${comp.rasterMaxDim})':force_original_aspect_ratio=decrease:flags=lanczos,` +
    `scale=trunc(iw/2)*2:trunc(ih/2)*2`;

  const fpsStep = !preserveOriginalTiming && !isFromFrames ? `,fps=${safeFps}` : '';

  // Fast server-side SVGA pipeline (FFmpeg PNG sequence -> Node zlib.deflateSync)
  if (targetFormat === 'svga') {
    const svgaFramesDir = path.join(outputDir, 'svga_frames');
    fs.mkdirSync(svgaFramesDir, {recursive: true});

    const args: string[] = ['-y'];
    if (isFromFrames && framesDir) {
      const exactFrameFps = Math.max(6, Math.min(60, Number(effectiveFps) || 24));
      args.push(
        '-start_number',
        '1',
        '-framerate',
        String(exactFrameFps),
        '-i',
        path.join(framesDir, `frame_%05d.${frameInputExt}`),
      );
    } else if (sourcePath) {
      args.push('-i', sourcePath);
    } else {
      throw new Error('لم يتم توفير ملف مصدر للتحويل إلى SVGA');
    }

    const baseRgba = isSourceSplitVideo ? getSplitDeconstructFilter() : '[0:v]format=rgba';
    const dimMax = comp.svgaMaxDim;
    const svgaScale =
      `scale='min(iw*${safeScale.toFixed(2)},${dimMax})':'min(ih*${safeScale.toFixed(2)},${dimMax})':force_original_aspect_ratio=decrease:flags=lanczos,` +
      `pad=${dimMax}:${dimMax}:(ow-iw)/2:(oh-ih)/2:color=black@0,` +
      `scale=trunc(iw/2)*2:trunc(ih/2)*2`;
    let targetSvgaFps = safeFps;
    const estDuration = preDecodedDurationSec ?? probe?.durationSec;
    if (estDuration && estDuration > 0) {
      const estFrames = estDuration * targetSvgaFps;
      if (estFrames > 480) {
        targetSvgaFps = Math.max(8, Number((480 / estDuration).toFixed(2)));
      }
    }
    const svgaFpsFilter =
      !isFromFrames && (!preserveOriginalTiming || targetSvgaFps !== resolvedSourceFps)
        ? `,fps=${targetSvgaFps}`
        : '';

    args.push(
      '-filter_complex',
      `${baseRgba},${svgaScale}${svgaFpsFilter}[vout]`,
      '-map',
      '[vout]',
      '-an',
      path.join(svgaFramesDir, 'frame_%05d.png'),
    );

    const ffRes = await runCommand('ffmpeg', args, 180000);
    if (ffRes.code !== 0) {
      throw new Error(`فشل استخراج إطارات SVGA: ${formatFfmpegError(ffRes.stderr)}`);
    }

    const pngNames = fs
      .readdirSync(svgaFramesDir)
      .filter((n) => n.endsWith('.png'))
      .sort();
    if (pngNames.length === 0) {
      throw new Error('لم يتم إنتاج أي إطارات لملف SVGA');
    }

    const pngPaths = pngNames.map((n) => path.join(svgaFramesDir, n));
    const finalFps =
      estDuration && estDuration > 0
        ? Math.max(6, Math.round(pngPaths.length / estDuration))
        : Math.round(targetSvgaFps);

    const svgaBuf = buildSvgaFileBufferFromPngPaths(
      pngPaths,
      dimMax,
      dimMax,
      finalFps,
      comp.svgaDeflateLevel,
    );
    const outPath = path.join(outputDir, `converted-${Date.now()}.svga`);
    fs.writeFileSync(outPath, svgaBuf);

    return {
      outputPath: outPath,
      fileName: `effect-svga-${Date.now()}.svga`,
      mimeType: 'application/octet-stream',
      extension: 'svga',
      durationSec: estDuration ?? Number((pngPaths.length / Math.max(1, finalFps)).toFixed(2)),
    };
  }

  const extMap: Record<Exclude<StudioTargetFormat, 'svga'>, {ext: string; mime: string}> = {
    mp4: {ext: 'mp4', mime: 'video/mp4'},
    mov: {ext: 'mov', mime: 'video/quicktime'},
    vap: {ext: 'mp4', mime: 'video/mp4'},
    yyeva: {ext: 'mp4', mime: 'video/mp4'},
    'dual-channel': {ext: 'mp4', mime: 'video/mp4'},
    gif: {ext: 'gif', mime: 'image/gif'},
    webp: {ext: 'webp', mime: 'image/webp'},
    apng: {ext: 'apng', mime: 'image/apng'},
  };

  const targetInfo = extMap[targetFormat];
  const outPath = path.join(outputDir, `converted-${Date.now()}.${targetInfo.ext}`);

  const args: string[] = ['-y'];

  if (isFromFrames && framesDir) {
    const exactFrameFps = Math.max(6, Math.min(60, Number(effectiveFps) || 24));
    args.push(
      '-start_number',
      '1',
      '-framerate',
      String(exactFrameFps),
      '-i',
      path.join(framesDir, `frame_%05d.${frameInputExt}`),
    );
  } else if (sourcePath) {
    args.push('-i', sourcePath);
  } else {
    throw new Error('لم يتم توفير ملف مصدر أو إطارات للتحويل');
  }

  const supportsAudioOutput =
    targetFormat === 'mp4' ||
    targetFormat === 'mov' ||
    targetFormat === 'vap' ||
    targetFormat === 'yyeva' ||
    targetFormat === 'dual-channel';

  const useExternalAudio =
    supportsAudioOutput &&
    Boolean(audioPath) &&
    (audioMode === 'replace' || (isFromFrames && audioMode === 'keep'));
  const useSourceAudio =
    !useExternalAudio &&
    supportsAudioOutput &&
    !isFromFrames &&
    Boolean(probe?.hasAudio) &&
    audioMode === 'keep';

  if (useExternalAudio && audioPath) {
    args.push('-i', audioPath);
  }

  const isTargetDual =
    targetFormat === 'vap' || targetFormat === 'yyeva' || targetFormat === 'dual-channel';

  let filterComplex = '';
  const videoOutLabel = '[vout]';

  if (isTargetDual) {
    if (isSourceSplitVideo) {
      if (!hasKnownDimensions && !sourceBoxMeta) {
        const sym = resolveSymbolicSplitExpr();
        const symScale =
          safeScale < 0.99
            ? `,scale=trunc(iw*${safeScale.toFixed(2)}/2)*2:trunc(ih*${safeScale.toFixed(2)}/2)*2:flags=lanczos`
            : ',scale=trunc(iw/2)*2:trunc(ih/2)*2';
        filterComplex =
          `[0:v]split=2[sr][sa];` +
          `[sr]${sym.rgbCrop}${symScale}${fpsStep},format=yuv420p[rgb];` +
          `[sa]${sym.alphaCrop}${symScale}${fpsStep},format=yuv420p[alpha];` +
          `[rgb][alpha]hstack=inputs=2[vout]`;
      } else {
        // Direct RGB + Alpha crop/scale without RGBA roundtrip so VAP <-> YYEVA <-> DualChannel preserves crisp quality & alpha
        const {rx, ry, rw, rh, ax, ay, aw, ah} = resolveSplitRects();
        const outW = Math.max(2, Math.floor((rw * safeScale) / 2) * 2);
        const outH = Math.max(2, Math.floor((rh * safeScale) / 2) * 2);
        filterComplex =
          `[0:v]split=2[sr][sa];` +
          `[sr]crop=${rw}:${rh}:${rx}:${ry},scale=${outW}:${outH}:flags=lanczos${fpsStep},format=yuv420p[rgb];` +
          `[sa]crop=${aw}:${ah}:${ax}:${ay},scale=${outW}:${outH}:flags=bicubic${fpsStep},format=yuv420p[alpha];` +
          `[rgb][alpha]hstack=inputs=2[vout]`;
      }
    } else {
      filterComplex =
        `[0:v]${scaleExpr}${fpsStep},format=rgba,split=2[r_in][a_in];` +
        `[r_in]format=yuv420p[rgb];` +
        `[a_in]alphaextract,format=yuv420p[alpha];` +
        `[rgb][alpha]hstack=inputs=2[vout]`;
    }
  } else if (targetFormat === 'gif') {
    const base = isSourceSplitVideo ? getSplitDeconstructFilter() : '[0:v]format=rgba';
    filterComplex =
      `${base},${rasterScaleExpr}${fpsStep},split[s0][s1];` +
      `[s0]palettegen=max_colors=${comp.gifColors}:reserve_transparent=1:stats_mode=diff[p];` +
      `[s1][p]paletteuse=dither=${comp.gifDither}:alpha_threshold=128[vout]`;
  } else if (targetFormat === 'webp') {
    const base = isSourceSplitVideo ? getSplitDeconstructFilter() : '[0:v]format=rgba';
    filterComplex = `${base},${rasterScaleExpr}${fpsStep}[vout]`;
  } else if (targetFormat === 'apng') {
    const base = isSourceSplitVideo ? getSplitDeconstructFilter() : '[0:v]format=rgba';
    if (comp.apngQuantizeColors !== null) {
      filterComplex =
        `${base},${rasterScaleExpr}${fpsStep},split[s0][s1];` +
        `[s0]palettegen=max_colors=${comp.apngQuantizeColors}:reserve_transparent=1:stats_mode=diff[p];` +
        `[s1][p]paletteuse=dither=bayer:bayer_scale=2:alpha_threshold=128[vout]`;
    } else {
      filterComplex = `${base},${rasterScaleExpr}${fpsStep}[vout]`;
    }
  } else if (targetFormat === 'mov' && movAlpha) {
    const base = isSourceSplitVideo ? getSplitDeconstructFilter() : '[0:v]format=rgba';
    filterComplex = `${base},${scaleExpr}${fpsStep},format=yuva444p10le[vout]`;
  } else {
    if (isSourceSplitVideo) {
      filterComplex = `${getSplitRgbOnlyFilter()},${scaleExpr}${fpsStep},format=yuv420p[vout]`;
    } else {
      filterComplex = `[0:v]${scaleExpr}${fpsStep},format=yuv420p[vout]`;
    }
  }

  let targetAudioDurationSec: number | undefined;
  if (preDecodedDurationSec && preDecodedDurationSec > 0) {
    targetAudioDurationSec = preDecodedDurationSec;
  } else if (isFromFrames && framesDir) {
    const exactFrameFps = Math.max(6, Math.min(60, Number(effectiveFps) || 24));
    const frameCount = fs
      .readdirSync(framesDir)
      .filter((f) => f.endsWith(`.${frameInputExt}`)).length;
    if (frameCount > 0) {
      targetAudioDurationSec = frameCount / exactFrameFps;
    }
  } else if (probe?.durationSec && probe.durationSec > 0) {
    targetAudioDurationSec = probe.durationSec;
  }

  if (useExternalAudio) {
    if (targetAudioDurationSec && targetAudioDurationSec > 0) {
      filterComplex += `;[1:a:0]apad=whole_dur=${targetAudioDurationSec.toFixed(3)}[aout]`;
    } else {
      filterComplex += ';[1:a:0]anull[aout]';
    }
  }

  args.push('-filter_complex', filterComplex, '-map', videoOutLabel);

  if (useExternalAudio) {
    args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', comp.audioBitrate, '-ac', '2', '-ar', '44100');
    if (targetAudioDurationSec && targetAudioDurationSec > 0) {
      args.push('-t', targetAudioDurationSec.toFixed(3));
    } else {
      args.push('-shortest');
    }
  } else if (useSourceAudio) {
    args.push('-map', '0:a:0', '-c:a', 'aac', '-b:a', comp.audioBitrate, '-ac', '2', '-ar', '44100');
  } else {
    args.push('-an');
  }

  if (targetAudioDurationSec && targetAudioDurationSec > 0) {
    args.push('-t', targetAudioDurationSec.toFixed(3));
  }

  if (targetFormat === 'gif') {
    args.push('-loop', '0', '-f', 'gif', outPath);
  } else if (targetFormat === 'webp') {
    args.push(
      '-c:v',
      'libwebp_anim',
      '-lossless',
      '0',
      '-preset',
      'default',
      '-quality',
      comp.webpQuality,
      '-loop',
      '0',
      '-pix_fmt',
      'yuva420p',
      '-f',
      'webp',
      outPath,
    );
  } else if (targetFormat === 'apng') {
    args.push(
      '-f',
      'apng',
      '-plays',
      '0',
      '-pred',
      'mixed',
      '-pix_fmt',
      comp.apngQuantizeColors !== null ? 'pal8' : 'rgba',
      outPath,
    );
  } else if (targetFormat === 'mov' && movAlpha) {
    args.push(
      '-c:v',
      'prores_ks',
      '-profile:v',
      '4444',
      '-qscale:v',
      comp.proresQ,
      '-pix_fmt',
      'yuva444p10le',
      outPath,
    );
  } else if (targetFormat === 'mov') {
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      comp.preset,
      '-crf',
      comp.crf,
      '-pix_fmt',
      'yuv420p',
      outPath,
    );
  } else {
    // Strip encoder udta metadata for vap/yyeva so our moov/udta/(vapc|yyeva) is the sole clean metadata box
    if (targetFormat === 'vap' || targetFormat === 'yyeva') {
      args.push('-map_metadata', '-1');
    }
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      comp.preset,
      '-crf',
      comp.crf,
      '-pix_fmt',
      'yuv420p',
    );
    if (targetFormat === 'mp4') {
      args.push('-movflags', '+faststart');
    }
    args.push(outPath);
  }

  const ffRes = await runCommand('ffmpeg', args, 300000);
  if (ffRes.code !== 0 || !fs.existsSync(outPath)) {
    throw new Error(`فشل التحويل بواسطة FFmpeg: ${formatFfmpegError(ffRes.stderr)}`);
  }

  let outProbe: MediaProbeResult | null = null;
  try {
    outProbe = await probeMediaFile(outPath);
  } catch {
    outProbe = null;
  }

  if (targetFormat === 'vap' || targetFormat === 'yyeva') {
    try {
      const vidW = outProbe?.width || 720;
      const vidH = outProbe?.height || 720;
      const renderW = Math.max(2, Math.floor(vidW / 2));
      const renderH = vidH;
      const framesTotal = Math.max(
        1,
        Math.round(
          (outProbe?.durationSec || preDecodedDurationSec || probe?.durationSec || 2) *
            (outProbe?.fps || safeFps),
        ),
      );
      const rawBuf = fs.readFileSync(outPath);
      const taggedBuf = injectMp4AlphaAtom(
        rawBuf,
        targetFormat === 'vap' ? 'vapc' : 'yyeva',
        renderW,
        renderH,
        outProbe?.fps || safeFps,
        framesTotal,
      );
      fs.writeFileSync(outPath, taggedBuf);
    } catch {
      // Keep playable dual-channel MP4 even if atom probe fallback occurred
    }
  }

  const labelStamp = targetFormat === 'dual-channel' ? 'dual' : targetFormat;
  return {
    outputPath: outPath,
    fileName: `effect-${labelStamp}-${Date.now()}.${targetInfo.ext}`,
    mimeType: targetInfo.mime,
    extension: targetInfo.ext,
    durationSec:
      outProbe?.durationSec ??
      preDecodedDurationSec ??
      probe?.durationSec ??
      targetAudioDurationSec,
  };
}
