import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import {Readable} from 'stream';
import {fileURLToPath} from 'url';
import {createServer as createViteServer} from 'vite';
import zlib from 'zlib';
import {
  compressThumbnailJpeg,
  extractThumbnailWithFfmpeg,
  optimizeMp4WithQualityGuard,
  probeMp4,
} from './server/videoOptimizer.ts';
import {DEFAULT_CATEGORIES_BASE as DEFAULT_CATEGORIES} from './src/data/defaultCategories.ts';
import type {
  Category,
  Gift,
  MediaConfig,
  MergedGiftEntry,
  ResourceFolderLink,
} from './src/types/gift.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT_DIR = __dirname;
const STORAGE_DIR = path.resolve(ROOT_DIR, 'storage');
const UPLOADS_DIR = path.resolve(STORAGE_DIR, 'uploads');
const THUMBNAILS_DIR = path.resolve(STORAGE_DIR, 'thumbnails');
const TMP_UPLOAD_DIR = path.resolve(STORAGE_DIR, 'tmp');
const DB_PATH = path.resolve(STORAGE_DIR, 'library.json');

const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');
const MERGED_GIFTS_DIR = path.resolve(PUBLIC_DIR, 'gifts');
const MERGED_THUMBS_DIR = path.resolve(PUBLIC_DIR, 'thumbnails');
const PACKED_THUMBS_DIR = path.resolve(PUBLIC_DIR, 'thumbs');
const PUBLIC_MANIFEST_PATH = path.resolve(PUBLIC_DIR, 'gifts-manifest.json');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const DIST_GIFTS_DIR = path.resolve(DIST_DIR, 'gifts');
const DIST_THUMBS_DIR = path.resolve(DIST_DIR, 'thumbnails');
const DIST_PACKED_THUMBS_DIR = path.resolve(DIST_DIR, 'thumbs');
const SRC_DATA_DIR = path.resolve(ROOT_DIR, 'src', 'data');
const SRC_EMBEDDED_TS_PATH = path.resolve(SRC_DATA_DIR, 'embeddedGifts.ts');
const SRC_GIFTS_JSON_PATH = path.resolve(SRC_DATA_DIR, 'gifts.json');
const SRC_MEDIA_CONFIG_PATH = path.resolve(SRC_DATA_DIR, 'mediaConfig.json');
const SRC_FOLDERS_PATH = path.resolve(SRC_DATA_DIR, 'folders.json');

const GIFT_ID_REGEX = /^GIFT_\d{6,}$/;
const SAFE_MEDIA_REGEX = /^[A-Za-z0-9_-]+\.(mp4|jpg|jpeg|png|webp)$/;
const SAFE_CATEGORY_ID_REGEX = /^[a-z0-9-]{2,64}$/;
const SAFE_FOLDER_ID_REGEX = /^FOLDER_[A-Za-z0-9_-]{3,40}$/;

interface StoredLibrary {
  nextSequence: number;
  categories: Category[];
  gifts: Gift[];
  folders?: ResourceFolderLink[];
}

/**
 * Determines whether the incoming request is running on the private Development project.
 * Returns FALSE on production builds and on shared/published AI Studio URLs (ais-pre-*).
 */
function isDevEnvironment(req: express.Request): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  if (process.env.FORCE_PUBLISHED_MODE === 'true') return false;

  const rawHost = String(
    req.headers['x-forwarded-host'] || req.headers.host || '',
  ).toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  const referer = String(req.headers.referer || '').toLowerCase();

  // Block shared/published preview URLs (ais-pre-*)
  if (
    rawHost.includes('ais-pre-') ||
    origin.includes('ais-pre-') ||
    referer.includes('ais-pre-')
  ) {
    return false;
  }

  return true;
}

function requireDevMode(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
) {
  if (!isDevEnvironment(req)) {
    res.status(403).json({
      error: 'لوحة التحكم متاحة فقط داخل مشروع التطوير وغير متاحة في النسخة المنشورة',
    });
    return;
  }
  next();
}

const packedThumbCache = new Map<string, Buffer>();
let packedThumbsLoaded = false;

function ensureThumbPacksLoaded() {
  if (packedThumbsLoaded) return;
  packedThumbsLoaded = true;
  const packDir = fs.existsSync(PACKED_THUMBS_DIR)
    ? PACKED_THUMBS_DIR
    : fs.existsSync(DIST_PACKED_THUMBS_DIR)
      ? DIST_PACKED_THUMBS_DIR
      : null;
  if (!packDir) return;
  try {
    for (const file of fs.readdirSync(packDir)) {
      if (!/^pack-\d+\.json$/.test(file)) continue;
      const raw = JSON.parse(fs.readFileSync(path.join(packDir, file), 'utf8')) as Record<
        string,
        string
      >;
      for (const [giftId, b64] of Object.entries(raw)) {
        if (typeof b64 === 'string' && b64.length > 0) {
          packedThumbCache.set(giftId, Buffer.from(b64, 'base64'));
        }
      }
    }
  } catch {
    // Ignore pack load errors
  }
}

function getPackedThumbBuffer(fileNameOrId: string): Buffer | null {
  ensureThumbPacksLoaded();
  const id = fileNameOrId.replace(/\.(jpg|jpeg|png|webp)$/i, '');
  return packedThumbCache.get(id) ?? null;
}

function ensureDirectories() {
  for (const dir of [STORAGE_DIR, PUBLIC_DIR, SRC_DATA_DIR]) {
    fs.mkdirSync(dir, {recursive: true});
  }
}

function resolveSafePath(baseDir: string, fileName: string): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, fileName);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Invalid file path');
  }
  return resolved;
}

function atomicWriteJson(filePath: string, data: unknown, pretty = true) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, {recursive: true});
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readManifest(): MergedGiftEntry[] {
  try {
    if (!fs.existsSync(PUBLIC_MANIFEST_PATH)) {
      atomicWriteJson(PUBLIC_MANIFEST_PATH, []);
      return [];
    }
    const raw = fs.readFileSync(PUBLIC_MANIFEST_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readMediaConfig(): MediaConfig {
  try {
    if (!fs.existsSync(SRC_MEDIA_CONFIG_PATH)) {
      return {cdnBaseUrl: ''};
    }
    const raw = JSON.parse(fs.readFileSync(SRC_MEDIA_CONFIG_PATH, 'utf8')) as Partial<MediaConfig>;
    const cdnBaseUrl = typeof raw.cdnBaseUrl === 'string' ? raw.cdnBaseUrl.trim().replace(/\/+$/, '') : '';
    return {cdnBaseUrl};
  } catch {
    return {cdnBaseUrl: ''};
  }
}

function writeMediaConfig(config: MediaConfig) {
  const normalized: MediaConfig = {
    cdnBaseUrl: (config.cdnBaseUrl || '').trim().replace(/\/+$/, ''),
  };
  atomicWriteJson(SRC_MEDIA_CONFIG_PATH, normalized);
  return normalized;
}

function readFolders(): ResourceFolderLink[] {
  try {
    if (fs.existsSync(SRC_FOLDERS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SRC_FOLDERS_PATH, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Fallback to library.json
  }
  try {
    if (fs.existsSync(DB_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) as Partial<StoredLibrary>;
      if (Array.isArray(parsed.folders)) return parsed.folders;
    }
  } catch {
    // Ignore
  }
  return [];
}

function writeFolders(folders: ResourceFolderLink[]) {
  atomicWriteJson(SRC_FOLDERS_PATH, folders);
  const lib = readLibrary();
  lib.folders = folders;
  saveLibrary(lib);
}

function isValidHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function resolveWithCdn(relativeOrUrl: string | null | undefined, cdnBaseUrl: string): string {
  if (!relativeOrUrl) return '';
  if (/^https?:\/\//i.test(relativeOrUrl)) return relativeOrUrl;
  if (!cdnBaseUrl) return relativeOrUrl;
  const cleanRel = relativeOrUrl.startsWith('/') ? relativeOrUrl : `/${relativeOrUrl}`;
  return `${cdnBaseUrl}${cleanRel}`;
}

function writeEmbeddedGiftsModule(entries: MergedGiftEntry[]) {
  const rows: string[] = [];

  for (const entry of entries) {
    if (!GIFT_ID_REGEX.test(entry.id)) continue;

    const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file);
    if (!isExternal) {
      const existingVideo = findValidGiftVideo(entry.id, `${entry.id}.mp4`);
      if (!existingVideo) {
        continue;
      }
      const publicVideoPath = resolveSafePath(MERGED_GIFTS_DIR, `${entry.id}.mp4`);
      if (!fs.existsSync(publicVideoPath) && existingVideo !== publicVideoPath) {
        fs.mkdirSync(MERGED_GIFTS_DIR, {recursive: true});
        fs.copyFileSync(existingVideo, publicVideoPath);
      }
    }

    const thumbPath = entry.thumbnail ?? null;
    if (thumbPath && !/^https?:\/\//i.test(thumbPath) && !getPackedThumbBuffer(entry.id)) {
      const publicThumbPath = resolveSafePath(MERGED_THUMBS_DIR, `${entry.id}.jpg`);
      if (!fs.existsSync(publicThumbPath)) {
        const existingThumb = findExistingFile(
          [MERGED_THUMBS_DIR, DIST_THUMBS_DIR, THUMBNAILS_DIR],
          `${entry.id}.jpg`,
        );
        if (existingThumb && existingThumb !== publicThumbPath) {
          fs.mkdirSync(MERGED_THUMBS_DIR, {recursive: true});
          fs.copyFileSync(existingThumb, publicThumbPath);
        }
      }
    }

    const directFile = isExternal ? entry.file : `/gifts/${entry.id}.mp4`;
    const flags =
      (entry.featured ? 1 : 0) |
      (!isExternal ? 2 : 0) |
      (thumbPath === null ? 4 : 0);

    rows.push(
      `  [${JSON.stringify(entry.id)},${JSON.stringify(entry.name)},${JSON.stringify(entry.categoryId || 'animated-gifts')},${JSON.stringify(directFile)},${Number(entry.size || 0)},${Number(entry.duration || 0)},${Number(entry.width || 0)},${Number(entry.height || 0)},${JSON.stringify(entry.mergedAt || '')},${flags}],`,
    );
  }

  const lines = [
    '// Auto-generated by AHMED GIFT LIBRARY (compact direct media manifest).',
    "import type {MergedGiftEntry} from '../types/gift';",
    '',
    'export interface EmbeddedGiftEntry extends MergedGiftEntry {',
    '  embeddedVideoUrl: string;',
    '  embeddedThumbnailUrl: string | null;',
    '}',
    '',
    'type CompactDirectTuple = [string, string, string, string, number, number, number, number, string, number];',
    '',
    'const RAW: CompactDirectTuple[] = [',
    ...rows,
    '];',
    '',
    'export const EMBEDDED_GIFTS: EmbeddedGiftEntry[] = RAW.map(',
    '  ([id, name, categoryId, file, size, duration, width, height, mergedAt, flags]) => {',
    '    const thumbnail = (flags & 4) !== 0 ? null : `/thumbnails/${id}.jpg`;',
    '    return {',
    '      id,',
    '      name,',
    "      format: 'mp4',",
    '      file,',
    '      thumbnail,',
    '      embeddedVideoUrl: file,',
    '      embeddedThumbnailUrl: thumbnail,',
    '      categoryId,',
    '      size,',
    '      originalSize: size,',
    '      optimized: false,',
    '      savedPercent: 0,',
    '      duration,',
    '      width: width || undefined,',
    '      height: height || undefined,',
    '      featured: (flags & 1) !== 0,',
    "      sourceType: (flags & 2) !== 0 ? 'local' : 'external',",
    '      mergedAt,',
    '    };',
    '  },',
    ');',
    '',
  ];

  const tmpPath = `${SRC_EMBEDDED_TS_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, lines.join('\n'), 'utf8');
  fs.renameSync(tmpPath, SRC_EMBEDDED_TS_PATH);
}

function writeManifest(entries: MergedGiftEntry[]) {
  atomicWriteJson(PUBLIC_MANIFEST_PATH, entries, false);
  atomicWriteJson(SRC_GIFTS_JSON_PATH, entries, false);
  writeEmbeddedGiftsModule(entries);
}

function isEmbeddedModuleInSync(entries: MergedGiftEntry[]): boolean {
  try {
    if (!fs.existsSync(SRC_EMBEDDED_TS_PATH)) return false;
    const content = fs.readFileSync(SRC_EMBEDDED_TS_PATH, 'utf8');
    if (!content.includes('type CompactDirectTuple =')) return false;
    if (content.includes('/api/stream/')) return false;
    for (const entry of entries) {
      if (!content.includes(`[${JSON.stringify(entry.id)},`)) {
        return false;
      }
    }
    const idCount = Array.from(content.matchAll(/\["(GIFT_\d{6,})",/g)).length;
    if (idCount !== entries.length) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function readLibrary(): StoredLibrary {
  ensureDirectories();
  const defaultEnMap = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c.nameEn]));

  if (!fs.existsSync(DB_PATH)) {
    const now = new Date().toISOString();
    const initial: StoredLibrary = {
      nextSequence: 1,
      categories: DEFAULT_CATEGORIES.map((c) => ({...c, createdAt: now})),
      gifts: [],
    };
    atomicWriteJson(DB_PATH, initial);
    return initial;
  }

  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredLibrary>;
    const now = new Date().toISOString();
    const categories =
      Array.isArray(parsed.categories) && parsed.categories.length > 0
        ? parsed.categories.map((c) => ({
            ...c,
            nameEn: c.nameEn || defaultEnMap.get(c.id) || c.name,
          }))
        : DEFAULT_CATEGORIES.map((c) => ({...c, createdAt: now}));
    const gifts = Array.isArray(parsed.gifts) ? parsed.gifts : [];
    const nextSequence =
      typeof parsed.nextSequence === 'number' &&
      Number.isFinite(parsed.nextSequence) &&
      parsed.nextSequence >= 1
        ? Math.floor(parsed.nextSequence)
        : 1;
    const folders = Array.isArray(parsed.folders) ? parsed.folders : undefined;
    return {nextSequence, categories, gifts, folders};
  } catch {
    const now = new Date().toISOString();
    return {
      nextSequence: 1,
      categories: DEFAULT_CATEGORIES.map((c) => ({...c, createdAt: now})),
      gifts: [],
    };
  }
}

function saveLibrary(lib: StoredLibrary) {
  atomicWriteJson(DB_PATH, lib, false);
}

function formatGiftId(seq: number): string {
  return `GIFT_${String(seq).padStart(6, '0')}`;
}

function allocateNextGiftId(lib: StoredLibrary, manifest: MergedGiftEntry[]): string {
  const usedIds = new Set<string>([
    ...lib.gifts.map((g) => g.id),
    ...manifest.map((m) => m.id),
  ]);
  let seq = Math.max(1, lib.nextSequence);
  while (usedIds.has(formatGiftId(seq))) {
    seq += 1;
  }
  lib.nextSequence = seq + 1;
  return formatGiftId(seq);
}

function isValidMp4File(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 1024) return false;
    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, header, 0, 64, 0);
    fs.closeSync(fd);
    if (bytesRead < 12) return false;
    const hasFtyp =
      header.subarray(4, 8).toString('ascii') === 'ftyp' ||
      header.subarray(0, Math.min(bytesRead, 32)).includes(Buffer.from('ftyp', 'ascii'));
    if (!hasFtyp) return false;
    // Verify moov atom exists for small/medium files (<25MB) so truncated MP4s are caught
    if (stat.size <= 25 * 1024 * 1024) {
      const full = fs.readFileSync(filePath);
      if (!full.includes(Buffer.from('moov', 'ascii'))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isValidImageFile(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return false;
    if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return true;
    if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47)
      return true;
    if (
      bytesRead >= 12 &&
      header.subarray(0, 4).toString('ascii') === 'RIFF' &&
      header.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function sanitizeDisplayName(input: unknown, fallback: string): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.replace(/[\r\n\t]+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, 120);
}

function createCategorySlug(name: string, existingIds: Set<string>): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const base = ascii.length >= 2 ? ascii : `cat-${Date.now().toString(36)}`;
  let candidate = base;
  let counter = 2;
  while (existingIds.has(candidate)) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  return candidate;
}

function safeUnlink(filePath: string | null | undefined) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

function clearDirectoryFiles(dir: string) {
  if (!fs.existsSync(dir)) return;
  try {
    for (const entry of fs.readdirSync(dir)) {
      const target = resolveSafePath(dir, entry);
      try {
        if (fs.statSync(target).isFile()) {
          fs.unlinkSync(target);
        }
      } catch {
        // Ignore individual cleanup error
      }
    }
  } catch {
    // Ignore directory read error
  }
}

function findExistingFile(dirs: string[], fileName: string): string | null {
  for (const dir of dirs) {
    try {
      const candidate = resolveSafePath(dir, fileName);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Ignore invalid path
    }
  }
  return null;
}

function findValidGiftVideo(giftId: string, videoFileName?: string): string | null {
  const candidates = Array.from(
    new Set([`${giftId}.mp4`, ...(videoFileName ? [videoFileName] : [])]),
  );
  const dirs = [MERGED_GIFTS_DIR, DIST_GIFTS_DIR, UPLOADS_DIR];
  for (const name of candidates) {
    for (const dir of dirs) {
      try {
        const candidate = resolveSafePath(dir, name);
        if (fs.existsSync(candidate) && isValidMp4File(candidate)) {
          return candidate;
        }
      } catch {
        // Ignore invalid path
      }
    }
  }
  return null;
}

function cleanupGiftAssets(
  giftId: string,
  videoFileName?: string,
  thumbnailFileName?: string | null,
) {
  try {
    if (videoFileName) {
      safeUnlink(resolveSafePath(UPLOADS_DIR, videoFileName));
    }
    if (thumbnailFileName) {
      safeUnlink(resolveSafePath(THUMBNAILS_DIR, thumbnailFileName));
    }
    safeUnlink(resolveSafePath(UPLOADS_DIR, `${giftId}.mp4`));
    safeUnlink(resolveSafePath(THUMBNAILS_DIR, `${giftId}.jpg`));
    safeUnlink(resolveSafePath(MERGED_GIFTS_DIR, `${giftId}.mp4`));
    safeUnlink(resolveSafePath(MERGED_THUMBS_DIR, `${giftId}.jpg`));
    safeUnlink(resolveSafePath(DIST_GIFTS_DIR, `${giftId}.mp4`));
    safeUnlink(resolveSafePath(DIST_THUMBS_DIR, `${giftId}.jpg`));
  } catch {
    // Ignore cleanup errors
  }
}

function streamVideoFile(_req: express.Request, res: express.Response, filePath: string) {
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  res.sendFile(filePath, (err) => {
    if (err && !res.headersSent) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        res.status(404).json({error: 'ملف الفيديو غير موجود'});
      } else {
        res.status(500).end();
      }
    }
  });
}

function buildLibraryResponse(isDevMode: boolean) {
  const lib = readLibrary();
  const rawManifest = readManifest();
  const {cdnBaseUrl} = readMediaConfig();

  // Auto-prune any manifest entries whose local MP4 is missing/invalid (keep external URL entries intact)
  const validManifest: MergedGiftEntry[] = [];
  let manifestDirty = false;
  for (const entry of rawManifest) {
    const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file);
    if (!isExternal) {
      const validVideo = findValidGiftVideo(entry.id);
      if (!validVideo) {
        manifestDirty = true;
        if (isDevMode) {
          cleanupGiftAssets(entry.id, `${entry.id}.mp4`, `${entry.id}.jpg`);
        }
        continue;
      }
    }
    validManifest.push(entry);
  }

  const manifestById = new Map(validManifest.map((entry) => [entry.id, entry]));

  // Auto-prune any library gifts whose local MP4 is missing or invalid/unplayable
  let dirty = false;
  let gifts: Gift[] = [];
  for (const gift of lib.gifts) {
    const isExternal =
      gift.sourceType === 'external' ||
      Boolean(gift.externalVideoUrl && /^https?:\/\//i.test(gift.externalVideoUrl));

    if (!isExternal) {
      const validVideo = findValidGiftVideo(gift.id, gift.videoFileName);
      if (!validVideo) {
        dirty = true;
        if (isDevMode) {
          cleanupGiftAssets(gift.id, gift.videoFileName, gift.thumbnailFileName);
        }
        continue;
      }
    }

    const manifestEntry = manifestById.get(gift.id);
    const hasMergedFile = isExternal
      ? true
      : Boolean(findExistingFile([MERGED_GIFTS_DIR, DIST_GIFTS_DIR], `${gift.id}.mp4`));
    const actuallyMerged = Boolean(manifestEntry && hasMergedFile);
    const mergedFilePath = actuallyMerged
      ? isExternal
        ? gift.externalVideoUrl || manifestEntry?.file || gift.videoUrl
        : `/gifts/${gift.id}.mp4`
      : null;

    if (gift.merged !== actuallyMerged || gift.mergedFilePath !== mergedFilePath) {
      dirty = true;
      gifts.push({
        ...gift,
        merged: actuallyMerged,
        mergedFilePath,
        mergedAt: actuallyMerged
          ? gift.mergedAt ?? manifestEntry?.mergedAt ?? new Date().toISOString()
          : null,
      });
    } else {
      gifts.push(gift);
    }
  }

  if (dirty && isDevMode) {
    lib.gifts = gifts;
    saveLibrary(lib);
  }

  if (isDevMode && (manifestDirty || !isEmbeddedModuleInSync(validManifest))) {
    writeManifest(validManifest);
  }

  // Return direct MP4 video URLs so videos stream directly in all deployments (Node server & static builds)
  if (gifts.length === 0 && validManifest.length > 0) {
    gifts = [...validManifest].reverse().map((entry) => {
      const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file);
      const hasThumb =
        Boolean(getPackedThumbBuffer(entry.id)) ||
        Boolean(
          findExistingFile([MERGED_THUMBS_DIR, DIST_THUMBS_DIR, THUMBNAILS_DIR], `${entry.id}.jpg`),
        );
      const localPath = `/gifts/${entry.id}.mp4`;
      const videoUrl = isExternal ? entry.file : resolveWithCdn(localPath, cdnBaseUrl) || localPath;
      const fallbackVideoUrl = !isExternal && videoUrl !== localPath ? localPath : undefined;
      const localThumbPath = hasThumb ? `/thumbnails/${entry.id}.jpg` : entry.thumbnail || null;
      return {
        id: entry.id,
        name: entry.name,
        categoryId: entry.categoryId || 'animated-gifts',
        format: 'mp4',
        size: entry.size || 0,
        originalSize: entry.originalSize || entry.size || 0,
        optimized: Boolean(entry.optimized),
        savedPercent: entry.savedPercent || 0,
        duration: entry.duration || 0,
        width: entry.width,
        height: entry.height,
        featured: Boolean(entry.featured),
        sourceType: isExternal ? 'external' : 'local',
        externalVideoUrl: isExternal ? entry.file : null,
        videoFileName: `${entry.id}.mp4`,
        thumbnailFileName: entry.thumbnail ? `${entry.id}.jpg` : null,
        videoUrl,
        fallbackVideoUrl,
        thumbnailUrl: resolveWithCdn(localThumbPath, cdnBaseUrl) || localThumbPath,
        createdAt: entry.mergedAt || new Date().toISOString(),
        updatedAt: entry.mergedAt || new Date().toISOString(),
        merged: true,
        mergedAt: entry.mergedAt || new Date().toISOString(),
        mergedFilePath: isExternal ? entry.file : localPath,
        videoAvailable: true,
      };
    });
  } else {
    gifts = gifts.map((g) => {
      const isExternal =
        g.sourceType === 'external' ||
        Boolean(g.externalVideoUrl && /^https?:\/\//i.test(g.externalVideoUrl));

      if (isExternal) {
        const manifestEntry = manifestById.get(g.id);
        const directUrl =
          (g.externalVideoUrl && /^https?:\/\//i.test(g.externalVideoUrl) ? g.externalVideoUrl : null) ||
          (manifestEntry?.file && /^https?:\/\//i.test(manifestEntry.file) ? manifestEntry.file : null) ||
          g.videoUrl;
        const hasPublicThumb =
          Boolean(getPackedThumbBuffer(g.id)) ||
          Boolean(findExistingFile([MERGED_THUMBS_DIR, DIST_THUMBS_DIR], `${g.id}.jpg`));
        const hasPrivateThumb = Boolean(
          g.thumbnailFileName && findExistingFile([THUMBNAILS_DIR], g.thumbnailFileName),
        );
        const safeFallbackThumb =
          g.thumbnailUrl && !/\.(mp4|webm|mov|m3u8)(\?|$)/i.test(g.thumbnailUrl)
            ? g.thumbnailUrl
            : null;
        const thumbUrl = hasPublicThumb
          ? `/thumbnails/${g.id}.jpg`
          : hasPrivateThumb
            ? `/api/media/thumbnails/${g.thumbnailFileName}`
            : safeFallbackThumb;

        return {
          ...g,
          sourceType: 'external',
          externalVideoUrl: directUrl,
          videoUrl: directUrl,
          fallbackVideoUrl: undefined,
          mergedFilePath: g.merged ? directUrl : null,
          thumbnailUrl: resolveWithCdn(thumbUrl, cdnBaseUrl) || thumbUrl,
          videoAvailable: true,
        };
      }

      const hasMergedFile = Boolean(findExistingFile([MERGED_GIFTS_DIR, DIST_GIFTS_DIR], `${g.id}.mp4`));
      const hasUploadFile = Boolean(findExistingFile([UPLOADS_DIR], g.videoFileName));
      const hasPublicThumb =
        Boolean(getPackedThumbBuffer(g.id)) ||
        Boolean(findExistingFile([MERGED_THUMBS_DIR, DIST_THUMBS_DIR], `${g.id}.jpg`));
      const hasPrivateThumb = Boolean(
        g.thumbnailFileName && findExistingFile([THUMBNAILS_DIR], g.thumbnailFileName),
      );
      const localThumbUrl = hasPublicThumb
        ? `/thumbnails/${g.id}.jpg`
        : hasPrivateThumb
          ? `/api/media/thumbnails/${g.thumbnailFileName}`
          : g.thumbnailUrl;

      const available = hasMergedFile || hasUploadFile;
      const localVideoPath = hasMergedFile
        ? `/gifts/${g.id}.mp4`
        : `/api/media/videos/${g.videoFileName}`;
      const primaryUrl = resolveWithCdn(localVideoPath, cdnBaseUrl) || localVideoPath;
      const fallbackUrl =
        primaryUrl !== localVideoPath
          ? localVideoPath
          : hasMergedFile && hasUploadFile
            ? `/api/media/videos/${g.videoFileName}`
            : undefined;

      return {
        ...g,
        sourceType: 'local',
        externalVideoUrl: null,
        videoUrl: primaryUrl,
        fallbackVideoUrl: fallbackUrl,
        mergedFilePath: g.merged ? `/gifts/${g.id}.mp4` : null,
        thumbnailUrl: resolveWithCdn(localThumbUrl, cdnBaseUrl) || localThumbUrl,
        videoAvailable: available,
      };
    });
  }

  const totalSizeBytes = gifts.reduce((acc, g) => acc + (g.size || 0), 0);
  const totalOriginalSizeBytes = gifts.reduce(
    (acc, g) => acc + (g.originalSize || g.size || 0),
    0,
  );
  const optimizedGifts = gifts.filter((g) => g.optimized).length;
  const mergedGifts = gifts.filter((g) => g.merged).length;

  return {
    isDevMode,
    nextSequence: lib.nextSequence,
    cdnBaseUrl,
    categories: lib.categories,
    gifts,
    manifest: isDevMode ? validManifest : [],
    folders: readFolders(),
    stats: {
      totalGifts: gifts.length,
      mergedGifts,
      totalSizeBytes,
      totalOriginalSizeBytes,
      optimizedGifts,
      categoriesCount: lib.categories.length,
    },
  };
}

function mergeGiftRecord(
  gift: Gift,
  manifest: MergedGiftEntry[],
): {
  status: 'merged' | 'duplicate' | 'missing_source';
  entry?: MergedGiftEntry;
} {
  const isExternal =
    gift.sourceType === 'external' ||
    Boolean(gift.externalVideoUrl && /^https?:\/\//i.test(gift.externalVideoUrl));
  const existingIdx = manifest.findIndex((item) => item.id === gift.id);

  if (isExternal) {
    const extUrl = gift.externalVideoUrl || gift.videoUrl;
    if (existingIdx !== -1 && manifest[existingIdx].file === extUrl) {
      return {status: 'duplicate'};
    }
    let mergedThumbnailUrl: string | null = gift.thumbnailUrl || null;
    const dstThumbPath = resolveSafePath(MERGED_THUMBS_DIR, `${gift.id}.jpg`);
    if (getPackedThumbBuffer(gift.id) || fs.existsSync(dstThumbPath)) {
      mergedThumbnailUrl = `/thumbnails/${gift.id}.jpg`;
    } else if (gift.thumbnailFileName) {
      const srcThumbPath = findExistingFile([THUMBNAILS_DIR, DIST_THUMBS_DIR], gift.thumbnailFileName);
      if (srcThumbPath) {
        fs.mkdirSync(MERGED_THUMBS_DIR, {recursive: true});
        fs.copyFileSync(srcThumbPath, dstThumbPath);
        mergedThumbnailUrl = `/thumbnails/${gift.id}.jpg`;
      }
    }
    const now = new Date().toISOString();
    const entry: MergedGiftEntry = {
      id: gift.id,
      name: gift.name,
      format: 'mp4',
      file: extUrl,
      thumbnail: mergedThumbnailUrl,
      categoryId: gift.categoryId,
      size: gift.size,
      originalSize: gift.originalSize,
      optimized: gift.optimized,
      savedPercent: gift.savedPercent,
      duration: gift.duration,
      width: gift.width,
      height: gift.height,
      featured: Boolean(gift.featured),
      sourceType: 'external',
      mergedAt: now,
    };
    if (existingIdx !== -1) manifest[existingIdx] = entry;
    else manifest.push(entry);
    gift.merged = true;
    gift.mergedAt = now;
    gift.mergedFilePath = extUrl;
    return {status: 'merged', entry};
  }

  const targetFileName = `${gift.id}.mp4`;
  const targetPath = resolveSafePath(MERGED_GIFTS_DIR, targetFileName);

  const sourcePath = findValidGiftVideo(gift.id, gift.videoFileName);
  if (!sourcePath) {
    return {status: 'missing_source'};
  }

  if (existingIdx !== -1 && fs.existsSync(targetPath)) {
    return {status: 'duplicate'};
  }

  if (sourcePath !== targetPath) {
    fs.mkdirSync(MERGED_GIFTS_DIR, {recursive: true});
    fs.copyFileSync(sourcePath, targetPath);
  }
  // Eliminate duplicate copy in storage/uploads once merged into public/gifts
  try {
    const uploadDup = resolveSafePath(UPLOADS_DIR, `${gift.id}.mp4`);
    if (uploadDup !== targetPath && fs.existsSync(uploadDup)) {
      safeUnlink(uploadDup);
    }
    if (gift.videoFileName) {
      const uploadNamed = resolveSafePath(UPLOADS_DIR, gift.videoFileName);
      if (uploadNamed !== targetPath && fs.existsSync(uploadNamed)) {
        safeUnlink(uploadNamed);
      }
    }
  } catch {
    // Ignore cleanup errors
  }

  let mergedThumbnailUrl: string | null = null;
  const dstThumbPath = resolveSafePath(MERGED_THUMBS_DIR, `${gift.id}.jpg`);
  if (getPackedThumbBuffer(gift.id) || fs.existsSync(dstThumbPath)) {
    mergedThumbnailUrl = `/thumbnails/${gift.id}.jpg`;
  } else if (gift.thumbnailFileName) {
    const srcThumbPath = findExistingFile(
      [THUMBNAILS_DIR, DIST_THUMBS_DIR],
      gift.thumbnailFileName,
    );
    if (srcThumbPath) {
      fs.mkdirSync(MERGED_THUMBS_DIR, {recursive: true});
      fs.copyFileSync(srcThumbPath, dstThumbPath);
      mergedThumbnailUrl = `/thumbnails/${gift.id}.jpg`;
    }
  }
  // Eliminate duplicate thumbnail copy in storage/thumbnails once merged
  try {
    const thumbDup = resolveSafePath(THUMBNAILS_DIR, `${gift.id}.jpg`);
    if (thumbDup !== dstThumbPath && fs.existsSync(dstThumbPath) && fs.existsSync(thumbDup)) {
      safeUnlink(thumbDup);
    }
  } catch {
    // Ignore cleanup errors
  }

  const now = new Date().toISOString();
  const entry: MergedGiftEntry = {
    id: gift.id,
    name: gift.name,
    format: 'mp4',
    file: `/gifts/${targetFileName}`,
    thumbnail: mergedThumbnailUrl,
    categoryId: gift.categoryId,
    size: gift.size,
    originalSize: gift.originalSize || gift.size,
    optimized: Boolean(gift.optimized),
    savedPercent: gift.savedPercent || 0,
    duration: gift.duration,
    width: gift.width,
    height: gift.height,
    featured: Boolean(gift.featured),
    sourceType: 'local',
    mergedAt: now,
  };

  if (existingIdx !== -1) {
    manifest[existingIdx] = entry;
  } else {
    manifest.push(entry);
  }
  gift.merged = true;
  gift.mergedAt = now;
  gift.mergedFilePath = entry.file;

  return {status: 'merged', entry};
}

async function startServer() {
  ensureDirectories();
  if (process.env.NODE_ENV !== 'production') {
    // Reconcile library, prune broken/missing MP4s, and keep embeddedGifts.ts synced at startup
    buildLibraryResponse(true);
  }

  const app = express();
  app.use(express.json({limit: '10mb'}));

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        fs.mkdirSync(TMP_UPLOAD_DIR, {recursive: true});
        cb(null, TMP_UPLOAD_DIR);
      },
    }),
    limits: {
      fileSize: 150 * 1024 * 1024,
      files: 2,
    },
  });

  // Legacy /api/stream/:id fallback redirect to direct media URL
  app.get('/api/stream/:id', (req, res) => {
    const {id} = req.params;
    if (!GIFT_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف الهدية غير صالح'});
      return;
    }

    const localFile = findValidGiftVideo(id);
    if (localFile) {
      streamVideoFile(req, res, localFile);
      return;
    }

    const lib = readLibrary();
    const manifest = readManifest();
    const gift = lib.gifts.find((g) => g.id === id);
    const mEntry = manifest.find((m) => m.id === id);

    const candidateUrl =
      (gift?.externalVideoUrl && /^https?:\/\//i.test(gift.externalVideoUrl)
        ? gift.externalVideoUrl
        : null) ||
      (gift?.videoUrl && /^https?:\/\//i.test(gift.videoUrl) ? gift.videoUrl : null) ||
      (mEntry?.file && /^https?:\/\//i.test(mEntry.file) ? mEntry.file : null);

    if (!candidateUrl) {
      res.status(404).json({error: 'ملف الفيديو غير موجود'});
      return;
    }

    res.redirect(302, candidateUrl);
  });

  // Public same-origin MP4 attachment download (works on mobile & desktop without cross-origin CORS/tab blocks)
  app.get('/api/gifts/:id/download', async (req, res) => {
    const {id} = req.params;
    if (!GIFT_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف الهدية غير صالح'});
      return;
    }

    const localFile = findValidGiftVideo(id);
    if (localFile) {
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="${id}.mp4"`);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(localFile, (err) => {
        if (err && !res.headersSent) {
          res.status(404).json({error: 'ملف الفيديو غير موجود'});
        }
      });
      return;
    }

    const lib = readLibrary();
    const manifest = readManifest();
    const gift = lib.gifts.find((g) => g.id === id);
    const mEntry = manifest.find((m) => m.id === id);

    const candidateUrl =
      (gift?.externalVideoUrl && /^https?:\/\//i.test(gift.externalVideoUrl)
        ? gift.externalVideoUrl
        : null) ||
      (gift?.videoUrl && /^https?:\/\//i.test(gift.videoUrl) ? gift.videoUrl : null) ||
      (mEntry?.file && /^https?:\/\//i.test(mEntry.file) ? mEntry.file : null);

    if (!candidateUrl) {
      res.status(404).json({error: 'ملف الفيديو غير موجود'});
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      const upstream = await fetch(candidateUrl, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: {'User-Agent': 'Mozilla/5.0'},
        signal: controller.signal,
      });

      if (!upstream.ok) {
        clearTimeout(timer);
        if (!res.headersSent) {
          res.status(502).json({error: 'تعذر جلب ملف الفيديو من المصدر'});
        }
        return;
      }

      const contentLength = upstream.headers.get('content-length');
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="${id}.mp4"`);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }

      if (req.method === 'HEAD') {
        clearTimeout(timer);
        res.status(200).end();
        return;
      }

      if (!upstream.body) {
        clearTimeout(timer);
        if (!res.headersSent) {
          res.status(502).json({error: 'تعذر جلب ملف الفيديو من المصدر'});
        }
        return;
      }

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('stream/web').ReadableStream,
      );
      nodeStream.on('error', () => {
        clearTimeout(timer);
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.end();
        }
      });
      nodeStream.on('end', () => {
        clearTimeout(timer);
      });
      nodeStream.pipe(res);
    } catch {
      clearTimeout(timer);
      if (!res.headersSent) {
        res.status(502).json({error: 'تعذر تحميل ملف الفيديو حالياً'});
      }
    }
  });

  // Serve merged gifts with Range support
  app.get('/gifts/:filename', (req, res) => {
    const {filename} = req.params;
    if (!SAFE_MEDIA_REGEX.test(filename) || !filename.endsWith('.mp4')) {
      res.status(400).json({error: 'اسم ملف الفيديو غير صالح'});
      return;
    }

    const filePath = findExistingFile(
      [MERGED_GIFTS_DIR, DIST_GIFTS_DIR, UPLOADS_DIR],
      filename,
    );
    if (!filePath) {
      res.status(404).json({error: 'ملف الفيديو غير موجود'});
      return;
    }

    streamVideoFile(req, res, filePath);
  });

  app.use('/gifts', (_req, res) => {
    res.status(404).json({error: 'ملف الفيديو غير موجود'});
  });

  // Serve thumbnails from disk (new uploads) or from packed JPEG cache (public/thumbs/pack-*.json)
  app.get('/thumbnails/:filename', (req, res) => {
    const {filename} = req.params;
    if (!SAFE_MEDIA_REGEX.test(filename) || filename.endsWith('.mp4')) {
      res.status(400).json({error: 'اسم الصورة المصغرة غير صالح'});
      return;
    }

    const filePath = findExistingFile(
      [MERGED_THUMBS_DIR, DIST_THUMBS_DIR, THUMBNAILS_DIR],
      filename,
    );
    if (filePath) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.sendFile(filePath);
      return;
    }

    const packedBuf = getPackedThumbBuffer(filename);
    if (packedBuf) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(packedBuf);
      return;
    }

    res.status(404).json({error: 'الصورة المصغرة غير موجودة'});
  });

  app.use('/thumbnails', (_req, res) => {
    res.status(404).json({error: 'الصورة المصغرة غير موجودة'});
  });

  app.get('/gifts-manifest.json', requireDevMode, (_req, res) => {
    const manifest = readManifest();
    res.setHeader('Cache-Control', 'no-store');
    res.json(manifest);
  });

  // Stream uploaded original video with full HTTP Range support
  app.get('/api/media/videos/:filename', (req, res) => {
    const {filename} = req.params;
    if (!SAFE_MEDIA_REGEX.test(filename) || !filename.endsWith('.mp4')) {
      res.status(400).json({error: 'اسم ملف الفيديو غير صالح'});
      return;
    }

    const filePath = findExistingFile(
      [UPLOADS_DIR, MERGED_GIFTS_DIR, DIST_GIFTS_DIR],
      filename,
    );
    if (!filePath) {
      res.status(404).json({error: 'ملف الفيديو غير موجود'});
      return;
    }

    streamVideoFile(req, res, filePath);
  });

  // Serve extracted JPEG/PNG/WebP thumbnails
  app.get('/api/media/thumbnails/:filename', (req, res) => {
    const {filename} = req.params;
    if (!SAFE_MEDIA_REGEX.test(filename) || filename.endsWith('.mp4')) {
      res.status(400).json({error: 'اسم الصورة المصغرة غير صالح'});
      return;
    }

    const filePath = findExistingFile(
      [THUMBNAILS_DIR, MERGED_THUMBS_DIR, DIST_THUMBS_DIR],
      filename,
    );
    if (filePath) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.sendFile(filePath);
      return;
    }

    const packedBuf = getPackedThumbBuffer(filename);
    if (packedBuf) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(packedBuf);
      return;
    }

    res.status(404).json({error: 'الصورة المصغرة غير موجودة'});
  });

  // GET full library (gzip-compressed when supported, sets isDevMode accurately)
  app.get('/api/library', (req, res) => {
    const isDev = isDevEnvironment(req);
    const payload = buildLibraryResponse(isDev);
    const json = JSON.stringify(payload);
    if (String(req.headers['accept-encoding'] || '').includes('gzip') && json.length > 1024) {
      zlib.gzip(json, (err, compressed) => {
        if (err) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.send(json);
          return;
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.send(compressed);
      });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(json);
  });

  // DEV-ONLY ROUTES BELOW
  app.get('/api/manifest', requireDevMode, (_req, res) => {
    res.json({
      filePath: 'public/gifts-manifest.json',
      codePath: 'src/data/embeddedGifts.ts',
      giftsDir: 'public/gifts/',
      entries: readManifest(),
    });
  });

  app.post(
    '/api/gifts/upload',
    requireDevMode,
    upload.fields([
      {name: 'video', maxCount: 1},
      {name: 'thumbnail', maxCount: 1},
    ]),
    async (req, res) => {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const videoFile = files?.video?.[0];
      const thumbFile = files?.thumbnail?.[0];

      const cleanupTmp = () => {
        safeUnlink(videoFile?.path);
        safeUnlink(thumbFile?.path);
      };

      if (!videoFile) {
        cleanupTmp();
        res.status(400).json({error: 'يرجى اختيار ملف فيديو بصيغة MP4'});
        return;
      }

      const ext = path.extname(videoFile.originalname).toLowerCase();
      if (ext !== '.mp4' && videoFile.mimetype !== 'video/mp4') {
        cleanupTmp();
        res.status(400).json({error: 'يُسمح برفع ملفات الفيديو بصيغة MP4 فقط'});
        return;
      }

      if (!isValidMp4File(videoFile.path)) {
        cleanupTmp();
        res.status(400).json({error: 'الملف المرفوع ليس ملف MP4 صالحاً'});
        return;
      }

      try {
        const lib = readLibrary();
        const manifest = readManifest();

        // Permanent anti-duplication check by SHA-256 hash of uploaded MP4
        const uploadedHash = crypto
          .createHash('sha256')
          .update(fs.readFileSync(videoFile.path))
          .digest('hex');

        const existingByHash = lib.gifts.find((g) => {
          if (g.fileHash && g.fileHash === uploadedHash) return true;
          if (g.sourceType !== 'external' && (g.originalSize === videoFile.size || g.size === videoFile.size)) {
            const existingFile = findValidGiftVideo(g.id, g.videoFileName);
            if (existingFile) {
              try {
                const h = crypto
                  .createHash('sha256')
                  .update(fs.readFileSync(existingFile))
                  .digest('hex');
                if (h === uploadedHash) return true;
              } catch {
                // ignore read error
              }
            }
          }
          return false;
        });

        if (existingByHash) {
          cleanupTmp();
          res.status(409).json({
            error: `التكرار غير مسموح: هذا الفيديو مرفوع بالفعل برقم ${existingByHash.id}`,
            duplicate: true,
            existingId: existingByHash.id,
          });
          return;
        }

        const id = allocateNextGiftId(lib, manifest);

        const defaultName =
          path.basename(videoFile.originalname, path.extname(videoFile.originalname)) || id;
        const name = sanitizeDisplayName(req.body?.name, defaultName);

        const requestedCategoryId =
          typeof req.body?.categoryId === 'string' ? req.body.categoryId : '';
        const categoryExists = lib.categories.some((c) => c.id === requestedCategoryId);
        const categoryId = categoryExists
          ? requestedCategoryId
          : lib.categories[0]?.id ?? 'animated-gifts';

        const parsedDuration = Number(req.body?.duration);
        let duration =
          Number.isFinite(parsedDuration) && parsedDuration >= 0 && parsedDuration < 36000
            ? Number(parsedDuration.toFixed(2))
            : 0;

        const parsedWidth = Number(req.body?.width);
        const parsedHeight = Number(req.body?.height);
        let width =
          Number.isFinite(parsedWidth) && parsedWidth > 0 ? Math.round(parsedWidth) : undefined;
        let height =
          Number.isFinite(parsedHeight) && parsedHeight > 0 ? Math.round(parsedHeight) : undefined;

        const featured =
          req.body?.featured === 'true' || req.body?.featured === true;
        const shouldOptimize = req.body?.optimize !== 'false';

        const videoFileName = `${id}.mp4`;
        fs.mkdirSync(UPLOADS_DIR, {recursive: true});
        const destVideoPath = resolveSafePath(UPLOADS_DIR, videoFileName);

        let finalSize = videoFile.size;
        let originalSize = videoFile.size;
        let optimized = false;
        let savedPercent = 0;
        let ssim: number | undefined;

        if (shouldOptimize) {
          const optResult = await optimizeMp4WithQualityGuard(videoFile.path, destVideoPath, {
            compactMode: true,
          });
          finalSize = optResult.optimizedSize;
          originalSize = optResult.originalSize;
          optimized = optResult.profileUsed !== 'passthrough';
          savedPercent = optResult.savedPercent;
          if (optResult.ssim !== null) ssim = optResult.ssim;
          if (optResult.duration > 0) duration = optResult.duration;
          if (optResult.width > 0) width = optResult.width;
          if (optResult.height > 0) height = optResult.height;
        } else {
          fs.copyFileSync(videoFile.path, destVideoPath);
          const probed = await probeMp4(destVideoPath);
          if (probed.duration > 0) duration = probed.duration;
          if (probed.width > 0) width = probed.width;
          if (probed.height > 0) height = probed.height;
        }
        safeUnlink(videoFile.path);

        let thumbnailFileName: string | null = null;
        if (thumbFile) {
          if (isValidImageFile(thumbFile.path)) {
            thumbnailFileName = `${id}.jpg`;
            fs.mkdirSync(THUMBNAILS_DIR, {recursive: true});
            const destThumbPath = resolveSafePath(THUMBNAILS_DIR, thumbnailFileName);
            fs.copyFileSync(thumbFile.path, destThumbPath);
            await compressThumbnailJpeg(destThumbPath);
          }
          safeUnlink(thumbFile.path);
        }

        if (!thumbnailFileName) {
          fs.mkdirSync(THUMBNAILS_DIR, {recursive: true});
          const generatedThumbPath = resolveSafePath(THUMBNAILS_DIR, `${id}.jpg`);
          const ok = await extractThumbnailWithFfmpeg(destVideoPath, generatedThumbPath, duration);
          if (ok) {
            thumbnailFileName = `${id}.jpg`;
          }
        }

        const now = new Date().toISOString();
        const gift: Gift = {
          id,
          name,
          categoryId,
          format: 'mp4',
          size: finalSize,
          originalSize,
          optimized,
          savedPercent,
          ssim,
          duration,
          width,
          height,
          featured,
          sourceType: 'local',
          videoFileName,
          thumbnailFileName,
          videoUrl: `/api/media/videos/${videoFileName}`,
          thumbnailUrl: thumbnailFileName ? `/api/media/thumbnails/${thumbnailFileName}` : null,
          createdAt: now,
          updatedAt: now,
          merged: false,
          mergedAt: null,
          mergedFilePath: null,
          fileHash: uploadedHash,
        };

        lib.gifts.unshift(gift);
        saveLibrary(lib);

        res.status(201).json({
          message:
            savedPercent > 0
              ? `تم رفع وضغط الهدية ${id} بنجاح (وفّرنا ${savedPercent}% مع الحفاظ على الجودة)`
              : `تم رفع الهدية بنجاح برقم ${id}`,
          gift,
        });
      } catch (err) {
        cleanupTmp();
        console.error('Upload error:', err);
        res.status(500).json({error: 'حدث خطأ أثناء حفظ ملف الهدية على الخادم'});
      }
    },
  );

  // Relink / restore a missing MP4 video file directly onto an existing Gift ID (DEV ONLY)
  app.post(
    '/api/gifts/:id/relink',
    requireDevMode,
    upload.single('video'),
    (req, res) => {
      const {id} = req.params;
      const videoFile = req.file;
      const cleanupTmp = () => safeUnlink(videoFile?.path);

      if (!GIFT_ID_REGEX.test(id)) {
        cleanupTmp();
        res.status(400).json({error: 'معرّف الهدية غير صالح'});
        return;
      }

      if (!videoFile) {
        res.status(400).json({error: 'يرجى اختيار ملف فيديو بصيغة MP4'});
        return;
      }

      const ext = path.extname(videoFile.originalname).toLowerCase();
      if (ext !== '.mp4' && videoFile.mimetype !== 'video/mp4') {
        cleanupTmp();
        res.status(400).json({error: 'يُسمح برفع ملفات الفيديو بصيغة MP4 فقط'});
        return;
      }

      if (!isValidMp4File(videoFile.path)) {
        cleanupTmp();
        res.status(400).json({error: 'الملف المرفوع ليس ملف MP4 صالحاً'});
        return;
      }

      try {
        const lib = readLibrary();
        const gift = lib.gifts.find((g) => g.id === id);
        if (!gift) {
          cleanupTmp();
          res.status(404).json({error: 'الهدية غير موجودة في المكتبة'});
          return;
        }

        const videoFileName = `${gift.id}.mp4`;
        const destMergedPath = resolveSafePath(MERGED_GIFTS_DIR, videoFileName);

        fs.mkdirSync(MERGED_GIFTS_DIR, {recursive: true});
        fs.copyFileSync(videoFile.path, destMergedPath);
        safeUnlink(videoFile.path);
        safeUnlink(resolveSafePath(UPLOADS_DIR, videoFileName));

        const parsedDuration = Number(req.body?.duration);
        if (Number.isFinite(parsedDuration) && parsedDuration > 0 && parsedDuration < 36000) {
          gift.duration = Number(parsedDuration.toFixed(2));
        }

        const now = new Date().toISOString();
        gift.size = videoFile.size;
        gift.videoFileName = videoFileName;
        gift.videoUrl = `/gifts/${videoFileName}`;
        gift.merged = true;
        gift.mergedAt = gift.mergedAt || now;
        gift.mergedFilePath = `/gifts/${videoFileName}`;
        gift.updatedAt = now;
        gift.videoAvailable = true;

        saveLibrary(lib);

        const manifest = readManifest();
        const publicThumbExists =
          Boolean(getPackedThumbBuffer(gift.id)) ||
          Boolean(findExistingFile([MERGED_THUMBS_DIR, DIST_THUMBS_DIR], `${gift.id}.jpg`));
        const entryIdx = manifest.findIndex((m) => m.id === gift.id);
        const entry: MergedGiftEntry = {
          id: gift.id,
          name: gift.name,
          format: 'mp4',
          file: `/gifts/${videoFileName}`,
          thumbnail: publicThumbExists ? `/thumbnails/${gift.id}.jpg` : gift.thumbnailUrl,
          categoryId: gift.categoryId,
          size: gift.size,
          duration: gift.duration,
          featured: Boolean(gift.featured),
          mergedAt: gift.mergedAt,
        };
        if (entryIdx !== -1) {
          manifest[entryIdx] = entry;
        } else {
          manifest.push(entry);
        }
        writeManifest(manifest);

        res.json({
          message: `تم ربط ودمج ملف الفيديو للهدية ${gift.id} بنجاح`,
          gift,
        });
      } catch (err) {
        cleanupTmp();
        console.error('Relink error:', err);
        res.status(500).json({error: 'حدث خطأ أثناء حفظ ملف الفيديو'});
      }
    },
  );

  app.patch('/api/gifts/:id', requireDevMode, (req, res) => {
    const {id} = req.params;
    if (!GIFT_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف الهدية غير صالح'});
      return;
    }

    const lib = readLibrary();
    const gift = lib.gifts.find((g) => g.id === id);
    if (!gift) {
      res.status(404).json({error: 'الهدية غير موجودة'});
      return;
    }

    if (req.body?.name !== undefined) {
      gift.name = sanitizeDisplayName(req.body.name, gift.name);
    }

    if (typeof req.body?.categoryId === 'string') {
      const exists = lib.categories.some((c) => c.id === req.body.categoryId);
      if (!exists) {
        res.status(400).json({error: 'التصنيف المختار غير موجود'});
        return;
      }
      gift.categoryId = req.body.categoryId;
    }

    if (typeof req.body?.featured === 'boolean') {
      gift.featured = req.body.featured;
    }

    gift.updatedAt = new Date().toISOString();
    saveLibrary(lib);

    if (gift.merged) {
      const manifest = readManifest();
      const idx = manifest.findIndex((m) => m.id === gift.id);
      if (idx !== -1) {
        manifest[idx] = {
          ...manifest[idx],
          name: gift.name,
          categoryId: gift.categoryId,
          featured: Boolean(gift.featured),
        };
        writeManifest(manifest);
      }
    }

    res.json({message: 'تم تحديث بيانات الهدية بنجاح', gift});
  });

  app.delete('/api/gifts/:id', requireDevMode, (req, res) => {
    const {id} = req.params;
    if (!GIFT_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف الهدية غير صالح'});
      return;
    }

    const lib = readLibrary();
    const idx = lib.gifts.findIndex((g) => g.id === id);
    if (idx === -1) {
      res.status(404).json({error: 'الهدية غير موجودة'});
      return;
    }

    const [removed] = lib.gifts.splice(idx, 1);

    try {
      safeUnlink(resolveSafePath(UPLOADS_DIR, removed.videoFileName));
      if (removed.thumbnailFileName) {
        safeUnlink(resolveSafePath(THUMBNAILS_DIR, removed.thumbnailFileName));
      }
      safeUnlink(resolveSafePath(MERGED_GIFTS_DIR, `${removed.id}.mp4`));
      safeUnlink(resolveSafePath(MERGED_THUMBS_DIR, `${removed.id}.jpg`));
      safeUnlink(resolveSafePath(DIST_GIFTS_DIR, `${removed.id}.mp4`));
      safeUnlink(resolveSafePath(DIST_THUMBS_DIR, `${removed.id}.jpg`));
    } catch {
      // Ignore path cleanup errors
    }

    saveLibrary(lib);

    const manifest = readManifest();
    const nextManifest = manifest.filter((m) => m.id !== removed.id);
    if (nextManifest.length !== manifest.length) {
      writeManifest(nextManifest);
    }

    res.json({message: `تم حذف الهدية ${removed.id} بنجاح`});
  });

  // ATOMIC DELETE ALL UPLOADED & MERGED GIFTS (DEV ONLY + CONFIRM PHRASE)
  app.delete('/api/gifts', requireDevMode, (req, res) => {
    if (req.body?.confirmPhrase !== 'DELETE_ALL') {
      res.status(400).json({error: 'يلزم تأكيد الحذف الذري لتنفيذ العملية'});
      return;
    }

    const lib = readLibrary();
    const deletedCount = lib.gifts.length;

    clearDirectoryFiles(UPLOADS_DIR);
    clearDirectoryFiles(THUMBNAILS_DIR);
    clearDirectoryFiles(MERGED_GIFTS_DIR);
    clearDirectoryFiles(MERGED_THUMBS_DIR);
    clearDirectoryFiles(DIST_GIFTS_DIR);
    clearDirectoryFiles(DIST_THUMBS_DIR);

    lib.gifts = [];
    lib.nextSequence = 1;
    saveLibrary(lib);
    writeManifest([]);

    res.json({
      message: `تم الحذف الذري لـ ${deletedCount} هدية وتصفير المكتبة بنجاح`,
      deletedCount,
    });
  });

  app.post('/api/gifts/:id/merge', requireDevMode, (req, res) => {
    const {id} = req.params;
    if (!GIFT_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف الهدية غير صالح'});
      return;
    }

    const lib = readLibrary();
    const gift = lib.gifts.find((g) => g.id === id);
    if (!gift) {
      res.status(404).json({error: 'الهدية غير موجودة في المكتبة'});
      return;
    }

    const manifest = readManifest();
    const result = mergeGiftRecord(gift, manifest);

    if (result.status === 'duplicate') {
      res.status(409).json({
        error: `الهدية ${gift.id} مدمجة بالفعل في ملف الكود (تم منع تكرار الـ ID)`,
        alreadyMerged: true,
      });
      return;
    }

    if (result.status === 'missing_source') {
      lib.gifts = lib.gifts.filter((g) => g.id !== gift.id);
      cleanupGiftAssets(gift.id, gift.videoFileName, gift.thumbnailFileName);
      saveLibrary(lib);
      const nextManifest = manifest.filter((m) => m.id !== gift.id);
      if (nextManifest.length !== manifest.length) {
        writeManifest(nextManifest);
      }
      res.status(404).json({
        error: `ملف الفيديو للهدية ${gift.id} مفقود أو غير صالح وتم حذفه تلقائياً بدلاً من دمجه`,
      });
      return;
    }

    writeManifest(manifest);
    saveLibrary(lib);

    res.json({
      message: `تم دمج ${gift.id} في الكود بنجاح ← /gifts/${gift.id}.mp4`,
      gift,
      entry: result.entry,
      manifestCount: manifest.length,
    });
  });

  app.delete('/api/gifts/:id/merge', requireDevMode, (req, res) => {
    const {id} = req.params;
    if (!GIFT_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف الهدية غير صالح'});
      return;
    }

    const lib = readLibrary();
    const gift = lib.gifts.find((g) => g.id === id);
    if (!gift) {
      res.status(404).json({error: 'الهدية غير موجودة'});
      return;
    }

    try {
      const mergedVideo = resolveSafePath(MERGED_GIFTS_DIR, `${gift.id}.mp4`);
      const uploadVideo = resolveSafePath(UPLOADS_DIR, `${gift.id}.mp4`);
      if (fs.existsSync(mergedVideo)) {
        if (!fs.existsSync(uploadVideo)) {
          fs.mkdirSync(UPLOADS_DIR, {recursive: true});
          fs.copyFileSync(mergedVideo, uploadVideo);
        }
        safeUnlink(mergedVideo);
      }
      const mergedThumb = resolveSafePath(MERGED_THUMBS_DIR, `${gift.id}.jpg`);
      const uploadThumb = resolveSafePath(THUMBNAILS_DIR, `${gift.id}.jpg`);
      if (fs.existsSync(mergedThumb)) {
        if (!fs.existsSync(uploadThumb)) {
          fs.mkdirSync(THUMBNAILS_DIR, {recursive: true});
          fs.copyFileSync(mergedThumb, uploadThumb);
        }
        safeUnlink(mergedThumb);
      }
    } catch {
      // Ignore
    }

    const manifest = readManifest();
    const nextManifest = manifest.filter((m) => m.id !== gift.id);
    writeManifest(nextManifest);

    gift.merged = false;
    gift.mergedAt = null;
    gift.mergedFilePath = null;
    saveLibrary(lib);

    res.json({
      message: `تم فك دمج ${gift.id} من ملفات المشروع مع بقائها في المكتبة`,
      gift,
    });
  });

  app.post('/api/gifts/merge-all', requireDevMode, (req, res) => {
    const lib = readLibrary();
    const manifest = readManifest();

    const requestedIds = Array.isArray(req.body?.ids)
      ? new Set(
          req.body.ids.filter(
            (x: unknown): x is string => typeof x === 'string' && GIFT_ID_REGEX.test(x),
          ),
        )
      : null;

    const targetGifts = requestedIds
      ? lib.gifts.filter((g) => requestedIds.has(g.id))
      : lib.gifts;

    let mergedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const prunedIds = new Set<string>();

    for (const gift of targetGifts) {
      const result = mergeGiftRecord(gift, manifest);
      if (result.status === 'merged') {
        mergedCount += 1;
      } else if (result.status === 'duplicate') {
        skippedCount += 1;
      } else {
        failedCount += 1;
        prunedIds.add(gift.id);
        cleanupGiftAssets(gift.id, gift.videoFileName, gift.thumbnailFileName);
      }
    }

    if (prunedIds.size > 0) {
      lib.gifts = lib.gifts.filter((g) => !prunedIds.has(g.id));
    }

    const nextManifest = manifest.filter((m) => !prunedIds.has(m.id));
    if (mergedCount > 0 || prunedIds.size > 0) {
      writeManifest(nextManifest);
      saveLibrary(lib);
    }

    res.json({
      message:
        mergedCount > 0
          ? `تم دمج ${mergedCount} هدية صالحة في الكود بنجاح` +
            (prunedIds.size > 0 ? ` (وحذف ${prunedIds.size} لعدم صلاحية أو فقدان الفيديو)` : '')
          : prunedIds.size > 0
            ? `تم حذف ${prunedIds.size} هدية لعدم وجود فيديو صالح`
            : 'جميع الهدايا المحددة مدمجة بالفعل في المشروع',
      mergedCount,
      skippedCount,
      failedCount,
      manifestCount: nextManifest.length,
    });
  });

  async function hydrateExternalGiftRecord(params: {
    id: string;
    videoUrl: string;
    thumbnailUrl?: string;
    name?: string;
    categoryId: string;
    duration?: number;
    size?: number;
    width?: number;
    height?: number;
    featured?: boolean;
    autoMerge: boolean;
  }): Promise<Gift> {
    const parsedUrl = new URL(params.videoUrl);
    const urlBaseName = path.basename(parsedUrl.pathname, path.extname(parsedUrl.pathname)) || params.id;
    const name = sanitizeDisplayName(params.name, urlBaseName);

    let duration =
      Number.isFinite(params.duration) && (params.duration ?? 0) > 0 && (params.duration ?? 0) < 36000
        ? Number((params.duration as number).toFixed(2))
        : 0;
    let size = Number.isFinite(params.size) && (params.size ?? 0) > 0 ? Math.round(params.size as number) : 0;
    let width =
      Number.isFinite(params.width) && (params.width ?? 0) > 0 ? Math.round(params.width as number) : undefined;
    let height =
      Number.isFinite(params.height) && (params.height ?? 0) > 0 ? Math.round(params.height as number) : undefined;

    // Auto-probe remote MP4 for duration, dimensions & size when not supplied
    if (duration === 0 || size === 0 || !width || !height) {
      const probed = await probeMp4(parsedUrl.toString());
      if (duration === 0 && probed.duration > 0) duration = probed.duration;
      if (size === 0 && probed.size > 0) size = probed.size;
      if (!width && probed.width > 0) width = probed.width;
      if (!height && probed.height > 0) height = probed.height;
    }

    // Ignore video URLs accidentally pasted into thumbnailUrl; extract a real JPEG frame instead
    const rawThumb = typeof params.thumbnailUrl === 'string' ? params.thumbnailUrl.trim() : '';
    const isValidImageUrl =
      /^https?:\/\//i.test(rawThumb) && !/\.(mp4|webm|mov|m3u8)(\?|$)/i.test(rawThumb);

    let thumbnailFileName: string | null = null;
    let thumbnailUrl: string | null = isValidImageUrl ? rawThumb : null;

    if (!thumbnailUrl) {
      const thumbDir = params.autoMerge ? MERGED_THUMBS_DIR : THUMBNAILS_DIR;
      fs.mkdirSync(thumbDir, {recursive: true});
      const thumbDest = resolveSafePath(thumbDir, `${params.id}.jpg`);
      const ok = await extractThumbnailWithFfmpeg(parsedUrl.toString(), thumbDest, duration);
      if (ok) {
        thumbnailFileName = `${params.id}.jpg`;
        thumbnailUrl = params.autoMerge
          ? `/thumbnails/${params.id}.jpg`
          : `/api/media/thumbnails/${params.id}.jpg`;
      }
    }

    const now = new Date().toISOString();
    return {
      id: params.id,
      name,
      categoryId: params.categoryId,
      format: 'mp4',
      size,
      duration,
      width,
      height,
      featured: Boolean(params.featured),
      sourceType: 'external',
      externalVideoUrl: parsedUrl.toString(),
      videoFileName: `${params.id}.mp4`,
      thumbnailFileName,
      videoUrl: parsedUrl.toString(),
      thumbnailUrl,
      createdAt: now,
      updatedAt: now,
      merged: false,
      mergedAt: null,
      mergedFilePath: null,
      videoAvailable: true,
    };
  }

  const canonicalGiftUrlKey = (raw: string): string => {
    try {
      const u = new URL(raw.trim());
      return u.toString();
    } catch {
      return raw.trim();
    }
  };

  const buildExistingUrlIndex = (lib: StoredLibrary, manifest: MergedGiftEntry[]) => {
    const map = new Map<string, string>();
    for (const g of lib.gifts) {
      for (const candidate of [g.externalVideoUrl, g.videoUrl, g.mergedFilePath]) {
        if (candidate && /^https?:\/\//i.test(candidate)) {
          map.set(canonicalGiftUrlKey(candidate), g.id);
        }
      }
    }
    for (const m of manifest) {
      if (m.file && /^https?:\/\//i.test(m.file) && !map.has(canonicalGiftUrlKey(m.file))) {
        map.set(canonicalGiftUrlKey(m.file), m.id);
      }
    }
    return map;
  };

  // ADD EXTERNAL VIDEO URL GIFT (DEV ONLY — zero disk weight, streams directly from external link)
  app.post('/api/gifts/from-url', requireDevMode, async (req, res) => {
    const rawUrl = typeof req.body?.videoUrl === 'string' ? req.body.videoUrl.trim() : '';
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
    } catch {
      res.status(400).json({error: 'يرجى إدخال رابط MP4 صالح يبدأ بـ https://'});
      return;
    }

    const lib = readLibrary();
    const manifest = readManifest();
    const existingUrlMap = buildExistingUrlIndex(lib, manifest);
    const canonUrl = canonicalGiftUrlKey(parsedUrl.toString());
    const duplicateId = existingUrlMap.get(canonUrl);
    if (duplicateId) {
      res.status(409).json({
        error: `التكرار غير مسموح: هذا الرابط مضاف بالفعل برقم ${duplicateId}`,
        duplicate: true,
        existingId: duplicateId,
      });
      return;
    }

    const id = allocateNextGiftId(lib, manifest);

    const requestedCategoryId =
      typeof req.body?.categoryId === 'string' ? req.body.categoryId : '';
    const categoryId = lib.categories.some((c) => c.id === requestedCategoryId)
      ? requestedCategoryId
      : lib.categories[0]?.id ?? 'animated-gifts';
    const autoMerge = req.body?.autoMerge !== false;

    const gift = await hydrateExternalGiftRecord({
      id,
      videoUrl: parsedUrl.toString(),
      thumbnailUrl: typeof req.body?.thumbnailUrl === 'string' ? req.body.thumbnailUrl : undefined,
      name: typeof req.body?.name === 'string' ? req.body.name : undefined,
      categoryId,
      duration: Number(req.body?.duration),
      size: Number(req.body?.size),
      width: Number(req.body?.width),
      height: Number(req.body?.height),
      featured: Boolean(req.body?.featured),
      autoMerge,
    });

    if (autoMerge) {
      mergeGiftRecord(gift, manifest);
      writeManifest(manifest);
    }

    lib.gifts.unshift(gift);
    saveLibrary(lib);

    res.status(201).json({
      message: `تم إضافة الهدية عبر الرابط برقم ${id}`,
      gift,
    });
  });

  // BATCH ADD UP TO 50 EXTERNAL URL GIFTS AT ONCE (DEV ONLY — permanent no-duplication guard)
  app.post('/api/gifts/from-urls-batch', requireDevMode, async (req, res) => {
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({error: 'يرجى إدخال رابط واحد على الأقل'});
      return;
    }
    if (rawItems.length > 50) {
      res.status(400).json({error: 'الحد الأقصى للدفعة الواحدة هو 50 رابطاً'});
      return;
    }

    const lib = readLibrary();
    const manifest = readManifest();
    const defaultCategoryId = lib.categories[0]?.id ?? 'animated-gifts';
    const validCategories = new Set(lib.categories.map((c) => c.id));
    const existingUrlMap = buildExistingUrlIndex(lib, manifest);
    const seenInBatch = new Set<string>();

    interface PreparedBatchItem {
      index: number;
      id: string;
      videoUrl: string;
      thumbnailUrl?: string;
      name?: string;
      categoryId: string;
      featured: boolean;
      autoMerge: boolean;
    }

    const prepared: PreparedBatchItem[] = [];
    const failed: Array<{index: number; videoUrl: string; error: string}> = [];
    let duplicateCount = 0;

    for (let i = 0; i < rawItems.length; i += 1) {
      const row = rawItems[i] as Record<string, unknown>;
      const rawUrl = typeof row?.videoUrl === 'string' ? row.videoUrl.trim() : '';
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          throw new Error('Invalid protocol');
        }
        const canonUrl = canonicalGiftUrlKey(parsed.toString());
        const existingId = existingUrlMap.get(canonUrl);
        if (existingId) {
          duplicateCount += 1;
          failed.push({
            index: i,
            videoUrl: rawUrl,
            error: `التكرار غير مسموح: الرابط مضاف بالفعل برقم ${existingId}`,
          });
          continue;
        }
        if (seenInBatch.has(canonUrl)) {
          duplicateCount += 1;
          failed.push({
            index: i,
            videoUrl: rawUrl,
            error: 'التكرار غير مسموح: رابط مكرر داخل نفس الدفعة',
          });
          continue;
        }
        seenInBatch.add(canonUrl);

        const catId =
          typeof row?.categoryId === 'string' && validCategories.has(row.categoryId)
            ? row.categoryId
            : defaultCategoryId;
        const id = allocateNextGiftId(lib, manifest);
        prepared.push({
          index: i,
          id,
          videoUrl: parsed.toString(),
          thumbnailUrl: typeof row?.thumbnailUrl === 'string' ? row.thumbnailUrl : undefined,
          name: typeof row?.name === 'string' ? row.name : undefined,
          categoryId: catId,
          featured: Boolean(row?.featured),
          autoMerge: row?.autoMerge !== false,
        });
      } catch {
        failed.push({
          index: i,
          videoUrl: rawUrl,
          error: 'رابط غير صالح (يجب أن يبدأ بـ https:// أو http://)',
        });
      }
    }

    if (prepared.length === 0) {
      res.status(duplicateCount > 0 ? 409 : 400).json({
        error:
          duplicateCount > 0
            ? `التكرار غير مسموح: جميع الروابط (${duplicateCount}) مرفوعة مسبقاً أو مكررة`
            : 'لم يتم العثور على أي روابط صالحة للحفظ',
        failed,
      });
      return;
    }

    // Hydrate metadata & JPEG thumbnails in parallel chunks of 4 for fast batch speed
    const createdGifts: Gift[] = [];
    const CHUNK_SIZE = 4;
    for (let start = 0; start < prepared.length; start += CHUNK_SIZE) {
      const slice = prepared.slice(start, start + CHUNK_SIZE);
      const batchResults = await Promise.all(
        slice.map((item) =>
          hydrateExternalGiftRecord({
            id: item.id,
            videoUrl: item.videoUrl,
            thumbnailUrl: item.thumbnailUrl,
            name: item.name,
            categoryId: item.categoryId,
            featured: item.featured,
            autoMerge: item.autoMerge,
          }),
        ),
      );
      createdGifts.push(...batchResults);
    }

    // Insert newest last -> unshift preserves order, and merge if requested
    let mergedCount = 0;
    for (const gift of createdGifts) {
      const prep = prepared.find((p) => p.id === gift.id);
      if (prep?.autoMerge) {
        const mergeRes = mergeGiftRecord(gift, manifest);
        if (mergeRes.status === 'merged') mergedCount += 1;
      }
      lib.gifts.unshift(gift);
    }

    saveLibrary(lib);
    if (mergedCount > 0) {
      writeManifest(manifest);
    }

    res.status(201).json({
      message:
        `تم حفظ ${createdGifts.length} هدية عبر الروابط بنجاح` +
        (mergedCount > 0 ? ` ودمجها في الكود (${mergedCount})` : '') +
        (duplicateCount > 0 ? ` (تم منع ${duplicateCount} رابط مكرر)` : ''),
      gifts: createdGifts,
      mergedCount,
      failed,
    });
  });

  // BATCH SMART SSIM-GUARDED OPTIMIZER FOR ALL LOCAL GIFTS (DEV ONLY)
  app.post('/api/gifts/optimize-all', requireDevMode, async (_req, res) => {
    const lib = readLibrary();
    const manifest = readManifest();
    const manifestById = new Map(manifest.map((m) => [m.id, m]));

    let optimizedCount = 0;
    let totalSavedBytes = 0;
    let skippedCount = 0;

    for (const gift of lib.gifts) {
      if (gift.sourceType === 'external') {
        skippedCount += 1;
        continue;
      }
      if (gift.optimized) {
        skippedCount += 1;
        continue;
      }

      const srcPath = findValidGiftVideo(gift.id, gift.videoFileName);
      if (!srcPath) {
        skippedCount += 1;
        continue;
      }

      fs.mkdirSync(TMP_UPLOAD_DIR, {recursive: true});
      const tmpOut = resolveSafePath(TMP_UPLOAD_DIR, `${gift.id}.opt.${Date.now()}.mp4`);
      try {
        const result = await optimizeMp4WithQualityGuard(srcPath, tmpOut, {compactMode: true});
        const uploadDest = resolveSafePath(UPLOADS_DIR, `${gift.id}.mp4`);
        const mergedDest = resolveSafePath(MERGED_GIFTS_DIR, `${gift.id}.mp4`);

        if (gift.merged) {
          fs.mkdirSync(MERGED_GIFTS_DIR, {recursive: true});
          fs.copyFileSync(tmpOut, mergedDest);
          safeUnlink(uploadDest);
        } else {
          fs.mkdirSync(UPLOADS_DIR, {recursive: true});
          fs.copyFileSync(tmpOut, uploadDest);
        }
        safeUnlink(tmpOut);

        gift.originalSize = gift.originalSize || result.originalSize;
        gift.size = result.optimizedSize;
        gift.optimized = true;
        gift.savedPercent = Number(
          (((gift.originalSize - gift.size) / Math.max(1, gift.originalSize)) * 100).toFixed(1),
        );
        if (result.ssim !== null) gift.ssim = result.ssim;
        if (result.duration > 0) gift.duration = result.duration;
        if (result.width > 0) gift.width = result.width;
        if (result.height > 0) gift.height = result.height;
        gift.updatedAt = new Date().toISOString();

        const mEntry = manifestById.get(gift.id);
        if (mEntry) {
          mEntry.size = gift.size;
          mEntry.originalSize = gift.originalSize;
          mEntry.optimized = true;
          mEntry.savedPercent = gift.savedPercent;
          mEntry.duration = gift.duration;
          mEntry.width = gift.width;
          mEntry.height = gift.height;
        }

        optimizedCount += 1;
        totalSavedBytes += result.savedBytes;
      } catch {
        safeUnlink(tmpOut);
        skippedCount += 1;
      }
    }

    if (optimizedCount > 0) {
      saveLibrary(lib);
      writeManifest(manifest);
    }

    const savedMb = (totalSavedBytes / (1024 * 1024)).toFixed(2);
    res.json({
      message:
        optimizedCount > 0
          ? `تم ضغط وتحسين ${optimizedCount} فيديو بنجاح — تم توفير ${savedMb} MB بدون التأثير على الجودة`
          : 'جميع الفيديوهات مضغوطة ومحسّنة بالفعل بأعلى كفاءة',
      optimizedCount,
      skippedCount,
      totalSavedBytes,
    });
  });

  // FULL PROGRAMMATIC PROJECT COMPRESSION (DEDUP + ORPHAN PRUNE + 540p SSIM-GUARDED + THUMBS + CLEANUP)
  app.post('/api/project/compress', requireDevMode, async (_req, res) => {
    const lib = readLibrary();
    const manifest = readManifest();
    const manifestById = new Map(manifest.map((m) => [m.id, m]));
    const activeLocalIds = new Set(
      lib.gifts.filter((g) => g.sourceType !== 'external').map((g) => g.id),
    );
    const activeAllIds = new Set(lib.gifts.map((g) => g.id));

    let dedupedBytes = 0;
    let videosSavedBytes = 0;
    let thumbsSavedBytes = 0;
    let compressedVideos = 0;

    const removeTargetWithBytes = (targetPath: string) => {
      try {
        if (!fs.existsSync(targetPath)) return 0;
        const st = fs.statSync(targetPath);
        if (st.isFile()) {
          fs.unlinkSync(targetPath);
          return st.size;
        }
        if (st.isDirectory()) {
          let sum = 0;
          const walk = (d: string) => {
            for (const entry of fs.readdirSync(d, {withFileTypes: true})) {
              const full = path.join(d, entry.name);
              if (entry.isDirectory()) walk(full);
              else if (entry.isFile()) sum += fs.statSync(full).size;
            }
          };
          walk(targetPath);
          fs.rmSync(targetPath, {recursive: true, force: true});
          return sum;
        }
      } catch {
        // Ignore cleanup errors
      }
      return 0;
    };

    // 1) Remove unused static screenshots, duplicate src/assets, and orphan root .zip archives
    dedupedBytes += removeTargetWithBytes(path.resolve(PUBLIC_DIR, 'assets'));
    dedupedBytes += removeTargetWithBytes(path.resolve(ROOT_DIR, 'src', 'assets'));
    try {
      for (const entry of fs.readdirSync(ROOT_DIR)) {
        if (/\.zip$/i.test(entry)) {
          dedupedBytes += removeTargetWithBytes(path.resolve(ROOT_DIR, entry));
        }
      }
    } catch {
      // Ignore
    }

    if (fs.existsSync(path.resolve(ROOT_DIR, 'package-lock.json'))) {
      dedupedBytes += removeTargetWithBytes(path.resolve(ROOT_DIR, 'bun.lock'));
    }

    // Unpack any missing packed thumbnails before checking disk completeness
    if (fs.existsSync(PACKED_THUMBS_DIR)) {
      fs.mkdirSync(MERGED_THUMBS_DIR, {recursive: true});
      for (const file of fs.readdirSync(PACKED_THUMBS_DIR)) {
        if (!/^pack-\d+\.json$/i.test(file)) continue;
        try {
          const pack = JSON.parse(
            fs.readFileSync(path.join(PACKED_THUMBS_DIR, file), 'utf8'),
          ) as Record<string, string>;
          for (const [id, b64] of Object.entries(pack)) {
            if (!activeAllIds.has(id) || typeof b64 !== 'string') continue;
            const outPath = resolveSafePath(MERGED_THUMBS_DIR, `${id}.jpg`);
            if (!fs.existsSync(outPath)) {
              fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
            }
          }
        } catch {
          // Ignore malformed pack file
        }
      }
    }

    // 2) Prune orphaned MP4s in public/gifts and storage/uploads (e.g. external gifts with leftover local copies)
    for (const dir of [MERGED_GIFTS_DIR, UPLOADS_DIR]) {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir)) {
        const id = entry.replace(/\.mp4$/i, '');
        if (!activeLocalIds.has(id)) {
          dedupedBytes += removeTargetWithBytes(resolveSafePath(dir, entry));
        }
      }
    }

    // 3) Prune orphaned thumbnails not belonging to any active gift
    for (const dir of [MERGED_THUMBS_DIR, THUMBNAILS_DIR]) {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir)) {
        const id = entry.replace(/\.(jpg|jpeg|png|webp)$/i, '');
        if (!activeAllIds.has(id)) {
          dedupedBytes += removeTargetWithBytes(resolveSafePath(dir, entry));
        }
      }
    }

    const thumbTargets: string[] = [];
    for (const gift of lib.gifts) {
      const mergedThumb = resolveSafePath(MERGED_THUMBS_DIR, `${gift.id}.jpg`);
      const uploadThumb = resolveSafePath(THUMBNAILS_DIR, `${gift.id}.jpg`);

      // Deduplicate thumbnail storage copies
      if (gift.merged && fs.existsSync(mergedThumb) && fs.existsSync(uploadThumb)) {
        dedupedBytes += removeTargetWithBytes(uploadThumb);
      }

      if (gift.sourceType !== 'external') {
        const mergedVideo = resolveSafePath(MERGED_GIFTS_DIR, `${gift.id}.mp4`);
        const uploadVideo = resolveSafePath(UPLOADS_DIR, `${gift.id}.mp4`);

        // Deduplicate merged storage copies
        if (gift.merged && fs.existsSync(mergedVideo) && fs.existsSync(uploadVideo)) {
          dedupedBytes += removeTargetWithBytes(uploadVideo);
        }

        // Compact 540p SSIM-guarded video pass if not already at compact height <= 540
        const activeVideo = findValidGiftVideo(gift.id, gift.videoFileName);
        if (activeVideo && (!gift.height || gift.height > 540)) {
          fs.mkdirSync(TMP_UPLOAD_DIR, {recursive: true});
          const tmpOut = resolveSafePath(TMP_UPLOAD_DIR, `${gift.id}.cmp.${Date.now()}.mp4`);
          try {
            const result = await optimizeMp4WithQualityGuard(activeVideo, tmpOut, {
              compactMode: true,
            });
            if (result.optimizedSize < fs.statSync(activeVideo).size) {
              fs.renameSync(tmpOut, activeVideo);
              compressedVideos += 1;
              videosSavedBytes += result.savedBytes;
              gift.originalSize = gift.originalSize || result.originalSize;
              gift.size = result.optimizedSize;
              gift.optimized = true;
              gift.savedPercent = Number(
                (((gift.originalSize - gift.size) / Math.max(1, gift.originalSize)) * 100).toFixed(1),
              );
              if (result.ssim !== null) gift.ssim = result.ssim;
              if (result.width > 0) gift.width = result.width;
              if (result.height > 0) gift.height = result.height;
              gift.updatedAt = new Date().toISOString();

              const mEntry = manifestById.get(gift.id);
              if (mEntry) {
                mEntry.size = gift.size;
                mEntry.originalSize = gift.originalSize;
                mEntry.optimized = true;
                mEntry.savedPercent = gift.savedPercent;
                mEntry.width = gift.width;
                mEntry.height = gift.height;
              }
            } else {
              safeUnlink(tmpOut);
            }
          } catch {
            safeUnlink(tmpOut);
          }
        }
      }

      const activeThumb = fs.existsSync(mergedThumb)
        ? mergedThumb
        : fs.existsSync(uploadThumb)
          ? uploadThumb
          : null;
      if (activeThumb) {
        thumbTargets.push(activeThumb);
      }
    }

    // Compress thumbnails concurrently
    const THUMB_CONCURRENCY = 8;
    let tIdx = 0;
    await Promise.all(
      Array.from({length: THUMB_CONCURRENCY}, async () => {
        while (true) {
          const cur = tIdx++;
          if (cur >= thumbTargets.length) break;
          const tRes = await compressThumbnailJpeg(thumbTargets[cur]);
          thumbsSavedBytes += tRes.savedBytes;
        }
      }),
    );

    // 4) Remove duplicate Base64 public/thumbs packs if all active thumbnails exist directly in public/thumbnails
    const allThumbsOnDisk = lib.gifts.every((g) =>
      fs.existsSync(resolveSafePath(MERGED_THUMBS_DIR, `${g.id}.jpg`)),
    );
    if (allThumbsOnDisk && fs.existsSync(PACKED_THUMBS_DIR)) {
      dedupedBytes += removeTargetWithBytes(PACKED_THUMBS_DIR);
      packedThumbCache.clear();
      packedThumbsLoaded = false;
    }

    // 5) Clean temp leftovers
    clearDirectoryFiles(TMP_UPLOAD_DIR);

    saveLibrary(lib);
    writeManifest(manifest);

    const totalFreedBytes = dedupedBytes + videosSavedBytes + thumbsSavedBytes;
    const freedMb = (totalFreedBytes / (1024 * 1024)).toFixed(2);
    res.json({
      message: `تم ضغط المشروع برمجياً بنجاح — تم توفير ${freedMb} MB (${compressedVideos} فيديو مضغوط + إزالة التكرار)`,
      compressedVideos,
      dedupedBytes,
      videosSavedBytes,
      thumbsSavedBytes,
      totalFreedBytes,
    });
  });

  // OPTIONAL CDN BASE URL CONFIGURATION (DEV ONLY)
  app.get('/api/media-config', requireDevMode, (_req, res) => {
    res.json(readMediaConfig());
  });

  app.patch('/api/media-config', requireDevMode, (req, res) => {
    const rawCdn = typeof req.body?.cdnBaseUrl === 'string' ? req.body.cdnBaseUrl.trim() : '';
    if (rawCdn && !/^https?:\/\//i.test(rawCdn)) {
      res.status(400).json({error: 'يجب أن يبدأ رابط CDN بـ https:// أو http://'});
      return;
    }
    const saved = writeMediaConfig({cdnBaseUrl: rawCdn});
    res.json({
      message: saved.cdnBaseUrl
        ? `تم ربط البث عبر CDN: ${saved.cdnBaseUrl}`
        : 'تم تفعيل البث المحلي السريع (/gifts/)',
      config: saved,
    });
  });

  // CATEGORIES CRUD (DEV ONLY)
  app.post('/api/categories', requireDevMode, (req, res) => {
    const name = sanitizeDisplayName(req.body?.name, '');
    if (!name) {
      res.status(400).json({error: 'يرجى كتابة اسم التصنيف'});
      return;
    }

    const lib = readLibrary();
    if (lib.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({error: 'يوجد تصنيف بنفس الاسم بالفعل'});
      return;
    }

    const existingIds = new Set(lib.categories.map((c) => c.id));
    const nameEn = sanitizeDisplayName(req.body?.nameEn, name);
    const category: Category = {
      id: createCategorySlug(name, existingIds),
      name,
      nameEn,
      isDefault: false,
      createdAt: new Date().toISOString(),
    };

    lib.categories.push(category);
    saveLibrary(lib);
    res.status(201).json({message: `تم إنشاء التصنيف "${name}"`, category});
  });

  app.patch('/api/categories/:id', requireDevMode, (req, res) => {
    const {id} = req.params;
    if (!SAFE_CATEGORY_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف التصنيف غير صالح'});
      return;
    }

    const name = sanitizeDisplayName(req.body?.name, '');
    if (!name) {
      res.status(400).json({error: 'يرجى كتابة اسم صالح للتصنيف'});
      return;
    }

    const lib = readLibrary();
    const category = lib.categories.find((c) => c.id === id);
    if (!category) {
      res.status(404).json({error: 'التصنيف غير موجود'});
      return;
    }

    if (lib.categories.some((c) => c.id !== id && c.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({error: 'يوجد تصنيف آخر بنفس الاسم'});
      return;
    }

    category.name = name;
    if (typeof req.body?.nameEn === 'string' && req.body.nameEn.trim()) {
      category.nameEn = sanitizeDisplayName(req.body.nameEn, name);
    }
    saveLibrary(lib);
    res.json({message: 'تم تعديل اسم التصنيف بنجاح', category});
  });

  app.delete('/api/categories/:id', requireDevMode, (req, res) => {
    const {id} = req.params;
    if (!SAFE_CATEGORY_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف التصنيف غير صالح'});
      return;
    }

    const lib = readLibrary();
    if (lib.categories.length <= 1) {
      res.status(400).json({error: 'لا يمكن حذف آخر تصنيف في المكتبة'});
      return;
    }

    const idx = lib.categories.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({error: 'التصنيف غير موجود'});
      return;
    }

    const [removed] = lib.categories.splice(idx, 1);
    const fallbackCategory =
      lib.categories.find((c) => c.id === 'other-gifts') ?? lib.categories[0];

    let reassigned = 0;
    for (const gift of lib.gifts) {
      if (gift.categoryId === removed.id) {
        gift.categoryId = fallbackCategory.id;
        reassigned += 1;
      }
    }

    saveLibrary(lib);
    res.json({
      message:
        reassigned > 0
          ? `تم حذف "${removed.name}" ونقل ${reassigned} هدية إلى "${fallbackCategory.name}"`
          : `تم حذف التصنيف "${removed.name}" بنجاح`,
    });
  });

  // RESOURCE FOLDERS & DOWNLOAD LINKS CRUD (DEV ONLY — baked into src/data/folders.json for published builds)
  app.post('/api/folders', requireDevMode, (req, res) => {
    const title = sanitizeDisplayName(req.body?.title, '');
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const rawPreviewUrl =
      typeof req.body?.previewUrl === 'string' ? req.body.previewUrl.trim() : '';
    const description = sanitizeDisplayName(req.body?.description, '');

    if (!title) {
      res.status(400).json({error: 'يرجى إدخال اسم الفولدر'});
      return;
    }
    if (!isValidHttpUrl(rawUrl)) {
      res.status(400).json({error: 'يرجى إدخال رابط صالح يبدأ بـ https:// أو http://'});
      return;
    }
    if (rawPreviewUrl && !isValidHttpUrl(rawPreviewUrl)) {
      res.status(400).json({error: 'رابط المعاينة يجب أن يبدأ بـ https:// أو http://'});
      return;
    }

    const folders = readFolders();
    const canonFolderUrl = (() => {
      try {
        return new URL(rawUrl).toString();
      } catch {
        return rawUrl;
      }
    })();
    const duplicateFolder = folders.find((f) => {
      try {
        return new URL(f.url).toString() === canonFolderUrl;
      } catch {
        return f.url.trim() === rawUrl;
      }
    });
    if (duplicateFolder) {
      res.status(409).json({
        error: `التكرار غير مسموح: رابط الفولدر مضاف بالفعل باسم "${duplicateFolder.title}"`,
        duplicate: true,
        existingId: duplicateFolder.id,
      });
      return;
    }

    const id = `FOLDER_${Date.now().toString(36).toUpperCase()}_${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const folder: ResourceFolderLink = {
      id,
      title,
      url: rawUrl,
      previewUrl: rawPreviewUrl || undefined,
      description: description || undefined,
      createdAt: new Date().toISOString(),
    };

    const nextFolders = [folder, ...folders];
    writeFolders(nextFolders);

    res.status(201).json({
      message: `تم إضافة الفولدر "${title}" بنجاح`,
      folder,
    });
  });

  app.patch('/api/folders/:id', requireDevMode, (req, res) => {
    const {id} = req.params;
    if (!SAFE_FOLDER_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف الفولدر غير صالح'});
      return;
    }

    const folders = readFolders();
    const idx = folders.findIndex((f) => f.id === id);
    if (idx === -1) {
      res.status(404).json({error: 'الفولدر غير موجود'});
      return;
    }

    const existing = folders[idx];
    const nextTitle =
      req.body?.title !== undefined ? sanitizeDisplayName(req.body.title, existing.title) : existing.title;
    let nextUrl = existing.url;
    if (req.body?.url !== undefined) {
      const candidate = typeof req.body.url === 'string' ? req.body.url.trim() : '';
      if (!isValidHttpUrl(candidate)) {
        res.status(400).json({error: 'يرجى إدخال رابط صالح يبدأ بـ https:// أو http://'});
        return;
      }
      nextUrl = candidate;
    }
    let nextPreview = existing.previewUrl;
    if (req.body?.previewUrl !== undefined) {
      const candidatePrev =
        typeof req.body.previewUrl === 'string' ? req.body.previewUrl.trim() : '';
      if (candidatePrev && !isValidHttpUrl(candidatePrev)) {
        res.status(400).json({error: 'رابط المعاينة يجب أن يبدأ بـ https:// أو http://'});
        return;
      }
      nextPreview = candidatePrev || undefined;
    }
    const nextDescription =
      req.body?.description !== undefined
        ? sanitizeDisplayName(req.body.description, '') || undefined
        : existing.description;

    const updated: ResourceFolderLink = {
      ...existing,
      title: nextTitle,
      url: nextUrl,
      previewUrl: nextPreview,
      description: nextDescription,
    };

    folders[idx] = updated;
    writeFolders(folders);

    res.json({message: 'تم تحديث بيانات الفولدر بنجاح', folder: updated});
  });

  app.delete('/api/folders/:id', requireDevMode, (req, res) => {
    const {id} = req.params;
    if (!SAFE_FOLDER_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف الفولدر غير صالح'});
      return;
    }

    const folders = readFolders();
    const idx = folders.findIndex((f) => f.id === id);
    if (idx === -1) {
      res.status(404).json({error: 'الفولدر غير موجود'});
      return;
    }

    const [removed] = folders.splice(idx, 1);
    writeFolders(folders);
    res.json({message: `تم حذف الفولدر "${removed.title}" بنجاح`});
  });

  // BACKUP EXPORT / IMPORT (DEV ONLY)
  app.get('/api/backup/export', requireDevMode, (_req, res) => {
    const state = buildLibraryResponse(true);
    const payload = {
      app: 'AHMED GIFT LIBRARY',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      nextSequence: state.nextSequence,
      categories: state.categories,
      gifts: state.gifts,
      manifest: state.manifest,
    };
    const fileName = `ahmed-gift-library-backup-${new Date().toISOString().slice(0, 10)}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(JSON.stringify(payload, null, 2));
  });

  app.post('/api/backup/import', requireDevMode, (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({error: 'ملف النسخة الاحتياطية غير صالح'});
      return;
    }

    const lib = readLibrary();
    const existingCatIds = new Set(lib.categories.map((c) => c.id));
    const existingGiftIds = new Set(lib.gifts.map((g) => g.id));

    let importedCategories = 0;
    let importedGifts = 0;
    let skippedDuplicates = 0;

    if (Array.isArray(body.categories)) {
      for (const rawCat of body.categories) {
        if (!rawCat || typeof rawCat !== 'object') continue;
        const name = sanitizeDisplayName(rawCat.name, '');
        if (!name) continue;
        const candidateId =
          typeof rawCat.id === 'string' && SAFE_CATEGORY_ID_REGEX.test(rawCat.id)
            ? rawCat.id
            : createCategorySlug(name, existingCatIds);

        if (existingCatIds.has(candidateId)) continue;
        existingCatIds.add(candidateId);
        lib.categories.push({
          id: candidateId,
          name,
          nameEn: sanitizeDisplayName(rawCat.nameEn, name),
          isDefault: Boolean(rawCat.isDefault),
          createdAt:
            typeof rawCat.createdAt === 'string' ? rawCat.createdAt : new Date().toISOString(),
        });
        importedCategories += 1;
      }
    }

    if (Array.isArray(body.gifts)) {
      for (const rawGift of body.gifts) {
        if (!rawGift || typeof rawGift !== 'object') continue;
        const id = typeof rawGift.id === 'string' ? rawGift.id.trim() : '';
        if (!GIFT_ID_REGEX.test(id)) continue;

        if (existingGiftIds.has(id)) {
          skippedDuplicates += 1;
          continue;
        }

        const videoFileName = `${id}.mp4`;
        const videoPath = resolveSafePath(UPLOADS_DIR, videoFileName);
        if (!fs.existsSync(videoPath) || !isValidMp4File(videoPath)) {
          continue;
        }

        const thumbFileName = `${id}.jpg`;
        const hasThumb = fs.existsSync(resolveSafePath(THUMBNAILS_DIR, thumbFileName));
        const categoryId = existingCatIds.has(String(rawGift.categoryId))
          ? String(rawGift.categoryId)
          : lib.categories[0]?.id ?? 'other-gifts';

        const stat = fs.statSync(videoPath);
        const duration =
          typeof rawGift.duration === 'number' &&
          Number.isFinite(rawGift.duration) &&
          rawGift.duration >= 0
            ? Number(rawGift.duration.toFixed(2))
            : 0;

        const now = new Date().toISOString();
        lib.gifts.push({
          id,
          name: sanitizeDisplayName(rawGift.name, id),
          categoryId,
          format: 'mp4',
          size: stat.size,
          duration,
          featured: Boolean(rawGift.featured),
          width: typeof rawGift.width === 'number' ? rawGift.width : undefined,
          height: typeof rawGift.height === 'number' ? rawGift.height : undefined,
          videoFileName,
          thumbnailFileName: hasThumb ? thumbFileName : null,
          videoUrl: `/api/media/videos/${videoFileName}`,
          thumbnailUrl: hasThumb ? `/api/media/thumbnails/${thumbFileName}` : null,
          createdAt: typeof rawGift.createdAt === 'string' ? rawGift.createdAt : now,
          updatedAt: now,
          merged: false,
          mergedAt: null,
          mergedFilePath: null,
        });
        existingGiftIds.add(id);
        importedGifts += 1;
      }
    }

    if (
      typeof body.nextSequence === 'number' &&
      Number.isFinite(body.nextSequence) &&
      body.nextSequence > lib.nextSequence
    ) {
      lib.nextSequence = Math.floor(body.nextSequence);
    }

    saveLibrary(lib);
    res.json({
      message:
        `تم الاستيراد: ${importedCategories} تصنيف و ${importedGifts} هدية` +
        (skippedDuplicates > 0 ? ` (تم تخطي ${skippedDuplicates} مكرر)` : ''),
      importedCategories,
      importedGifts,
      skippedDuplicates,
    });
  });

  app.use(
    (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({error: 'حجم الملف يتجاوز الحد المسموح به (150 ميجابايت)'});
          return;
        }
        res.status(400).json({error: `خطأ في رفع الملف: ${err.message}`});
        return;
      }
      if (err) {
        console.error('Server error:', err);
        res.status(500).json({error: 'حدث خطأ داخلي في الخادم'});
        return;
      }
      next();
    },
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({error: 'نقطة النهاية غير موجودة'});
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use('/assets', express.static(path.resolve(distDir, 'assets'), {maxAge: '365d', immutable: true}));
    app.use(express.static(distDir, {maxAge: '1h'}));
    app.use('/assets', (_req, res) => {
      res.status(404).json({error: 'الملف غير موجود'});
    });
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AHMED GIFT LIBRARY server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
