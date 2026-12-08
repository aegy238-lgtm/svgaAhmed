import fs from 'fs';
import type {IncomingMessage, ServerResponse} from 'http';
import path from 'path';
import {createDefaultCategories} from '../src/data/defaultCategories';
import {EMBEDDED_GIFTS} from '../src/data/embeddedGifts';
import type {Gift, ResourceFolderLink} from '../src/types/gift';

function readDataJson<T>(fileName: string, fallback: T): T {
  try {
    const filePath = path.join(process.cwd(), 'src', 'data', fileName);
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function resolveCdnUrl(pathOrUrl: string | null | undefined, cdnBaseUrl: string): string {
  if (!pathOrUrl) return '';
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  if (!cdnBaseUrl) return pathOrUrl;
  const cleanRel = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${cdnBaseUrl}${cleanRel}`;
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({error: 'Method not allowed'}));
    return;
  }

  const categories = createDefaultCategories();
  const mediaConfig = readDataJson<{cdnBaseUrl?: string}>('mediaConfig.json', {});
  const bakedFolders = readDataJson<ResourceFolderLink[]>('folders.json', []);

  const cdnBaseUrl =
    typeof mediaConfig?.cdnBaseUrl === 'string'
      ? mediaConfig.cdnBaseUrl.trim().replace(/\/+$/, '')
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
      updatedAt: mergedAt,
      merged: true,
      mergedAt,
      mergedFilePath: localVideoPath,
      videoAvailable: true,
    };
  }).reverse();

  const folders = Array.isArray(bakedFolders) ? bakedFolders : [];

  const payload = JSON.stringify({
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
  });

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(req.method === 'HEAD' ? undefined : payload);
}
