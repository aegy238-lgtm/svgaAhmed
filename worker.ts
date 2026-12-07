import {createDefaultCategories} from './src/data/defaultCategories.ts';
import bakedManifest from './src/data/gifts.json';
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

function buildWorkerLibraryPayload() {
  const categories = createDefaultCategories();
  const entries = (Array.isArray(bakedManifest) ? bakedManifest : []) as MergedGiftEntry[];

  const gifts: Gift[] = entries
    .map((entry) => {
      const mergedAt = entry.mergedAt || '';
      const thumbnailUrl = entry.thumbnail || `/thumbnails/${entry.id}.jpg`;
      return {
        id: entry.id,
        name: entry.name,
        categoryId: entry.categoryId || 'animated-gifts',
        format: 'mp4' as const,
        size: entry.size || 0,
        duration: entry.duration || 0,
        featured: Boolean(entry.featured),
        videoFileName: `${entry.id}.mp4`,
        thumbnailFileName: thumbnailUrl ? `${entry.id}.jpg` : null,
        videoUrl: entry.file || `/gifts/${entry.id}.mp4`,
        thumbnailUrl,
        createdAt: mergedAt,
        updatedAt: mergedAt,
        merged: true,
        mergedAt,
        mergedFilePath: entry.file || `/gifts/${entry.id}.mp4`,
        videoAvailable: true,
      };
    })
    .reverse();

  return {
    isDevMode: false,
    nextSequence: gifts.length + 1,
    categories,
    gifts,
    manifest: [],
    stats: {
      totalGifts: gifts.length,
      mergedGifts: gifts.length,
      totalSizeBytes: gifts.reduce((acc, g) => acc + (g.size || 0), 0),
      categoriesCount: categories.length,
    },
  };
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

    return env.ASSETS.fetch(request);
  },
};
