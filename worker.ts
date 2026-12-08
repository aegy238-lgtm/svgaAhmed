import {createDefaultCategories} from './src/data/defaultCategories.ts';
import {EMBEDDED_GIFTS} from './src/data/embeddedGifts.ts';
import bakedFolders from './src/data/folders.json';
import bakedGiftsJson from './src/data/gifts.json';
import mediaConfig from './src/data/mediaConfig.json';
import type {Gift, MergedGiftEntry, ResourceFolderLink} from './src/types/gift.ts';

interface AssetsFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

interface WorkerEnv {
  ASSETS: AssetsFetcher;
}

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const bakedManifest: MergedGiftEntry[] = (() => {
  const byId = new Map<string, MergedGiftEntry>();
  if (Array.isArray(EMBEDDED_GIFTS)) {
    for (const item of EMBEDDED_GIFTS) {
      if (item && typeof item.id === 'string') byId.set(item.id, item);
    }
  }
  if (Array.isArray(bakedGiftsJson)) {
    for (const item of bakedGiftsJson as MergedGiftEntry[]) {
      if (item && typeof item.id === 'string' && !byId.has(item.id)) byId.set(item.id, item);
    }
  }
  return Array.from(byId.values());
})();

function resolveCdnUrl(pathOrUrl: string | null | undefined, cdnBaseUrl: string): string {
  if (!pathOrUrl) return '';
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  if (!cdnBaseUrl) return pathOrUrl;
  const cleanRel = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${cdnBaseUrl}${cleanRel}`;
}

function buildWorkerLibraryPayload() {
  const categories = createDefaultCategories();
  const entries = bakedManifest;
  const cdnBaseUrl =
    typeof (mediaConfig as {cdnBaseUrl?: string})?.cdnBaseUrl === 'string'
      ? (mediaConfig as {cdnBaseUrl: string}).cdnBaseUrl.trim().replace(/\/+$/, '')
      : '';

  const gifts: Gift[] = entries
    .map((entry) => {
      const mergedAt = entry.mergedAt || '';
      const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file || '');
      const localVideoPath = entry.file || `/gifts/${entry.id}.mp4`;

      return {
        id: entry.id,
        name: entry.name,
        categoryId: entry.categoryId || 'animated-gifts',
        format: 'mp4' as const,
        size: entry.size || 0,
        originalSize: entry.originalSize || entry.size || 0,
        optimized: Boolean(entry.optimized),
        savedPercent: entry.savedPercent || 0,
        duration: entry.duration || 0,
        coverTime: entry.coverTime,
        width: entry.width,
        height: entry.height,
        featured: Boolean(entry.featured),
        sourceType: isExternal ? ('external' as const) : ('local' as const),
        externalVideoUrl: isExternal ? entry.file : null,
        videoFileName: `${entry.id}.mp4`,
        thumbnailFileName: null,
        videoUrl: isExternal ? entry.file : resolveCdnUrl(localVideoPath, cdnBaseUrl),
        fallbackVideoUrl: isExternal ? undefined : localVideoPath,
        thumbnailUrl: null,
        createdAt: mergedAt,
        updatedAt: mergedAt,
        merged: true,
        mergedAt,
        mergedFilePath: localVideoPath,
        videoAvailable: true,
      };
    })
    .reverse();

  const folders = (Array.isArray(bakedFolders) ? bakedFolders : []) as ResourceFolderLink[];

  return {
    isDevMode: false,
    nextSequence: gifts.length + 1,
    cdnBaseUrl,
    categories,
    gifts,
    manifest: [],
    folders,
    stats: {
      totalGifts: gifts.length,
      mergedGifts: gifts.length,
      totalSizeBytes: gifts.reduce((acc, g) => acc + (g.size || 0), 0),
      totalOriginalSizeBytes: gifts.reduce((acc, g) => acc + (g.originalSize || g.size || 0), 0),
      optimizedGifts: gifts.filter((g) => g.optimized).length,
      categoriesCount: categories.length,
    },
  };
}

function withStaticHeaders(response: Response, pathname: string): Response {
  if (!response.ok && response.status !== 206) {
    return response;
  }

  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');

  if (pathname.startsWith('/assets/') || pathname.startsWith('/covers/')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (pathname.startsWith('/gifts/')) {
    headers.set('Cache-Control', 'public, max-age=604800');
  } else if (
    pathname === '/' ||
    pathname.endsWith('.html') ||
    pathname === '/sw.js' ||
    pathname === '/manifest.webmanifest' ||
    /^\/workbox-[^/]+\.js$/.test(pathname)
  ) {
    headers.set('Cache-Control', 'no-cache');
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const {pathname} = url;

    if (pathname === '/api/library' && (request.method === 'GET' || request.method === 'HEAD')) {
      return new Response(JSON.stringify(buildWorkerLibraryPayload()), {
        status: 200,
        headers: JSON_HEADERS,
      });
    }

    if (pathname === '/gifts-manifest.json' && (request.method === 'GET' || request.method === 'HEAD')) {
      return new Response(JSON.stringify(bakedManifest), {
        status: 200,
        headers: JSON_HEADERS,
      });
    }

    if (pathname.startsWith('/api/')) {
      const coverMatch = pathname.match(/^\/api\/cover\/(GIFT_\d{6,})$/);
      if (coverMatch && (request.method === 'GET' || request.method === 'HEAD')) {
        const giftId = coverMatch[1];
        const staticRes = await env.ASSETS.fetch(
          new Request(new URL(`/covers/${giftId}.webp`, request.url), {method: request.method}),
        );
        return withStaticHeaders(staticRes, `/covers/${giftId}.webp`);
      }

      const streamMatch = pathname.match(/^\/api\/stream\/(GIFT_\d{6,})$/);
      if (streamMatch && (request.method === 'GET' || request.method === 'HEAD')) {
        const giftId = streamMatch[1];
        const entries = (Array.isArray(bakedManifest) ? bakedManifest : []) as MergedGiftEntry[];
        const entry = entries.find((m) => m.id === giftId);
        if (!entry) {
          return new Response(JSON.stringify({error: 'ملف الفيديو غير موجود'}), {
            status: 404,
            headers: JSON_HEADERS,
          });
        }
        const cdnBaseUrl =
          typeof (mediaConfig as {cdnBaseUrl?: string})?.cdnBaseUrl === 'string'
            ? (mediaConfig as {cdnBaseUrl: string}).cdnBaseUrl.trim().replace(/\/+$/, '')
            : '';
        const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file || '');
        const localPath = entry.file || `/gifts/${giftId}.mp4`;
        const targetUrl = isExternal ? entry.file : resolveCdnUrl(localPath, cdnBaseUrl);
        const rangeHeader = request.headers.get('Range');
        const upstreamHeaders: Record<string, string> = {'User-Agent': 'Mozilla/5.0'};
        if (rangeHeader) upstreamHeaders.Range = rangeHeader;

        const upstream =
          isExternal || /^https?:\/\//i.test(targetUrl)
            ? await fetch(targetUrl, {
                method: request.method === 'HEAD' ? 'HEAD' : 'GET',
                headers: upstreamHeaders,
              })
            : await env.ASSETS.fetch(
                new Request(new URL(targetUrl, request.url), {
                  method: request.method,
                  headers: upstreamHeaders,
                }),
              );

        if (!upstream.ok && upstream.status !== 206) {
          return new Response(JSON.stringify({error: 'تعذر بث ملف الفيديو'}), {
            status: 502,
            headers: JSON_HEADERS,
          });
        }

        const headers = new Headers(upstream.headers);
        headers.set('Content-Type', 'video/mp4');
        headers.set('Accept-Ranges', 'bytes');
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
        headers.set('Access-Control-Allow-Origin', '*');
        headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
        headers.set('X-Content-Type-Options', 'nosniff');

        return new Response(request.method === 'HEAD' ? null : upstream.body, {
          status: upstream.status === 206 ? 206 : 200,
          headers,
        });
      }

      const downloadMatch = pathname.match(/^\/api\/gifts\/(GIFT_\d{6,})\/download$/);
      if (downloadMatch && (request.method === 'GET' || request.method === 'HEAD')) {
        const giftId = downloadMatch[1];
        const entries = (Array.isArray(bakedManifest) ? bakedManifest : []) as MergedGiftEntry[];
        const entry = entries.find((m) => m.id === giftId);
        if (!entry) {
          return new Response(JSON.stringify({error: 'ملف الفيديو غير موجود'}), {
            status: 404,
            headers: JSON_HEADERS,
          });
        }
        const cdnBaseUrl =
          typeof (mediaConfig as {cdnBaseUrl?: string})?.cdnBaseUrl === 'string'
            ? (mediaConfig as {cdnBaseUrl: string}).cdnBaseUrl.trim().replace(/\/+$/, '')
            : '';
        const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file || '');
        const localPath = entry.file || `/gifts/${giftId}.mp4`;
        const targetUrl = isExternal ? entry.file : resolveCdnUrl(localPath, cdnBaseUrl);
        const upstream =
          isExternal || /^https?:\/\//i.test(targetUrl)
            ? await fetch(targetUrl, {
                method: request.method === 'HEAD' ? 'HEAD' : 'GET',
                headers: {'User-Agent': 'Mozilla/5.0'},
              })
            : await env.ASSETS.fetch(new Request(new URL(targetUrl, request.url)));
        if (!upstream.ok) {
          return new Response(JSON.stringify({error: 'تعذر تحميل ملف الفيديو'}), {
            status: 502,
            headers: JSON_HEADERS,
          });
        }
        const headers = new Headers(upstream.headers);
        headers.set('Content-Type', 'video/mp4');
        headers.set('Content-Disposition', `attachment; filename="${giftId}.mp4"`);
        headers.set('Cache-Control', 'public, max-age=3600');
        headers.set('X-Content-Type-Options', 'nosniff');
        return new Response(request.method === 'HEAD' ? null : upstream.body, {
          status: 200,
          headers,
        });
      }

      const isWriteOrAdminRoute =
        pathname.startsWith('/api/gifts') ||
        pathname.startsWith('/api/categories') ||
        pathname.startsWith('/api/folders') ||
        pathname.startsWith('/api/backup') ||
        pathname.startsWith('/api/media-config') ||
        pathname.startsWith('/api/project') ||
        pathname === '/api/manifest';

      if (isWriteOrAdminRoute) {
        return new Response(
          JSON.stringify({
            error: 'لوحة التحكم متاحة فقط داخل مشروع التطوير وغير متاحة في النسخة المنشورة',
          }),
          {status: 403, headers: JSON_HEADERS},
        );
      }

      return new Response(JSON.stringify({error: 'نقطة النهاية غير موجودة'}), {
        status: 404,
        headers: JSON_HEADERS,
      });
    }

    const assetResponse = await env.ASSETS.fetch(request);
    return withStaticHeaders(assetResponse, pathname);
  },
};
