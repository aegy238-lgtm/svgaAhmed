import {createDefaultCategories} from './src/data/defaultCategories.ts';
import bakedManifest from './src/data/gifts.json';
import mediaConfig from './src/data/mediaConfig.json';
import type {Gift, MergedGiftEntry} from './src/types/gift.ts';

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

function resolveCdnUrl(pathOrUrl: string | null | undefined, cdnBaseUrl: string): string {
  if (!pathOrUrl) return '';
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  if (!cdnBaseUrl) return pathOrUrl;
  const cleanRel = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${cdnBaseUrl}${cleanRel}`;
}

function buildWorkerLibraryPayload() {
  const categories = createDefaultCategories();
  const entries = (Array.isArray(bakedManifest) ? bakedManifest : []) as MergedGiftEntry[];
  const cdnBaseUrl =
    typeof (mediaConfig as {cdnBaseUrl?: string})?.cdnBaseUrl === 'string'
      ? (mediaConfig as {cdnBaseUrl: string}).cdnBaseUrl.trim().replace(/\/+$/, '')
      : '';

  const gifts: Gift[] = entries
    .map((entry) => {
      const mergedAt = entry.mergedAt || '';
      const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file || '');
      const localVideoPath = entry.file || `/gifts/${entry.id}.mp4`;
      const localThumbPath = entry.thumbnail || `/thumbnails/${entry.id}.jpg`;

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
        width: entry.width,
        height: entry.height,
        featured: Boolean(entry.featured),
        sourceType: isExternal ? ('external' as const) : ('local' as const),
        externalVideoUrl: isExternal ? entry.file : null,
        videoFileName: `${entry.id}.mp4`,
        thumbnailFileName: localThumbPath ? `${entry.id}.jpg` : null,
        videoUrl: isExternal ? entry.file : resolveCdnUrl(localVideoPath, cdnBaseUrl),
        fallbackVideoUrl: isExternal ? undefined : localVideoPath,
        thumbnailUrl: resolveCdnUrl(localThumbPath, cdnBaseUrl) || localThumbPath,
        createdAt: mergedAt,
        updatedAt: mergedAt,
        merged: true,
        mergedAt,
        mergedFilePath: localVideoPath,
        videoAvailable: true,
      };
    })
    .reverse();

  return {
    isDevMode: false,
    nextSequence: gifts.length + 1,
    cdnBaseUrl,
    categories,
    gifts,
    manifest: [],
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

  if (pathname.startsWith('/assets/')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (pathname.startsWith('/gifts/')) {
    headers.set('Cache-Control', 'public, max-age=604800');
  } else if (pathname.startsWith('/thumbnails/')) {
    headers.set('Cache-Control', 'public, max-age=2592000');
  } else if (pathname === '/' || pathname.endsWith('.html')) {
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
      const isWriteOrAdminRoute =
        pathname.startsWith('/api/gifts') ||
        pathname.startsWith('/api/categories') ||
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
