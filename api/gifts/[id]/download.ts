import {EMBEDDED_GIFTS as bakedManifest} from '../../../src/data/embeddedGifts.ts';
import mediaConfig from '../../../src/data/mediaConfig.json';
import type {MergedGiftEntry} from '../../../src/types/gift.ts';

function resolveExternalOrCdnUrl(entry: MergedGiftEntry, origin: string): string {
  const raw = entry.file || `/gifts/${entry.id}.mp4`;
  if (/^https?:\/\//i.test(raw)) return raw;
  const cdn =
    typeof (mediaConfig as {cdnBaseUrl?: string})?.cdnBaseUrl === 'string'
      ? (mediaConfig as {cdnBaseUrl: string}).cdnBaseUrl.trim().replace(/\/+$/, '')
      : '';
  const rel = raw.startsWith('/') ? raw : `/${raw}`;
  return cdn ? `${cdn}${rel}` : `${origin}${rel}`;
}

function parseGiftIdFromRequest(request: Request): string | null {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/gifts\/(GIFT_\d{6,})\/download\/?$/);
  return match ? match[1] : null;
}

export async function HEAD(request: Request): Promise<Response> {
  const giftId = parseGiftIdFromRequest(request);
  if (!giftId) {
    return new Response(JSON.stringify({error: 'معرّف الهدية غير صالح'}), {
      status: 400,
      headers: {'Content-Type': 'application/json; charset=utf-8'},
    });
  }

  const entries = (Array.isArray(bakedManifest) ? bakedManifest : []) as MergedGiftEntry[];
  const entry = entries.find((m) => m.id === giftId);
  if (!entry) {
    return new Response(JSON.stringify({error: 'ملف الفيديو غير موجود'}), {
      status: 404,
      headers: {'Content-Type': 'application/json; charset=utf-8'},
    });
  }

  const targetUrl = resolveExternalOrCdnUrl(entry, new URL(request.url).origin);
  const upstream = await fetch(targetUrl, {
    method: 'HEAD',
    headers: {'User-Agent': 'Mozilla/5.0'},
  });

  if (!upstream.ok) {
    return new Response(null, {status: 502});
  }

  const headers = new Headers();
  headers.set('Content-Type', 'video/mp4');
  headers.set('Content-Disposition', `attachment; filename="${giftId}.mp4"`);
  headers.set('Cache-Control', 'public, max-age=3600');
  headers.set('X-Content-Type-Options', 'nosniff');
  const len = upstream.headers.get('content-length');
  if (len) headers.set('Content-Length', len);

  return new Response(null, {status: 200, headers});
}

export async function GET(request: Request): Promise<Response> {
  const giftId = parseGiftIdFromRequest(request);
  if (!giftId) {
    return new Response(JSON.stringify({error: 'معرّف الهدية غير صالح'}), {
      status: 400,
      headers: {'Content-Type': 'application/json; charset=utf-8'},
    });
  }

  const entries = (Array.isArray(bakedManifest) ? bakedManifest : []) as MergedGiftEntry[];
  const entry = entries.find((m) => m.id === giftId);
  if (!entry) {
    return new Response(JSON.stringify({error: 'ملف الفيديو غير موجود'}), {
      status: 404,
      headers: {'Content-Type': 'application/json; charset=utf-8'},
    });
  }

  const targetUrl = resolveExternalOrCdnUrl(entry, new URL(request.url).origin);
  const upstream = await fetch(targetUrl, {
    method: 'GET',
    headers: {'User-Agent': 'Mozilla/5.0'},
  });

  if (!upstream.ok || !upstream.body) {
    return new Response(JSON.stringify({error: 'تعذر جلب ملف الفيديو من المصدر'}), {
      status: 502,
      headers: {'Content-Type': 'application/json; charset=utf-8'},
    });
  }

  const headers = new Headers();
  headers.set('Content-Type', 'video/mp4');
  headers.set('Content-Disposition', `attachment; filename="${giftId}.mp4"`);
  headers.set('Cache-Control', 'public, max-age=3600');
  headers.set('X-Content-Type-Options', 'nosniff');
  const len = upstream.headers.get('content-length');
  if (len) headers.set('Content-Length', len);

  return new Response(upstream.body, {status: 200, headers});
}
