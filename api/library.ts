import fs from 'fs';
import type {IncomingMessage, ServerResponse} from 'http';
import path from 'path';
import {createDefaultCategories} from '../src/data/defaultCategories';
import {EMBEDDED_GIFTS} from '../src/data/embeddedGifts';
import type {Gift, MergedGiftEntry, ResourceFolderLink} from '../src/types/gift';

function readDataJson<T>(fileName: string, fallback: T): T {
  try {
    const filePath = path.join(process.cwd(), 'src', 'data', fileName);
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function readShardedJsonEntries(): MergedGiftEntry[] {
  try {
    const partsRoot = path.join(process.cwd(), 'src', 'data', 'gift-parts');
    if (!fs.existsSync(partsRoot)) return [];
    const partDirs = fs
      .readdirSync(partsRoot, {withFileTypes: true})
      .filter((d) => d.isDirectory() && /^part-\d+$/i.test(d.name))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));

    const out: MergedGiftEntry[] = [];
    for (const dirName of partDirs) {
      const jsonPath = path.join(partsRoot, dirName, 'gifts.json');
      if (!fs.existsSync(jsonPath)) continue;
      const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object' && typeof item.id === 'string') {
            out.push(item as MergedGiftEntry);
          }
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

function loadAllBakedEntries(): MergedGiftEntry[] {
  const byId = new Map<string, MergedGiftEntry>();

  const fromEmbedded = Array.isArray(EMBEDDED_GIFTS) ? EMBEDDED_GIFTS : [];
  for (const item of fromEmbedded) {
    if (item && typeof item.id === 'string' && !byId.has(item.id)) {
      if (item.categoryId === 'vip-badges') item.featured = false;
      byId.set(item.id, item);
    }
  }

  for (const item of readShardedJsonEntries()) {
    if (!byId.has(item.id)) {
      if (item.categoryId === 'vip-badges') item.featured = false;
      byId.set(item.id, item);
    }
  }

  const fromGiftsJson = readDataJson<MergedGiftEntry[]>('gifts.json', []);
  if (Array.isArray(fromGiftsJson)) {
    for (const item of fromGiftsJson) {
      if (item && typeof item.id === 'string' && !byId.has(item.id)) {
        if (item.categoryId === 'vip-badges') item.featured = false;
        byId.set(item.id, item);
      }
    }
  }

  return Array.from(byId.values());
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
  const bakedEntries = loadAllBakedEntries();

  const cdnBaseUrl =
    typeof mediaConfig?.cdnBaseUrl === 'string'
      ? mediaConfig.cdnBaseUrl.trim().replace(/\/+$/, '')
      : '';

  const gifts: Gift[] = bakedEntries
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
