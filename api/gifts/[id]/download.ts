import fs from 'fs';
import type {IncomingMessage, ServerResponse} from 'http';
import path from 'path';
import {Readable} from 'stream';
import {EMBEDDED_GIFTS as bakedManifest} from '../../../src/data/embeddedGifts';
import type {MergedGiftEntry} from '../../../src/types/gift';

const GIFT_ID_REGEX = /^GIFT_\d{6,}$/;

function loadMediaConfig(): {cdnBaseUrl?: string} {
  try {
    const filePath = path.join(process.cwd(), 'src', 'data', 'mediaConfig.json');
    if (!fs.existsSync(filePath)) return {};
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as {cdnBaseUrl?: string};
  } catch {
    return {};
  }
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

  const entries = (Array.isArray(bakedManifest) ? bakedManifest : []) as MergedGiftEntry[];
  const entry = entries.find((m) => m.id === giftId);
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

    res.statusCode = 200;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${giftId}.mp4"`);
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
