import {createDefaultCategories} from '../src/data/defaultCategories.ts';
import {EMBEDDED_GIFTS} from '../src/data/embeddedGifts.ts';
import bakedFolders from '../src/data/folders.json';
import mediaConfig from '../src/data/mediaConfig.json';
import type {Gift, ResourceFolderLink} from '../src/types/gift.ts';

function resolveCdnUrl(pathOrUrl: string | null | undefined, cdnBaseUrl: string): string {
  if (!pathOrUrl) return '';
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  if (!cdnBaseUrl) return pathOrUrl;
  const cleanRel = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${cdnBaseUrl}${cleanRel}`;
}

export function GET(): Response {
  const categories = createDefaultCategories();
  const cdnBaseUrl =
    typeof (mediaConfig as {cdnBaseUrl?: string})?.cdnBaseUrl === 'string'
      ? (mediaConfig as {cdnBaseUrl: string}).cdnBaseUrl.trim().replace(/\/+$/, '')
      : '';

  const gifts: Gift[] = EMBEDDED_GIFTS.map((entry) => {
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
      updatedAt: stampFallback(mergedAt),
      merged: true,
      mergedAt,
      mergedFilePath: localVideoPath,
      videoAvailable: true,
    };
  }).reverse();

  const folders = (Array.isArray(bakedFolders) ? bakedFolders : []) as ResourceFolderLink[];

  return new Response(
    JSON.stringify({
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
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}

function stampFallback(mergedAt: string): string {
  return mergedAt || '';
}
