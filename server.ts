import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import {fileURLToPath} from 'url';
import {createServer as createViteServer} from 'vite';
import type {Category, Gift, MergedGiftEntry} from './src/types/gift.ts';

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
const PUBLIC_MANIFEST_PATH = path.resolve(PUBLIC_DIR, 'gifts-manifest.json');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const DIST_GIFTS_DIR = path.resolve(DIST_DIR, 'gifts');
const DIST_THUMBS_DIR = path.resolve(DIST_DIR, 'thumbnails');
const SRC_DATA_DIR = path.resolve(ROOT_DIR, 'src', 'data');
const SRC_MANIFEST_PATH = path.resolve(SRC_DATA_DIR, 'gifts.json');
const SRC_EMBEDDED_TS_PATH = path.resolve(SRC_DATA_DIR, 'embeddedGifts.ts');
const SRC_ASSETS_GIFTS_DIR = path.resolve(ROOT_DIR, 'src', 'assets', 'gifts');
const SRC_ASSETS_THUMBS_DIR = path.resolve(ROOT_DIR, 'src', 'assets', 'thumbnails');

const GIFT_ID_REGEX = /^GIFT_\d{6,}$/;
const SAFE_MEDIA_REGEX = /^[A-Za-z0-9_-]+\.(mp4|jpg|jpeg|png|webp)$/;
const SAFE_CATEGORY_ID_REGEX = /^[a-z0-9-]{2,64}$/;

interface StoredLibrary {
  nextSequence: number;
  categories: Category[];
  gifts: Gift[];
}

const DEFAULT_CATEGORIES: Omit<Category, 'createdAt'>[] = [
  {id: 'animated-gifts', name: 'الهدايا المتحركة', nameEn: 'Animated Gifts', isDefault: true},
  {id: 'cars', name: 'السيارات', nameEn: 'Cars', isDefault: true},
  {id: 'entry-effects', name: 'تأثيرات الدخول', nameEn: 'Entry Effects', isDefault: true},
  {id: 'avatar-frames', name: 'إطارات الصور', nameEn: 'Avatar Frames', isDefault: true},
  {id: 'vip-badges', name: 'شارات VIP', nameEn: 'VIP Badges', isDefault: true},
  {id: 'level-badges', name: 'شارات المستويات', nameEn: 'Level Badges', isDefault: true},
  {id: 'chat-bubbles', name: 'فقاعات المحادثة', nameEn: 'Chat Bubbles', isDefault: true},
  {id: 'profile-effects', name: 'تأثيرات الصفحة الشخصية', nameEn: 'Profile Effects', isDefault: true},
  {id: 'name-frames', name: 'إطارات الأسماء', nameEn: 'Name Frames', isDefault: true},
  {id: 'other-gifts', name: 'هدايا أخرى', nameEn: 'More', isDefault: true},
];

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

function ensureDirectories() {
  for (const dir of [
    STORAGE_DIR,
    UPLOADS_DIR,
    THUMBNAILS_DIR,
    TMP_UPLOAD_DIR,
    PUBLIC_DIR,
    MERGED_GIFTS_DIR,
    MERGED_THUMBS_DIR,
    SRC_DATA_DIR,
    SRC_ASSETS_GIFTS_DIR,
    SRC_ASSETS_THUMBS_DIR,
  ]) {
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

function atomicWriteJson(filePath: string, data: unknown) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, {recursive: true});
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readManifest(): MergedGiftEntry[] {
  try {
    const target = fs.existsSync(PUBLIC_MANIFEST_PATH)
      ? PUBLIC_MANIFEST_PATH
      : SRC_MANIFEST_PATH;
    if (!fs.existsSync(target)) {
      atomicWriteJson(PUBLIC_MANIFEST_PATH, []);
      atomicWriteJson(SRC_MANIFEST_PATH, []);
      return [];
    }
    const raw = fs.readFileSync(target, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeEmbeddedGiftsModule(entries: MergedGiftEntry[]) {
  fs.mkdirSync(SRC_ASSETS_GIFTS_DIR, {recursive: true});
  fs.mkdirSync(SRC_ASSETS_THUMBS_DIR, {recursive: true});

  const imports: string[] = [];
  const items: string[] = [];

  for (const entry of entries) {
    if (!GIFT_ID_REGEX.test(entry.id)) continue;

    const srcAssetVideo = resolveSafePath(SRC_ASSETS_GIFTS_DIR, `${entry.id}.mp4`);
    if (!fs.existsSync(srcAssetVideo) || !isValidMp4File(srcAssetVideo)) {
      const existingVideo = findValidGiftVideo(entry.id, `${entry.id}.mp4`);
      if (existingVideo && existingVideo !== srcAssetVideo) {
        fs.copyFileSync(existingVideo, srcAssetVideo);
      }
    }

    const hasVideo = fs.existsSync(srcAssetVideo) && isValidMp4File(srcAssetVideo);
    if (!hasVideo) {
      continue;
    }

    const srcAssetThumb = resolveSafePath(SRC_ASSETS_THUMBS_DIR, `${entry.id}.jpg`);
    if (!fs.existsSync(srcAssetThumb)) {
      const existingThumb = findExistingFile(
        [MERGED_THUMBS_DIR, DIST_THUMBS_DIR, THUMBNAILS_DIR],
        `${entry.id}.jpg`,
      );
      if (existingThumb) {
        fs.copyFileSync(existingThumb, srcAssetThumb);
      }
    }

    const hasThumb = fs.existsSync(srcAssetThumb);

    const videoVar = `video_${entry.id}`;
    const thumbVar = `thumb_${entry.id}`;

    imports.push(`import ${videoVar} from '../assets/gifts/${entry.id}.mp4';`);
    if (hasThumb) {
      imports.push(`import ${thumbVar} from '../assets/thumbnails/${entry.id}.jpg';`);
    }

    const fileExpr = hasVideo ? videoVar : JSON.stringify(entry.file);
    const thumbExpr = hasThumb ? thumbVar : JSON.stringify(entry.thumbnail ?? null);

    items.push(`  {
    id: ${JSON.stringify(entry.id)},
    name: ${JSON.stringify(entry.name)},
    format: 'mp4',
    file: ${fileExpr},
    thumbnail: ${thumbExpr},
    embeddedVideoUrl: ${fileExpr},
    embeddedThumbnailUrl: ${thumbExpr},
    categoryId: ${JSON.stringify(entry.categoryId || 'animated-gifts')},
    size: ${Number(entry.size || 0)},
    duration: ${Number(entry.duration || 0)},
    featured: ${Boolean(entry.featured)},
    mergedAt: ${JSON.stringify(entry.mergedAt || '')},
  },`);
  }

  const lines = [
    '// Auto-generated by AHMED GIFT LIBRARY when gifts are merged into code.',
    "import type {MergedGiftEntry} from '../types/gift';",
    ...imports,
    '',
    'export interface EmbeddedGiftEntry extends MergedGiftEntry {',
    '  embeddedVideoUrl: string;',
    '  embeddedThumbnailUrl: string | null;',
    '}',
    '',
    'export const EMBEDDED_GIFTS: EmbeddedGiftEntry[] = [',
    ...items,
    '];',
    '',
  ];

  const tmpPath = `${SRC_EMBEDDED_TS_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, lines.join('\n'), 'utf8');
  fs.renameSync(tmpPath, SRC_EMBEDDED_TS_PATH);
}

function writeManifest(entries: MergedGiftEntry[]) {
  atomicWriteJson(PUBLIC_MANIFEST_PATH, entries);
  atomicWriteJson(SRC_MANIFEST_PATH, entries);
  writeEmbeddedGiftsModule(entries);
}

function isEmbeddedModuleInSync(entries: MergedGiftEntry[]): boolean {
  try {
    if (!fs.existsSync(SRC_EMBEDDED_TS_PATH)) return false;
    const content = fs.readFileSync(SRC_EMBEDDED_TS_PATH, 'utf8');
    if (content.includes('  }\n  {')) return false;
    for (const entry of entries) {
      if (!content.includes(`video_${entry.id}`)) {
        return false;
      }
    }
    const importedIds = Array.from(
      content.matchAll(/import video_(GIFT_\d{6,}) from/g),
    ).map((m) => m[1]);
    if (importedIds.length !== entries.length) {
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
    return {nextSequence, categories, gifts};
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
  atomicWriteJson(DB_PATH, lib);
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
  const dirs = [MERGED_GIFTS_DIR, DIST_GIFTS_DIR, SRC_ASSETS_GIFTS_DIR, UPLOADS_DIR];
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
    safeUnlink(resolveSafePath(SRC_ASSETS_GIFTS_DIR, `${giftId}.mp4`));
    safeUnlink(resolveSafePath(SRC_ASSETS_THUMBS_DIR, `${giftId}.jpg`));
    safeUnlink(resolveSafePath(DIST_GIFTS_DIR, `${giftId}.mp4`));
    safeUnlink(resolveSafePath(DIST_THUMBS_DIR, `${giftId}.jpg`));
  } catch {
    // Ignore cleanup errors
  }
}

function streamVideoFile(req: express.Request, res: express.Response, filePath: string) {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(Number.parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Content-Length', String(chunkSize));
    const stream = fs.createReadStream(filePath, {start, end});
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } else {
    res.setHeader('Content-Length', String(fileSize));
    if (req.method === 'HEAD') {
      res.status(200).end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }
}

function buildLibraryResponse(isDevMode: boolean) {
  const lib = readLibrary();
  const rawManifest = readManifest();

  // Auto-prune any manifest entries whose MP4 is missing or invalid/unplayable
  const validManifest: MergedGiftEntry[] = [];
  let manifestDirty = false;
  for (const entry of rawManifest) {
    const validVideo = findValidGiftVideo(entry.id);
    if (!validVideo) {
      manifestDirty = true;
      if (isDevMode) {
        cleanupGiftAssets(entry.id, `${entry.id}.mp4`, `${entry.id}.jpg`);
      }
      continue;
    }
    validManifest.push(entry);
  }

  const manifestById = new Map(validManifest.map((entry) => [entry.id, entry]));

  // Auto-prune any library gifts whose MP4 is missing or invalid/unplayable
  let dirty = false;
  let gifts: Gift[] = [];
  for (const gift of lib.gifts) {
    const validVideo = findValidGiftVideo(gift.id, gift.videoFileName);
    if (!validVideo) {
      dirty = true;
      if (isDevMode) {
        cleanupGiftAssets(gift.id, gift.videoFileName, gift.thumbnailFileName);
      }
      continue;
    }

    const manifestEntry = manifestById.get(gift.id);
    const hasMergedFile = Boolean(
      findExistingFile([MERGED_GIFTS_DIR, DIST_GIFTS_DIR, SRC_ASSETS_GIFTS_DIR], `${gift.id}.mp4`),
    );
    const actuallyMerged = Boolean(manifestEntry && hasMergedFile);
    const mergedFilePath = actuallyMerged ? `/gifts/${gift.id}.mp4` : null;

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

  // If storage/library.json is empty (e.g. clean published container) but baked manifest has gifts,
  // hydrate directly from gifts-manifest.json with static /gifts/ and /thumbnails/ URLs!
  if (gifts.length === 0 && validManifest.length > 0) {
    gifts = validManifest.map((entry) => {
      const hasThumb = Boolean(
        findExistingFile(
          [MERGED_THUMBS_DIR, DIST_THUMBS_DIR, SRC_ASSETS_THUMBS_DIR, THUMBNAILS_DIR],
          `${entry.id}.jpg`,
        ),
      );
      return {
        id: entry.id,
        name: entry.name,
        categoryId: entry.categoryId || 'animated-gifts',
        format: 'mp4',
        size: entry.size || 0,
        duration: entry.duration || 0,
        featured: Boolean(entry.featured),
        videoFileName: `${entry.id}.mp4`,
        thumbnailFileName: entry.thumbnail ? `${entry.id}.jpg` : null,
        videoUrl: entry.file,
        thumbnailUrl: hasThumb ? `/thumbnails/${entry.id}.jpg` : entry.thumbnail || null,
        createdAt: entry.mergedAt || new Date().toISOString(),
        updatedAt: entry.mergedAt || new Date().toISOString(),
        merged: true,
        mergedAt: entry.mergedAt || new Date().toISOString(),
        mergedFilePath: entry.file,
        videoAvailable: true,
      };
    });
  } else {
    // Prefer direct static /gifts/ and /thumbnails/ URLs whenever merged for instant playback in dev & published builds
    gifts = gifts.map((g) => {
      const hasMergedFile = Boolean(
        findExistingFile([MERGED_GIFTS_DIR, DIST_GIFTS_DIR, SRC_ASSETS_GIFTS_DIR], `${g.id}.mp4`),
      );
      const hasUploadFile = Boolean(findExistingFile([UPLOADS_DIR], g.videoFileName));
      const hasPublicThumb = Boolean(
        findExistingFile([MERGED_THUMBS_DIR, DIST_THUMBS_DIR, SRC_ASSETS_THUMBS_DIR], `${g.id}.jpg`),
      );
      const hasPrivateThumb = Boolean(
        g.thumbnailFileName && findExistingFile([THUMBNAILS_DIR], g.thumbnailFileName),
      );
      const videoUrl = hasMergedFile
        ? `/gifts/${g.id}.mp4`
        : hasUploadFile
          ? `/api/media/videos/${g.videoFileName}`
          : g.videoUrl;
      const thumbnailUrl = hasPublicThumb
        ? `/thumbnails/${g.id}.jpg`
        : hasPrivateThumb
          ? `/api/media/thumbnails/${g.thumbnailFileName}`
          : g.thumbnailUrl;

      return {
        ...g,
        videoUrl,
        thumbnailUrl,
        videoAvailable: hasMergedFile || hasUploadFile,
      };
    });
  }

  const totalSizeBytes = gifts.reduce((acc, g) => acc + (g.size || 0), 0);
  const mergedGifts = gifts.filter((g) => g.merged).length;

  return {
    isDevMode,
    nextSequence: lib.nextSequence,
    categories: lib.categories,
    gifts,
    manifest: isDevMode ? validManifest : [],
    stats: {
      totalGifts: gifts.length,
      mergedGifts,
      totalSizeBytes,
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
  const targetFileName = `${gift.id}.mp4`;
  const targetPath = resolveSafePath(MERGED_GIFTS_DIR, targetFileName);
  const existingIdx = manifest.findIndex((item) => item.id === gift.id);

  const sourcePath = findValidGiftVideo(gift.id, gift.videoFileName);
  if (!sourcePath) {
    return {status: 'missing_source'};
  }

  if (existingIdx !== -1 && fs.existsSync(targetPath) && fs.existsSync(resolveSafePath(SRC_ASSETS_GIFTS_DIR, targetFileName))) {
    return {status: 'duplicate'};
  }

  if (sourcePath !== targetPath) {
    fs.copyFileSync(sourcePath, targetPath);
  }
  const srcAssetVideoPath = resolveSafePath(SRC_ASSETS_GIFTS_DIR, targetFileName);
  if (sourcePath !== srcAssetVideoPath) {
    fs.copyFileSync(sourcePath, srcAssetVideoPath);
  }

  let mergedThumbnailUrl: string | null = null;
  const dstThumbPath = resolveSafePath(MERGED_THUMBS_DIR, `${gift.id}.jpg`);
  const srcAssetThumbPath = resolveSafePath(SRC_ASSETS_THUMBS_DIR, `${gift.id}.jpg`);
  if (fs.existsSync(dstThumbPath)) {
    mergedThumbnailUrl = `/thumbnails/${gift.id}.jpg`;
    if (!fs.existsSync(srcAssetThumbPath)) {
      fs.copyFileSync(dstThumbPath, srcAssetThumbPath);
    }
  } else if (gift.thumbnailFileName) {
    const srcThumbPath = findExistingFile(
      [THUMBNAILS_DIR, DIST_THUMBS_DIR, SRC_ASSETS_THUMBS_DIR],
      gift.thumbnailFileName,
    );
    if (srcThumbPath) {
      fs.copyFileSync(srcThumbPath, dstThumbPath);
      if (srcThumbPath !== srcAssetThumbPath) {
        fs.copyFileSync(srcThumbPath, srcAssetThumbPath);
      }
      mergedThumbnailUrl = `/thumbnails/${gift.id}.jpg`;
    }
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
    duration: gift.duration,
    featured: Boolean(gift.featured),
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
    dest: TMP_UPLOAD_DIR,
    limits: {
      fileSize: 150 * 1024 * 1024,
      files: 2,
    },
  });

  // Serve merged gifts with Range support and fallback across public/gifts, dist/gifts, and storage/uploads.
  // Never fall through to SPA index.html for missing video assets.
  app.get('/gifts/:filename', (req, res) => {
    const {filename} = req.params;
    if (!SAFE_MEDIA_REGEX.test(filename) || !filename.endsWith('.mp4')) {
      res.status(400).json({error: 'اسم ملف الفيديو غير صالح'});
      return;
    }

    const filePath = findExistingFile(
      [MERGED_GIFTS_DIR, DIST_GIFTS_DIR, SRC_ASSETS_GIFTS_DIR, UPLOADS_DIR],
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

  // Serve thumbnails with fallback across public/thumbnails, dist/thumbnails, and storage/thumbnails.
  app.get('/thumbnails/:filename', (req, res) => {
    const {filename} = req.params;
    if (!SAFE_MEDIA_REGEX.test(filename) || filename.endsWith('.mp4')) {
      res.status(400).json({error: 'اسم الصورة المصغرة غير صالح'});
      return;
    }

    const filePath = findExistingFile(
      [MERGED_THUMBS_DIR, DIST_THUMBS_DIR, SRC_ASSETS_THUMBS_DIR, THUMBNAILS_DIR],
      filename,
    );
    if (!filePath) {
      res.status(404).json({error: 'الصورة المصغرة غير موجودة'});
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=2592000');
    res.sendFile(filePath);
  });

  app.use('/thumbnails', (_req, res) => {
    res.status(404).json({error: 'الصورة المصغرة غير موجودة'});
  });

  app.get('/gifts-manifest.json', (_req, res) => {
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
    if (!filePath) {
      res.status(404).json({error: 'الصورة المصغرة غير موجودة'});
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.sendFile(filePath);
  });

  // GET full library (works in both Dev & Published, sets isDevMode accurately)
  app.get('/api/library', (req, res) => {
    const isDev = isDevEnvironment(req);
    res.json(buildLibraryResponse(isDev));
  });

  // DEV-ONLY ROUTES BELOW
  app.get('/api/manifest', requireDevMode, (_req, res) => {
    res.json({
      filePath: 'public/gifts-manifest.json',
      codePath: 'src/data/gifts.json',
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
    (req, res) => {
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
        const duration =
          Number.isFinite(parsedDuration) && parsedDuration >= 0 && parsedDuration < 36000
            ? Number(parsedDuration.toFixed(2))
            : 0;

        const parsedWidth = Number(req.body?.width);
        const parsedHeight = Number(req.body?.height);
        const width =
          Number.isFinite(parsedWidth) && parsedWidth > 0 ? Math.round(parsedWidth) : undefined;
        const height =
          Number.isFinite(parsedHeight) && parsedHeight > 0 ? Math.round(parsedHeight) : undefined;

        const featured =
          req.body?.featured === 'true' || req.body?.featured === true;

        const videoFileName = `${id}.mp4`;
        const destVideoPath = resolveSafePath(UPLOADS_DIR, videoFileName);
        fs.copyFileSync(videoFile.path, destVideoPath);
        safeUnlink(videoFile.path);

        let thumbnailFileName: string | null = null;
        if (thumbFile) {
          if (isValidImageFile(thumbFile.path)) {
            thumbnailFileName = `${id}.jpg`;
            const destThumbPath = resolveSafePath(THUMBNAILS_DIR, thumbnailFileName);
            fs.copyFileSync(thumbFile.path, destThumbPath);
          }
          safeUnlink(thumbFile.path);
        }

        const now = new Date().toISOString();
        const gift: Gift = {
          id,
          name,
          categoryId,
          format: 'mp4',
          size: videoFile.size,
          duration,
          width,
          height,
          featured,
          videoFileName,
          thumbnailFileName,
          videoUrl: `/api/media/videos/${videoFileName}`,
          thumbnailUrl: thumbnailFileName ? `/api/media/thumbnails/${thumbnailFileName}` : null,
          createdAt: now,
          updatedAt: now,
          merged: false,
          mergedAt: null,
          mergedFilePath: null,
        };

        lib.gifts.unshift(gift);
        saveLibrary(lib);

        res.status(201).json({
          message: `تم رفع الهدية بنجاح برقم ${id}`,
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
        const destUploadPath = resolveSafePath(UPLOADS_DIR, videoFileName);
        const destMergedPath = resolveSafePath(MERGED_GIFTS_DIR, videoFileName);
        const destAssetPath = resolveSafePath(SRC_ASSETS_GIFTS_DIR, videoFileName);

        fs.copyFileSync(videoFile.path, destUploadPath);
        fs.copyFileSync(videoFile.path, destMergedPath);
        fs.copyFileSync(videoFile.path, destAssetPath);
        safeUnlink(videoFile.path);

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
        const publicThumbExists = Boolean(
          findExistingFile([MERGED_THUMBS_DIR, DIST_THUMBS_DIR], `${gift.id}.jpg`),
        );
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
      safeUnlink(resolveSafePath(SRC_ASSETS_GIFTS_DIR, `${removed.id}.mp4`));
      safeUnlink(resolveSafePath(SRC_ASSETS_THUMBS_DIR, `${removed.id}.jpg`));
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
    clearDirectoryFiles(SRC_ASSETS_GIFTS_DIR);
    clearDirectoryFiles(SRC_ASSETS_THUMBS_DIR);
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
      safeUnlink(resolveSafePath(MERGED_GIFTS_DIR, `${gift.id}.mp4`));
      safeUnlink(resolveSafePath(SRC_ASSETS_GIFTS_DIR, `${gift.id}.mp4`));
      safeUnlink(resolveSafePath(SRC_ASSETS_THUMBS_DIR, `${gift.id}.jpg`));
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
    app.use(express.static(distDir));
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
