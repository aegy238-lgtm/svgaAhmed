import fs from 'fs';
import type {IncomingMessage, ServerResponse} from 'http';
import path from 'path';
import {Readable} from 'stream';
import {EMBEDDED_GIFTS as bakedManifest} from '../../../src/data/embeddedGifts';
import type {MergedGiftEntry} from '../../../src/types/gift';

const GIFT_ID_REGEX = /^GIFT_\d{6,}$/;

function inferFormatAndMime(urlOrPath: string, explicitFormat?: string): {ext: string; mime: string} {
  const clean = (urlOrPath || '').split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith('.svga') || explicitFormat === 'svga') {
    return {ext: 'svga', mime: 'application/octet-stream'};
  }
  if (clean.endsWith('.webp') || explicitFormat === 'webp') {
    return {ext: 'webp', mime: 'image/webp'};
  }
  if (clean.endsWith('.png') || explicitFormat === 'png') {
    return {ext: 'png', mime: 'image/png'};
  }
  return {ext: 'mp4', mime: 'video/mp4'};
}

function loadMediaConfig(): {cdnBaseUrl?: string} {
  try {
    const filePath = path.join(process.cwd(), 'src', 'data', 'mediaConfig.json');
    if (!fs.existsSync(filePath)) return {};
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as {cdnBaseUrl?: string};
  } catch {
    return {};
  }
}

function findEntryById(giftId: string): MergedGiftEntry | undefined {
  const fromEmbedded = Array.isArray(bakedManifest)
    ? (bakedManifest as MergedGiftEntry[]).find((m) => m.id === giftId)
    : undefined;
  if (fromEmbedded) return fromEmbedded;

  try {
    const partsRoot = path.join(process.cwd(), 'src', 'data', 'gift-parts');
    if (fs.existsSync(partsRoot)) {
      const partDirs = fs
        .readdirSync(partsRoot, {withFileTypes: true})
        .filter((d) => d.isDirectory() && /^part-\d+$/i.test(d.name))
        .map((d) => d.name);
      for (const dirName of partDirs) {
        const jsonPath = path.join(partsRoot, dirName, 'gifts.json');
        if (!fs.existsSync(jsonPath)) continue;
        const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        if (Array.isArray(parsed)) {
          const found = parsed.find((m) => m && m.id === giftId);
          if (found) return found as MergedGiftEntry;
        }
      }
    }
  } catch {
    // Fall through to gifts.json
  }

  try {
    const giftsJsonPath = path.join(process.cwd(), 'src', 'data', 'gifts.json');
    if (fs.existsSync(giftsJsonPath)) {
      const parsed = JSON.parse(fs.readFileSync(giftsJsonPath, 'utf8'));
      if (Array.isArray(parsed)) {
        const found = parsed.find((m) => m && m.id === giftId);
        if (found) return found as MergedGiftEntry;
      }
    }
  } catch {
    // Ignore parse errors
  }

  return undefined;
}

function resolveExternalOrCdnUrl(entry: MergedGiftEntry, origin: string): string {
  const raw = entry.file || `/gifts/${entry.id}.mp4`;
  if (/^https?:\/\//i.test(raw)) return raw;
  const mediaConfig = loadMediaConfig();
  const cdn =
    typeof mediaConfig?.cdnBaseUrl === 'string'
      ? mediaConfig.cdnBaseUrl.trim().replace(/\/+$/, '')
      : '';
  const rel = raw.startsWith('/') ? raw : `/${raw}`;
  return cdn ? `${cdn}${rel}` : `${origin}${rel}`;
}

function parseGiftIdFromRequest(req: IncomingMessage): string | null {
  const queryId = (req as IncomingMessage & {query?: Record<string, string | string[]>}).query?.id;
  if (typeof queryId === 'string' && GIFT_ID_REGEX.test(queryId)) {
    return queryId;
  }
  const rawUrl = req.url || '';
  const pathOnly = rawUrl.split('?')[0] || '';
  const match = pathOnly.match(/^\/api\/gifts\/(GIFT_\d{6,})\/download\/?$/);
  return match ? match[1] : null;
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(res, 405, {error: 'Method not allowed'});
    return;
  }

  const giftId = parseGiftIdFromRequest(req);
  if (!giftId) {
    sendJson(res, 400, {error: 'معرّف الهدية غير صالح'});
    return;
  }

  const entry = findEntryById(giftId);
  if (!entry) {
    sendJson(res, 404, {error: 'ملف الفيديو غير موجود'});
    return;
  }

  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = Array.isArray(protoHeader) ? protoHeader[0] : protoHeader || 'https';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
  const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  const origin = `${proto}://${host}`;
  const targetUrl = resolveExternalOrCdnUrl(entry, origin);

  try {
    const upstream = await fetch(targetUrl, {
      method: method === 'HEAD' ? 'HEAD' : 'GET',
      headers: {'User-Agent': 'Mozilla/5.0'},
    });

    if (!upstream.ok) {
      sendJson(res, 502, {error: 'تعذر جلب ملف الفيديو من المصدر'});
      return;
    }

    const {ext, mime} = inferFormatAndMime(targetUrl, entry.format);
    res.statusCode = 200;
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `attachment; filename="${giftId}.${ext}"`);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const len = upstream.headers.get('content-length');
    if (len) res.setHeader('Content-Length', len);

    if (method === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(
      upstream.body as unknown as import('stream/web').ReadableStream,
    );
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  } catch {
    if (!res.headersSent) {
      sendJson(res, 502, {error: 'تعذر تحميل ملف الفيديو حالياً'});
    }
  }
}
