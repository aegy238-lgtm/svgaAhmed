import {spawn, spawnSync} from 'child_process';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import os from 'os';
import path from 'path';
import {Readable} from 'stream';
import {fileURLToPath} from 'url';
import {createServer as createViteServer} from 'vite';
import zlib from 'zlib';
import {optimizeMp4WithQualityGuard, probeMp4} from './server/videoOptimizer.ts';
import {
  convertStudioEffect,
  probeMediaFile,
  type StudioTargetFormat,
} from './server/studioConverter.ts';
import {
  areEmbeddedShardsInSync,
  getGiftShardsSummary,
  parseShardedEmbeddedGiftsFromDisk,
  writeShardedGiftManifestFiles,
} from './server/giftShards.ts';
import {ActivationStore, ADMIN_EMAIL} from './server/activationStore.ts';
import {DEFAULT_CATEGORIES_BASE as DEFAULT_CATEGORIES} from './src/data/defaultCategories.ts';
import type {
  Category,
  Gift,
  GiftFormat,
  MediaConfig,
  MergedGiftEntry,
  ResourceFolderLink,
} from './src/types/gift.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT_DIR = __dirname;
const STORAGE_DIR = path.resolve(ROOT_DIR, 'storage');
const UPLOADS_DIR = path.resolve(STORAGE_DIR, 'uploads');
const TMP_UPLOAD_DIR = path.resolve(STORAGE_DIR, 'tmp');
const COVERS_DIR = path.resolve(STORAGE_DIR, 'covers');
const DB_PATH = path.resolve(STORAGE_DIR, 'library.json');
const HAS_FFMPEG = (() => {
  try {
    return spawnSync('ffmpeg', ['-version'], {stdio: 'ignore'}).status === 0;
  } catch {
    return false;
  }
})();

const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');
const PUBLIC_COVERS_DIR = path.resolve(PUBLIC_DIR, 'covers');
const MERGED_GIFTS_DIR = path.resolve(PUBLIC_DIR, 'gifts');
const PUBLIC_MANIFEST_PATH = path.resolve(PUBLIC_DIR, 'gifts-manifest.json');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const DIST_COVERS_DIR = path.resolve(DIST_DIR, 'covers');
const DIST_GIFTS_DIR = path.resolve(DIST_DIR, 'gifts');
const SRC_DATA_DIR = path.resolve(ROOT_DIR, 'src', 'data');
const SRC_EMBEDDED_TS_PATH = path.resolve(SRC_DATA_DIR, 'embeddedGifts.ts');
const SRC_GIFTS_JSON_PATH = path.resolve(SRC_DATA_DIR, 'gifts.json');
const SRC_MEDIA_CONFIG_PATH = path.resolve(SRC_DATA_DIR, 'mediaConfig.json');
const SRC_FOLDERS_PATH = path.resolve(SRC_DATA_DIR, 'folders.json');

const GIFT_ID_REGEX = /^GIFT_\d{6,}$/;
const SAFE_MEDIA_REGEX = /^[A-Za-z0-9_-]+\.mp4$/;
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

const activationStore = new ActivationStore(STORAGE_DIR);

function requireDevMode(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
) {
  if (isDevEnvironment(req)) {
    next();
    return;
  }
  const authHeader = req.headers.authorization;
  const bearer =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : undefined;
  const queryToken = typeof req.query?.adminToken === 'string' ? req.query.adminToken : undefined;
  if (activationStore.verifyAdminToken(bearer || queryToken)) {
    next();
    return;
  }
  res.status(403).json({
    error: 'لوحة التحكم متاحة فقط لحساب المدير أو الأدمن المعيّن',
  });
}

function sanitizeCoverTime(input: unknown): number | undefined {
  if (input === null || input === undefined || input === '') return undefined;
  const num = Number(input);
  if (!Number.isFinite(num) || num <= 0 || num >= 36000) return undefined;
  return Number(num.toFixed(2));
}

function ensureDirectories() {
  if (process.env.NODE_ENV === 'production' || process.env.FORCE_PUBLISHED_MODE === 'true') {
    return;
  }
  for (const dir of [STORAGE_DIR, PUBLIC_DIR, SRC_DATA_DIR]) {
    try {
      fs.mkdirSync(dir, {recursive: true});
    } catch {
      // Ignore directory creation errors on restricted filesystems
    }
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

function readJsonManifestArray(filePath: string): MergedGiftEntry[] | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (item): item is MergedGiftEntry =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            GIFT_ID_REGEX.test(item.id),
        ),
    );
  } catch {
    return null;
  }
}

function parseEmbeddedGiftsFromDisk(): MergedGiftEntry[] {
  return parseShardedEmbeddedGiftsFromDisk(ROOT_DIR);
}

let cachedBakedManifest: MergedGiftEntry[] | null = null;

function getBakedManifestFallback(): MergedGiftEntry[] {
  if (cachedBakedManifest !== null) return cachedBakedManifest;
  const fromShards = parseShardedEmbeddedGiftsFromDisk(ROOT_DIR);
  if (fromShards.length > 0) {
    cachedBakedManifest = fromShards;
    return cachedBakedManifest;
  }
  const fromSrcJson = readJsonManifestArray(SRC_GIFTS_JSON_PATH);
  if (fromSrcJson && fromSrcJson.length > 0) {
    cachedBakedManifest = fromSrcJson;
    return cachedBakedManifest;
  }
  const fromPublicJson = readJsonManifestArray(PUBLIC_MANIFEST_PATH);
  cachedBakedManifest = fromPublicJson ?? [];
  return cachedBakedManifest;
}

// Warm startup manifest cache once before serving requests
getBakedManifestFallback();

function canWriteDiskState(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.FORCE_PUBLISHED_MODE !== 'true';
}

function tryAtomicWriteJson(filePath: string, data: unknown, pretty = true) {
  if (!canWriteDiskState()) return;
  try {
    atomicWriteJson(filePath, data, pretty);
  } catch {
    // Ignore write errors on read-only environments
  }
}

function readManifest(): MergedGiftEntry[] {
  const publicEntries = readJsonManifestArray(PUBLIC_MANIFEST_PATH);
  const srcJsonEntries = readJsonManifestArray(SRC_GIFTS_JSON_PATH);
  const shardEntries = parseEmbeddedGiftsFromDisk();

  // If public/gifts-manifest.json is missing or empty, recover from src/data/gifts.json, sharded parts, or baked fallback
  if (!publicEntries || publicEntries.length === 0) {
    const recovered =
      srcJsonEntries && srcJsonEntries.length > 0
        ? srcJsonEntries
        : shardEntries.length > 0
          ? shardEntries
          : publicEntries === null && srcJsonEntries === null
            ? getBakedManifestFallback()
            : [];
    if (recovered.length > 0) {
      tryAtomicWriteJson(PUBLIC_MANIFEST_PATH, recovered, false);
      return recovered;
    }
    if (publicEntries === null) {
      tryAtomicWriteJson(PUBLIC_MANIFEST_PATH, []);
    }
    return [];
  }

  // Reconcile missing entries if src/data/gifts.json or sharded parts hold newer uploads from a partial import
  const merged = [...publicEntries];
  const seen = new Set(merged.map((e) => e.id));
  let changed = false;

  if (srcJsonEntries && srcJsonEntries.length > merged.length) {
    for (const entry of srcJsonEntries) {
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        merged.push(entry);
        changed = true;
      }
    }
  }

  if (shardEntries.length > merged.length) {
    for (const entry of shardEntries) {
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        merged.push(entry);
        changed = true;
      }
    }
  }

  if (changed) {
    tryAtomicWriteJson(PUBLIC_MANIFEST_PATH, merged, false);
  }
  return merged;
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

function inferGiftFormatServer(fileOrUrl?: string | null, explicitFormat?: string | null): GiftFormat {
  const clean = (fileOrUrl || '').split(/[?#]/)[0].trim().toLowerCase();
  if (clean.endsWith('.svga')) return 'svga';
  if (clean.endsWith('.webp')) return 'webp';
  if (clean.endsWith('.png')) return 'png';
  if (clean.endsWith('.mp4')) return 'mp4';
  const exp = (explicitFormat || '').trim().toLowerCase();
  if (exp === 'svga' || exp === 'webp' || exp === 'png' || exp === 'mp4') return exp;
  return 'mp4';
}

function getFormatMimeServer(format: GiftFormat): string {
  switch (format) {
    case 'svga':
      return 'application/octet-stream';
    case 'webp':
      return 'image/webp';
    case 'png':
      return 'image/png';
    default:
      return 'video/mp4';
  }
}

function parseSvgaMovieParams(inflated: Buffer): {width: number; height: number; duration: number} {
  let offset = 0;
  const readVarint = (): number => {
    let result = 0;
    let shift = 0;
    while (offset < inflated.length) {
      const byte = inflated[offset++];
      result |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return result >>> 0;
      shift += 7;
      if (shift > 35) break;
    }
    return result >>> 0;
  };
  const skipField = (wireType: number) => {
    if (wireType === 0) {
      readVarint();
    } else if (wireType === 1) {
      offset += 8;
    } else if (wireType === 2) {
      const len = readVarint();
      offset += len;
    } else if (wireType === 5) {
      offset += 4;
    } else {
      offset = inflated.length;
    }
  };

  while (offset < inflated.length) {
    const tag = readVarint();
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x7;
    if (fieldNumber === 2 && wireType === 2) {
      const len = readVarint();
      const end = Math.min(offset + len, inflated.length);
      let viewBoxWidth = 0;
      let viewBoxHeight = 0;
      let fps = 20;
      let frames = 0;
      while (offset < end) {
        const subTag = readVarint();
        const subField = subTag >>> 3;
        const subWire = subTag & 0x7;
        if (subField === 1 && subWire === 5 && offset + 4 <= end) {
          viewBoxWidth = inflated.readFloatLE(offset);
          offset += 4;
        } else if (subField === 2 && subWire === 5 && offset + 4 <= end) {
          viewBoxHeight = inflated.readFloatLE(offset);
          offset += 4;
        } else if (subField === 3 && subWire === 0) {
          fps = readVarint();
        } else if (subField === 4 && subWire === 0) {
          frames = readVarint();
        } else {
          skipField(subWire);
        }
      }
      const duration = fps > 0 && frames > 0 ? Number((frames / fps).toFixed(2)) : 0;
      return {
        width: Number.isFinite(viewBoxWidth) && viewBoxWidth > 0 ? Math.round(viewBoxWidth) : 0,
        height: Number.isFinite(viewBoxHeight) && viewBoxHeight > 0 ? Math.round(viewBoxHeight) : 0,
        duration,
      };
    } else {
      skipField(wireType);
    }
  }
  return {width: 0, height: 0, duration: 0};
}

async function probeSvgaRemote(url: string): Promise<{size: number; width: number; height: number; duration: number}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: {'User-Agent': 'Mozilla/5.0'},
      signal: controller.signal,
    });
    if (!res.ok) return {size: 0, width: 0, height: 0, duration: 0};
    const buf = Buffer.from(await res.arrayBuffer());
    const size = buf.length;
    try {
      const inflated = zlib.inflateSync(buf);
      const parsed = parseSvgaMovieParams(inflated);
      return {size, ...parsed};
    } catch {
      return {size, width: 0, height: 0, duration: 0};
    }
  } catch {
    return {size: 0, width: 0, height: 0, duration: 0};
  } finally {
    clearTimeout(timer);
  }
}

function writeEmbeddedGiftsModule(entries: MergedGiftEntry[]) {
  writeShardedGiftManifestFiles({
    rootDir: ROOT_DIR,
    entries,
    filterLocalEntry: (entry) => {
      const existingVideo = findValidGiftVideo(entry.id, `${entry.id}.mp4`);
      if (!existingVideo) return false;
      const publicVideoPath = resolveSafePath(MERGED_GIFTS_DIR, `${entry.id}.mp4`);
      if (!fs.existsSync(publicVideoPath) && existingVideo !== publicVideoPath) {
        fs.mkdirSync(MERGED_GIFTS_DIR, {recursive: true});
        fs.copyFileSync(existingVideo, publicVideoPath);
      }
      return true;
    },
  });
}

function writeManifest(entries: MergedGiftEntry[]) {
  atomicWriteJson(PUBLIC_MANIFEST_PATH, entries, false);
  atomicWriteJson(SRC_GIFTS_JSON_PATH, entries, false);
  writeEmbeddedGiftsModule(entries);
}

function isSrcGiftsJsonInSync(entries: MergedGiftEntry[]): boolean {
  const srcEntries = readJsonManifestArray(SRC_GIFTS_JSON_PATH);
  if (!srcEntries || srcEntries.length !== entries.length) return false;
  if (entries.length === 0) return true;
  return (
    srcEntries[0]?.id === entries[0]?.id &&
    srcEntries[srcEntries.length - 1]?.id === entries[entries.length - 1]?.id
  );
}

function isEmbeddedModuleInSync(entries: MergedGiftEntry[]): boolean {
  return areEmbeddedShardsInSync(ROOT_DIR, entries);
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
    tryAtomicWriteJson(DB_PATH, initial);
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

function cleanupGiftAssets(giftId: string, videoFileName?: string) {
  try {
    if (videoFileName) {
      safeUnlink(resolveSafePath(UPLOADS_DIR, videoFileName));
    }
    safeUnlink(resolveSafePath(UPLOADS_DIR, `${giftId}.mp4`));
    safeUnlink(resolveSafePath(MERGED_GIFTS_DIR, `${giftId}.mp4`));
    safeUnlink(resolveSafePath(DIST_GIFTS_DIR, `${giftId}.mp4`));
  } catch {
    // Ignore cleanup errors
  }
}

function streamVideoFile(_req: express.Request, res: express.Response, filePath: string) {
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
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

  // Auto-prune any manifest entries whose local MP4 is missing/invalid and strip stale thumbnail refs
  const validManifest: MergedGiftEntry[] = [];
  let manifestDirty = false;
  for (const entry of rawManifest) {
    const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file);
    if (!isExternal) {
      const validVideo = findValidGiftVideo(entry.id);
      if (!validVideo) {
        manifestDirty = true;
        if (isDevMode) {
          cleanupGiftAssets(entry.id, `${entry.id}.mp4`);
        }
        continue;
      }
    }
    if (entry.thumbnail !== null) {
      manifestDirty = true;
      validManifest.push({...entry, thumbnail: null});
    } else {
      validManifest.push(entry);
    }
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
          cleanupGiftAssets(gift.id, gift.videoFileName);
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

    const inferredFormat = inferGiftFormatServer(
      gift.externalVideoUrl || gift.videoUrl || manifestEntry?.file,
      gift.format || manifestEntry?.format,
    );

    if (
      gift.merged !== actuallyMerged ||
      gift.mergedFilePath !== mergedFilePath ||
      gift.thumbnailUrl !== null ||
      gift.thumbnailFileName !== null ||
      gift.format !== inferredFormat
    ) {
      dirty = true;
      gifts.push({
        ...gift,
        format: inferredFormat,
        thumbnailFileName: null,
        thumbnailUrl: null,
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

  function manifestEntryToGift(entry: MergedGiftEntry, now: string): Gift {
    const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file);
    const format = inferGiftFormatServer(entry.file, entry.format);
    const localPath = `/gifts/${entry.id}.mp4`;
    const videoUrl = isExternal ? entry.file : resolveWithCdn(localPath, cdnBaseUrl) || localPath;
    const fallbackVideoUrl = !isExternal && videoUrl !== localPath ? localPath : undefined;
    const stamp = entry.mergedAt || now;
    return {
      id: entry.id,
      name: entry.name,
      categoryId: entry.categoryId || 'animated-gifts',
      format,
      size: entry.size || 0,
      originalSize: entry.originalSize || entry.size || 0,
      optimized: Boolean(entry.optimized),
      savedPercent: entry.savedPercent || 0,
      duration: entry.duration || 0,
      coverTime: entry.coverTime,
      width: entry.width,
      height: entry.height,
      featured: Boolean(entry.featured),
      sourceType: isExternal ? 'external' : 'local',
      externalVideoUrl: isExternal ? entry.file : null,
      videoFileName: `${entry.id}.${format}`,
      thumbnailFileName: null,
      videoUrl,
      fallbackVideoUrl,
      thumbnailUrl: null,
      createdAt: stamp,
      updatedAt: stamp,
      merged: true,
      mergedAt: stamp,
      mergedFilePath: isExternal ? entry.file : localPath,
      videoAvailable: true,
    };
  }

  // Hydrate any manifest entries missing from storage/library.json (e.g. fresh or partial cross-account import)
  const existingGiftIds = new Set(gifts.map((g) => g.id));
  const missingFromLib = validManifest.filter((entry) => !existingGiftIds.has(entry.id));
  if (missingFromLib.length > 0) {
    const now = new Date().toISOString();
    const hydrated = [...missingFromLib]
      .reverse()
      .map((entry) => manifestEntryToGift(entry, now));
    gifts = [...hydrated, ...gifts];
    dirty = true;
    const maxSeq = gifts.reduce((acc, g) => {
      const n = Number(g.id.replace('GIFT_', ''));
      return Number.isFinite(n) && n > acc ? n : acc;
    }, 0);
    if (maxSeq >= lib.nextSequence) {
      lib.nextSequence = maxSeq + 1;
    }
  }

  if (dirty && isDevMode) {
    lib.gifts = gifts;
    saveLibrary(lib);
  }

  if (
    isDevMode &&
    (manifestDirty || !isSrcGiftsJsonInSync(validManifest) || !isEmbeddedModuleInSync(validManifest))
  ) {
    writeManifest(validManifest);
  }

  // Return direct MP4 video URLs so videos stream directly in all deployments (Node server & static builds)
  if (gifts.length > 0) {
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

        return {
          ...g,
          sourceType: 'external',
          externalVideoUrl: directUrl,
          videoUrl: directUrl,
          fallbackVideoUrl: undefined,
          mergedFilePath: g.merged ? directUrl : null,
          coverTime: g.coverTime ?? manifestEntry?.coverTime,
          thumbnailFileName: null,
          thumbnailUrl: null,
          videoAvailable: true,
        };
      }

      const manifestEntry = manifestById.get(g.id);
      const hasMergedFile = Boolean(findExistingFile([MERGED_GIFTS_DIR, DIST_GIFTS_DIR], `${g.id}.mp4`));
      const hasUploadFile = Boolean(findExistingFile([UPLOADS_DIR], g.videoFileName));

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
        coverTime: g.coverTime ?? manifestEntry?.coverTime,
        thumbnailFileName: null,
        thumbnailUrl: null,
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
    const now = new Date().toISOString();
    const format = inferGiftFormatServer(extUrl, gift.format);
    const entry: MergedGiftEntry = {
      id: gift.id,
      name: gift.name,
      format,
      file: extUrl,
      thumbnail: null,
      categoryId: gift.categoryId,
      size: gift.size,
      originalSize: gift.originalSize,
      optimized: gift.optimized,
      savedPercent: gift.savedPercent,
      duration: gift.duration,
      coverTime: gift.coverTime,
      width: gift.width,
      height: gift.height,
      featured: Boolean(gift.featured),
      sourceType: 'external',
      mergedAt: now,
    };
    if (existingIdx !== -1) manifest[existingIdx] = entry;
    else manifest.push(entry);
    gift.thumbnailFileName = null;
    gift.thumbnailUrl = null;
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

  const now = new Date().toISOString();
  const entry: MergedGiftEntry = {
    id: gift.id,
    name: gift.name,
    format: 'mp4',
    file: `/gifts/${targetFileName}`,
    thumbnail: null,
    categoryId: gift.categoryId,
    size: gift.size,
    originalSize: gift.originalSize || gift.size,
    optimized: Boolean(gift.optimized),
    savedPercent: gift.savedPercent || 0,
    duration: gift.duration,
    coverTime: gift.coverTime,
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
  gift.thumbnailFileName = null;
  gift.thumbnailUrl = null;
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
  app.set('trust proxy', 1);
  const httpServer = http.createServer(app);
  app.use(express.json({limit: '10mb'}));

  const LICENSE_COOKIE_NAME = 'ahmed_studio_license';

  function parseCookies(req: express.Request): Record<string, string> {
    const raw = req.headers.cookie;
    if (!raw) return {};
    const out: Record<string, string> = {};
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (!k) continue;
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
    return out;
  }

  function isHttpsRequest(req: express.Request): boolean {
    if (req.secure) return true;
    const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    return proto.includes('https');
  }

  function setLicenseCookie(res: express.Response, req: express.Request, token: string) {
    const isHttps = isHttpsRequest(req);
    const attrs = [
      `${LICENSE_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      'Max-Age=315360000',
      'HttpOnly',
      isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ];
    if (isHttps) {
      attrs.push('Secure', 'Partitioned');
    }
    res.setHeader('Set-Cookie', attrs.join('; '));
  }

  function clearLicenseCookie(res: express.Response, req: express.Request) {
    const isHttps = isHttpsRequest(req);
    const attrs = [
      `${LICENSE_COOKIE_NAME}=`,
      'Path=/',
      'Max-Age=0',
      'HttpOnly',
      isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ];
    if (isHttps) {
      attrs.push('Secure', 'Partitioned');
    }
    res.setHeader('Set-Cookie', attrs.join('; '));
  }

  function verifySameOriginMutation(req: express.Request): boolean {
    if (req.headers['x-requested-with']) return true;
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
    const origin = String(req.headers.origin || '').toLowerCase();
    if (!origin) return true;
    try {
      const parsed = new URL(origin);
      return parsed.host.toLowerCase() === host;
    } catch {
      return false;
    }
  }

  function extractBearerToken(req: express.Request): string | null {
    const auth = String(req.headers.authorization || '').trim();
    if (auth.toLowerCase().startsWith('bearer ')) {
      return auth.slice(7).trim();
    }
    return null;
  }

  function resolveStudioLicenseFromReq(req: express.Request) {
    const bearer = extractBearerToken(req);
    if (bearer) {
      const parsed = activationStore.verifyLicenseToken(bearer);
      if (parsed) return {token: bearer, payload: parsed};
    }
    const cookies = parseCookies(req);
    const cookieToken = cookies[LICENSE_COOKIE_NAME];
    if (cookieToken) {
      const parsed = activationStore.verifyLicenseToken(cookieToken);
      if (parsed) return {token: cookieToken, payload: parsed};
    }
    return null;
  }

  async function resolveStudioLicenseFromReqAsync(req: express.Request) {
    const syncLic = resolveStudioLicenseFromReq(req);
    if (syncLic) return syncLic;

    const bearer = extractBearerToken(req);
    if (bearer && bearer.toLowerCase().startsWith('firestore:')) {
      const candidateCode = activationStore.normalizeCode(bearer.slice('firestore:'.length));
      if (candidateCode) {
        const fsCode = await activationStore.lookupCodeInFirestore(candidateCode);
        if (fsCode && !fsCode.revoked) {
          const isPermanent = fsCode.plan !== 'monthly';
          const expired =
            !isPermanent &&
            Boolean(fsCode.expiresAt) &&
            new Date(fsCode.expiresAt!).getTime() <= Date.now();
          if (!expired) {
            return {
              token: bearer,
              payload: {
                lid: fsCode.id,
                code: fsCode.code,
                plan: fsCode.plan,
                permanent: isPermanent,
                iat: Date.now(),
                exp: isPermanent
                  ? null
                  : fsCode.expiresAt
                    ? new Date(fsCode.expiresAt).getTime()
                    : null,
              },
            };
          }
        }
      }
    }

    const fbIdToken = String(req.headers['x-firebase-id-token'] || '').trim();
    if (fbIdToken.length >= 40) {
      const adminCheck = await activationStore.verifyFirebaseAdminIdToken(fbIdToken);
      if (adminCheck.ok) {
        return {
          token: 'firebase-admin',
          payload: {
            lid: `ADM_${adminCheck.uid || 'ADMIN'}`,
            code: 'ADMIN',
            plan: 'permanent' as const,
            permanent: true,
            iat: Date.now(),
            exp: null,
          },
        };
      }

      const userCheck = await activationStore.verifyFirebaseUserToken(fbIdToken);
      if (userCheck.ok && userCheck.uid) {
        const sub = await activationStore.lookupUserSubscriptionInFirestore(
          userCheck.uid,
          fbIdToken,
        );
        if (sub?.activeCode) {
          const fsCode = await activationStore.lookupCodeInFirestore(sub.activeCode);
          if (!fsCode || !fsCode.revoked) {
            const isPermanent = (fsCode?.plan || sub.plan) !== 'monthly';
            const expStr = fsCode?.expiresAt ?? sub.expiresAt ?? null;
            const expired =
              !isPermanent && Boolean(expStr) && new Date(expStr!).getTime() <= Date.now();
            if (!expired) {
              return {
                token: `firestore:${sub.activeCode}`,
                payload: {
                  lid: `USR_${userCheck.uid}`,
                  code: sub.activeCode,
                  plan: (isPermanent ? 'permanent' : 'monthly') as 'permanent' | 'monthly',
                  permanent: isPermanent,
                  iat: Date.now(),
                  exp: isPermanent ? null : expStr ? new Date(expStr).getTime() : null,
                },
              };
            }
          }
        }
      }
    }

    return null;
  }

  async function requireStudioLicense(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({error: 'طلب غير مصرح به'});
      return;
    }
    try {
      const lic = await resolveStudioLicenseFromReqAsync(req);
      if (!lic) {
        res.status(403).json({
          error: 'يتطلب تحويل وتصدير الملفات تفعيل الحساب بكود تفعيل صالح',
          codeRequired: true,
        });
        return;
      }
      next();
    } catch {
      res.status(403).json({
        error: 'يتطلب تحويل وتصدير الملفات تفعيل الحساب بكود تفعيل صالح',
        codeRequired: true,
      });
    }
  }

  function requireStudioAdmin(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) {
    const bearer = extractBearerToken(req);
    if (!activationStore.verifyAdminToken(bearer)) {
      res.status(401).json({error: 'يرجى تسجيل الدخول لإدارة أكواد التفعيل'});
      return;
    }
    next();
  }

  function maskCode(code: string): string {
    const parts = code.split('-');
    if (parts.length < 4) return 'AE-****';
    return `${parts[0]}-${parts[1]}-****-${parts[parts.length - 1]}`;
  }

  const staticCoverOpts = {
    maxAge: '365d',
    immutable: true,
    setHeaders: (res: express.Response) => {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  };
  app.use('/covers', express.static(PUBLIC_COVERS_DIR, staticCoverOpts));
  app.use('/covers', express.static(DIST_COVERS_DIR, staticCoverOpts));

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

  const STREAM_URL_CACHE = new Map<string, {url: string; cachedAt: number}>();
  const STREAM_HEAD_CHUNK_BYTES = 262144; // 256 KB head cache per gift for instant start & covers
  const STREAM_HEAD_CACHE = new Map<string, {totalSize: number; chunk: Buffer}>();
  const MAX_HEAD_CACHE_ENTRIES = 240;

  interface CachedLibraryHttpPayload {
    stamp: string;
    json: string;
    gzipped: Buffer;
    etag: string;
  }
  const LIBRARY_HTTP_CACHE: Record<'dev' | 'pub', CachedLibraryHttpPayload | null> = {
    dev: null,
    pub: null,
  };

  function getLibraryMtimeStamp(): string {
    const files = [DB_PATH, PUBLIC_MANIFEST_PATH, SRC_FOLDERS_PATH, SRC_MEDIA_CONFIG_PATH];
    return files
      .map((fp) => {
        try {
          return String(Math.floor(fs.statSync(fp).mtimeMs));
        } catch {
          return '0';
        }
      })
      .join(':');
  }

  function getCachedLibraryHttpPayload(isDev: boolean): CachedLibraryHttpPayload {
    const bucket = isDev ? 'dev' : 'pub';
    const stamp = getLibraryMtimeStamp();
    const existing = LIBRARY_HTTP_CACHE[bucket];
    if (existing && existing.stamp === stamp) {
      return existing;
    }
    const payload = buildLibraryResponse(isDev);
    const json = JSON.stringify(payload);
    const gzipped = zlib.gzipSync(json, {level: 6});
    const etag = `W/"${crypto.createHash('sha1').update(json).digest('hex').slice(0, 16)}"`;
    const next: CachedLibraryHttpPayload = {stamp, json, gzipped, etag};
    LIBRARY_HTTP_CACHE[bucket] = next;
    return next;
  }

  function resolveGiftExternalStreamUrl(id: string): string | null {
    const cached = STREAM_URL_CACHE.get(id);
    if (cached && Date.now() - cached.cachedAt < 30000) {
      return cached.url;
    }

    const baked = getBakedManifestFallback().find((m) => m.id === id);
    if (baked?.file && /^https?:\/\//i.test(baked.file)) {
      STREAM_URL_CACHE.set(id, {url: baked.file, cachedAt: Date.now()});
      return baked.file;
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

    if (candidateUrl) {
      STREAM_URL_CACHE.set(id, {url: candidateUrl, cachedAt: Date.now()});
    }
    return candidateUrl;
  }

  function rememberHeadChunk(id: string, totalSize: number, chunk: Buffer) {
    if (chunk.length === 0 || totalSize <= 0) return;
    if (STREAM_HEAD_CACHE.has(id)) {
      STREAM_HEAD_CACHE.delete(id);
    }
    STREAM_HEAD_CACHE.set(id, {totalSize, chunk});
    while (STREAM_HEAD_CACHE.size > MAX_HEAD_CACHE_ENTRIES) {
      const oldestKey = STREAM_HEAD_CACHE.keys().next().value;
      if (!oldestKey) break;
      STREAM_HEAD_CACHE.delete(oldestKey);
    }
  }

  const COVER_RAM_CACHE = new Map<string, Buffer>();
  const MAX_COVER_RAM_ENTRIES = 400;
  const INFLIGHT_COVERS = new Map<string, Promise<Buffer | null>>();
  let activeFfmpegCovers = 0;
  const ffmpegWaiters: Array<() => void> = [];

  function runWithFfmpegSlot<T>(task: () => Promise<T>): Promise<T> {
    const acquire = () =>
      new Promise<void>((resolve) => {
        if (activeFfmpegCovers < 4) {
          activeFfmpegCovers += 1;
          resolve();
        } else {
          ffmpegWaiters.push(() => {
            activeFfmpegCovers += 1;
            resolve();
          });
        }
      });

    return acquire().then(async () => {
      try {
        return await task();
      } finally {
        activeFfmpegCovers = Math.max(0, activeFfmpegCovers - 1);
        const next = ffmpegWaiters.shift();
        if (next) next();
      }
    });
  }

  function rememberCoverInRam(cacheKey: string, buf: Buffer) {
    if (buf.length < 200) return;
    if (COVER_RAM_CACHE.has(cacheKey)) {
      COVER_RAM_CACHE.delete(cacheKey);
    }
    COVER_RAM_CACHE.set(cacheKey, buf);
    while (COVER_RAM_CACHE.size > MAX_COVER_RAM_ENTRIES) {
      const oldest = COVER_RAM_CACHE.keys().next().value;
      if (!oldest) break;
      COVER_RAM_CACHE.delete(oldest);
    }
  }

  function invalidateGiftCoverCache(id: string) {
    for (const key of Array.from(COVER_RAM_CACHE.keys())) {
      if (key === id || key.startsWith(`${id}_`)) {
        COVER_RAM_CACHE.delete(key);
      }
    }
    try {
      safeUnlink(path.resolve(PUBLIC_COVERS_DIR, `${id}.webp`));
      safeUnlink(path.resolve(DIST_COVERS_DIR, `${id}.webp`));
      if (fs.existsSync(COVERS_DIR)) {
        for (const f of fs.readdirSync(COVERS_DIR)) {
          if (f === `${id}.webp` || f.startsWith(`${id}_`)) {
            safeUnlink(path.resolve(COVERS_DIR, f));
          }
        }
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  function runFfmpegToWebp(args: string[], inputBuf?: Buffer): Promise<Buffer | null> {
    return new Promise((resolve) => {
      try {
        const proc = spawn('ffmpeg', args, {stdio: ['pipe', 'pipe', 'ignore']});
        const chunks: Buffer[] = [];
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            try {
              proc.kill('SIGKILL');
            } catch {
              // Ignore kill error
            }
            resolve(null);
          }
        }, 9000);

        proc.stdout.on('data', (d: Buffer) => chunks.push(d));
        proc.on('error', () => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolve(null);
          }
        });
        proc.on('close', (code) => {
          clearTimeout(timer);
          if (settled) return;
          settled = true;
          if (code === 0 && chunks.length > 0) {
            const out = Buffer.concat(chunks);
            resolve(out.length >= 200 ? out : null);
          } else {
            resolve(null);
          }
        });

        if (inputBuf) {
          proc.stdin.on('error', () => {});
          proc.stdin.end(inputBuf);
        } else {
          proc.stdin.end();
        }
      } catch {
        resolve(null);
      }
    });
  }

  async function generateGiftCoverWebp(
    id: string,
    requestedTime?: number,
    syncPublicCover = false,
  ): Promise<Buffer | null> {
    if (!HAS_FFMPEG) return null;
    const tSec =
      typeof requestedTime === 'number' && Number.isFinite(requestedTime) && requestedTime > 0
        ? Number(requestedTime.toFixed(2))
        : 0;
    const cacheKey = tSec > 0 ? `${id}_t${tSec}` : id;

    const ramHit = COVER_RAM_CACHE.get(cacheKey);
    if (ramHit) return ramHit;

    if (tSec === 0 && !syncPublicCover) {
      for (const staticDir of [PUBLIC_COVERS_DIR, DIST_COVERS_DIR]) {
        const staticPath = path.resolve(staticDir, `${id}.webp`);
        try {
          if (fs.existsSync(staticPath)) {
            const buf = fs.readFileSync(staticPath);
            if (buf.length >= 400) {
              rememberCoverInRam(cacheKey, buf);
              return buf;
            }
          }
        } catch {
          // Fall through
        }
      }
    }

    const diskPath = path.resolve(COVERS_DIR, `${cacheKey}.webp`);
    try {
      if (fs.existsSync(diskPath)) {
        const buf = fs.readFileSync(diskPath);
        if (buf.length >= 200) {
          rememberCoverInRam(cacheKey, buf);
          return buf;
        }
      }
    } catch {
      // Fall through to generation
    }

    const inflight = INFLIGHT_COVERS.get(cacheKey);
    if (inflight) return inflight;

    const task = runWithFfmpegSlot(async () => {
      const localFile = findValidGiftVideo(id);
      let webp: Buffer | null = null;

      if (localFile) {
        const ssArgs = tSec > 0 ? ['-ss', String(tSec)] : [];
        webp = await runFfmpegToWebp([
          '-y',
          '-v',
          'error',
          ...ssArgs,
          '-i',
          localFile,
          '-frames:v',
          '1',
          '-vf',
          'scale=260:-2',
          '-c:v',
          'libwebp',
          '-quality',
          '80',
          '-f',
          'webp',
          'pipe:1',
        ]);
        // If extracted frame is tiny (<2.4 KB likely black), retry at 0.6s
        if ((!webp || webp.length < 2400) && tSec === 0) {
          const retry = await runFfmpegToWebp([
            '-y',
            '-v',
            'error',
            '-ss',
            '0.6',
            '-i',
            localFile,
            '-frames:v',
            '1',
            '-vf',
            'scale=260:-2',
            '-c:v',
            'libwebp',
            '-quality',
            '80',
            '-f',
            'webp',
            'pipe:1',
          ]);
          if (retry && retry.length > (webp?.length ?? 0)) webp = retry;
        }
      } else {
        const url = resolveGiftExternalStreamUrl(id);
        if (!url) return null;

        // Fast path: when t === 0, extract directly from 256 KB RAM head buffer or 384 KB Range fetch
        if (tSec === 0) {
          let headBuf = STREAM_HEAD_CACHE.get(id)?.chunk ?? null;
          if (!headBuf) {
            try {
              const res = await fetch(url, {
                headers: {'User-Agent': 'Mozilla/5.0', Range: 'bytes=0-393215'},
                signal: AbortSignal.timeout(8000),
              });
              if (res.ok || res.status === 206) {
                const buf = Buffer.from(await res.arrayBuffer());
                if (buf.length > 1024) {
                  headBuf = buf;
                  const cr = res.headers.get('content-range');
                  const totalMatch = cr?.match(/\/(\d+)$/);
                  const totalSize = totalMatch ? Number(totalMatch[1]) : buf.length;
                  rememberHeadChunk(id, totalSize, buf.subarray(0, STREAM_HEAD_CHUNK_BYTES));
                }
              }
            } catch {
              // Fall back to direct ffmpeg URL input below
            }
          }

          if (headBuf) {
            webp = await runFfmpegToWebp(
              [
                '-y',
                '-v',
                'error',
                '-i',
                'pipe:0',
                '-frames:v',
                '1',
                '-vf',
                'scale=260:-2',
                '-c:v',
                'libwebp',
                '-quality',
                '80',
                '-f',
                'webp',
                'pipe:1',
              ],
              headBuf,
            );
          }
        }

        // Fallback or explicit seek timestamp: let ffmpeg seek over HTTP Range directly
        if (!webp || (webp.length < 2400 && tSec === 0)) {
          const seekTarget = tSec > 0 ? tSec : 0.6;
          const retry = await runFfmpegToWebp([
            '-y',
            '-v',
            'error',
            '-ss',
            String(seekTarget),
            '-i',
            url,
            '-frames:v',
            '1',
            '-vf',
            'scale=260:-2',
            '-c:v',
            'libwebp',
            '-quality',
            '80',
            '-f',
            'webp',
            'pipe:1',
          ]);
          if (retry && retry.length > (webp?.length ?? 0)) {
            webp = retry;
          }
        }
      }

      if (webp && webp.length >= 200) {
        rememberCoverInRam(cacheKey, webp);
        try {
          fs.mkdirSync(COVERS_DIR, {recursive: true});
          const tmp = `${diskPath}.${process.pid}.${Date.now()}.tmp`;
          fs.writeFileSync(tmp, webp);
          fs.renameSync(tmp, diskPath);
          if (canWriteDiskState() && (tSec === 0 || syncPublicCover)) {
            fs.mkdirSync(PUBLIC_COVERS_DIR, {recursive: true});
            const pubPath = path.resolve(PUBLIC_COVERS_DIR, `${id}.webp`);
            const pubTmp = `${pubPath}.${process.pid}.${Date.now()}.tmp`;
            fs.writeFileSync(pubTmp, webp);
            fs.renameSync(pubTmp, pubPath);
          }
        } catch {
          // Ignore disk cache errors
        }
      }
      return webp;
    }).finally(() => {
      INFLIGHT_COVERS.delete(cacheKey);
    });

    INFLIGHT_COVERS.set(cacheKey, task);
    return task;
  }

  // Instant pixel-verified WebP cover image generator (/api/cover/:id) with 1-year immutable caching
  app.all('/api/cover/:id', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({error: 'Method not allowed'});
      return;
    }
    if (!HAS_FFMPEG) {
      res.status(404).json({error: 'Cover generator unavailable'});
      return;
    }
    const {id} = req.params;
    if (!GIFT_ID_REGEX.test(id)) {
      res.status(400).json({error: 'معرّف الهدية غير صالح'});
      return;
    }

    const existsLocally = Boolean(findValidGiftVideo(id));
    const existsExternally = existsLocally ? false : Boolean(resolveGiftExternalStreamUrl(id));
    if (!existsLocally && !existsExternally) {
      res.status(404).json({error: 'الهدية غير موجودة'});
      return;
    }

    if (req.method === 'HEAD') {
      res.status(200);
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.end();
      return;
    }

    const reqTime = req.query?.t !== undefined ? Number(req.query.t) : undefined;
    const webp = await generateGiftCoverWebp(id, reqTime);
    if (!webp) {
      res.status(404).json({error: 'تعذر استخراج الغلاف'});
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Content-Length', String(webp.length));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(webp);
  });

  // High-speed same-origin MP4 stream proxy with Range support, 1-year immutable caching, and RAM head-chunk cache
  app.all('/api/stream/:id', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({error: 'Method not allowed'});
      return;
    }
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

    const candidateUrl = resolveGiftExternalStreamUrl(id);
    if (!candidateUrl) {
      res.status(404).json({error: 'ملف الفيديو غير موجود'});
      return;
    }

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const headCached = STREAM_HEAD_CACHE.get(id);

    // Serve exact byte ranges inside our cached 256 KB head chunk directly from RAM (< 1ms)
    if (req.method === 'GET' && headCached && rangeHeader) {
      const match = rangeHeader.match(/^bytes=(\d+)-(\d*)$/i);
      if (match) {
        const start = Number(match[1]);
        const reqEnd = match[2] ? Number(match[2]) : headCached.totalSize - 1;
        if (
          Number.isFinite(start) &&
          Number.isFinite(reqEnd) &&
          start >= 0 &&
          reqEnd >= start &&
          reqEnd < headCached.chunk.length
        ) {
          const end = Math.min(reqEnd, headCached.chunk.length - 1);
          const slice = headCached.chunk.subarray(start, end + 1);
          res.status(206);
          res.setHeader('Content-Type', 'video/mp4');
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Range', `bytes ${start}-${end}/${headCached.totalSize}`);
          res.setHeader('Content-Length', String(slice.length));
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.send(slice);
          return;
        }
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      const upstreamHeaders: Record<string, string> = {'User-Agent': 'Mozilla/5.0'};
      if (rangeHeader) {
        upstreamHeaders.Range = rangeHeader;
      }

      const upstream = await fetch(candidateUrl, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: upstreamHeaders,
        signal: controller.signal,
      });

      if (!upstream.ok && upstream.status !== 206) {
        clearTimeout(timer);
        if (!res.headersSent) {
          res.status(502).json({error: 'تعذر جلب ملف الفيديو من المصدر'});
        }
        return;
      }

      const streamMime = getFormatMimeServer(inferGiftFormatServer(candidateUrl));
      res.status(upstream.status === 206 ? 206 : 200);
      res.setHeader('Content-Type', streamMime);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      const contentRange = upstream.headers.get('content-range');
      const contentLength = upstream.headers.get('content-length');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (contentLength) res.setHeader('Content-Length', contentLength);

      if (req.method === 'HEAD' || !upstream.body) {
        clearTimeout(timer);
        res.end();
        return;
      }

      // Capture opening chunk into RAM cache if request starts at byte 0
      const startsAtZero =
        !rangeHeader || /^bytes=0-/i.test(rangeHeader.trim());
      let totalSize = 0;
      if (contentRange) {
        const totalMatch = contentRange.match(/\/(\d+)$/);
        if (totalMatch) totalSize = Number(totalMatch[1]);
      } else if (contentLength) {
        totalSize = Number(contentLength);
      }

      const headBuffers: Buffer[] = [];
      let collectedBytes = 0;
      const shouldCollectHead = startsAtZero && !headCached && totalSize > 0;

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('stream/web').ReadableStream,
      );
      nodeStream.on('data', (chunk: Buffer) => {
        if (shouldCollectHead && collectedBytes < STREAM_HEAD_CHUNK_BYTES) {
          const remaining = STREAM_HEAD_CHUNK_BYTES - collectedBytes;
          const part = chunk.length <= remaining ? chunk : chunk.subarray(0, remaining);
          headBuffers.push(Buffer.from(part));
          collectedBytes += part.length;
          if (collectedBytes >= STREAM_HEAD_CHUNK_BYTES || collectedBytes >= totalSize) {
            rememberHeadChunk(id, totalSize, Buffer.concat(headBuffers));
          }
        }
      });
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
        if (shouldCollectHead && collectedBytes > 0 && !STREAM_HEAD_CACHE.has(id)) {
          rememberHeadChunk(id, totalSize, Buffer.concat(headBuffers));
        }
      });
      nodeStream.pipe(res);
    } catch {
      clearTimeout(timer);
      if (!res.headersSent) {
        res.status(502).json({error: 'تعذر بث ملف الفيديو حالياً'});
      }
    }
  });

  function isPublicRemoteHttpUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
      const host = parsed.hostname.toLowerCase();
      if (
        !host ||
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host === '[::1]'
      ) {
        return false;
      }
      const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
      if (ipv4) {
        const a = Number(ipv4[1]);
        const b = Number(ipv4[2]);
        if (
          a === 10 ||
          a === 127 ||
          a === 0 ||
          (a === 169 && b === 254) ||
          (a === 172 && b >= 16 && b <= 31) ||
          (a === 192 && b === 168) ||
          (a === 100 && b >= 64 && b <= 127)
        ) {
          return false;
        }
      }
      if (host.includes(':')) {
        const clean = host.replace(/^\[|\]$/g, '');
        if (clean.startsWith('fe80') || clean.startsWith('fc') || clean.startsWith('fd')) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  // Same-origin CORS proxy for remote effect URLs pasted into the Effects Studio
  app.all('/api/proxy-effect', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({error: 'Method not allowed'});
      return;
    }
    const target = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!target || !isPublicRemoteHttpUrl(target)) {
      res.status(400).json({error: 'رابط الملف غير صالح أو غير مسموح به'});
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      const upstreamHeaders: Record<string, string> = {'User-Agent': 'Mozilla/5.0'};
      if (typeof req.headers.range === 'string') {
        upstreamHeaders.Range = req.headers.range;
      }
      const upstream = await fetch(target, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: upstreamHeaders,
        signal: controller.signal,
      });

      if (!upstream.ok && upstream.status !== 206) {
        clearTimeout(timer);
        if (!res.headersSent) {
          res.status(502).json({error: `تعذر جلب الملف من الرابط (${upstream.status})`});
        }
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const contentRange = upstream.headers.get('content-range');
      const contentLength = upstream.headers.get('content-length');

      res.status(upstream.status === 206 ? 206 : 200);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (contentLength) res.setHeader('Content-Length', contentLength);

      if (req.method === 'HEAD' || !upstream.body) {
        clearTimeout(timer);
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('stream/web').ReadableStream,
      );
      nodeStream.on('error', () => {
        clearTimeout(timer);
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.on('end', () => clearTimeout(timer));
      nodeStream.pipe(res);
    } catch {
      clearTimeout(timer);
      if (!res.headersSent) {
        res.status(502).json({error: 'تعذر الاتصال بمصدر الملف الخارجي'});
      }
    }
  });

  const STUDIO_WORK_TMP = path.join(os.tmpdir(), 'ahmed-effects-studio');
  const studioUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        fs.mkdirSync(STUDIO_WORK_TMP, {recursive: true});
        cb(null, STUDIO_WORK_TMP);
      },
    }),
    limits: {
      fileSize: 200 * 1024 * 1024,
      files: 1850,
    },
  });

  async function resolveStudioUrlToLocalFile(
    rawUrl: string,
    destPath: string,
  ): Promise<boolean> {
    let target = rawUrl.trim();

    // Unwrap internal CORS proxy wrapper if passed back from client state
    if (target.startsWith('/api/proxy-effect')) {
      try {
        const parsed = new URL(target, 'http://localhost');
        const inner = parsed.searchParams.get('url');
        if (inner) target = inner.trim();
      } catch {
        // ignore unwrap errors
      }
    }

    // Handle relative library paths like /gifts/GIFT_000001.mp4, /api/stream/GIFT_000001, or /api/gifts/GIFT_000001/download
    const giftMatch = target.match(
      /^\/(?:gifts|api\/stream|api\/gifts)\/(GIFT_\d{6,})(?:\/download|\.mp4)?(?:\?.*)?$/,
    );
    if (giftMatch) {
      const id = giftMatch[1];
      const local = findValidGiftVideo(id);
      if (local) {
        fs.copyFileSync(local, destPath);
        return true;
      }
      const ext = resolveGiftExternalStreamUrl(id);
      if (ext && isPublicRemoteHttpUrl(ext)) {
        target = ext;
      } else {
        return false;
      }
    }

    if (!isPublicRemoteHttpUrl(target)) {
      return false;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const upstream = await fetch(target, {
        headers: {'User-Agent': 'Mozilla/5.0'},
        signal: controller.signal,
      });
      if (!upstream.ok) return false;
      const buf = Buffer.from(await upstream.arrayBuffer());
      fs.writeFileSync(destPath, buf);
      return true;
    } finally {
      clearTimeout(timer);
    }
  }

  // Probe audio/video streams inside any uploaded or remote effect file
  app.post('/api/studio/probe', studioUpload.single('file'), async (req, res) => {
    const tempFiles: string[] = [];
    try {
      let targetPath = req.file?.path;
      if (targetPath) tempFiles.push(targetPath);

      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!targetPath && url) {
        fs.mkdirSync(STUDIO_WORK_TMP, {recursive: true});
        const ext = path.extname(url.split(/[?#]/)[0] || '') || '.bin';
        const dlPath = path.join(STUDIO_WORK_TMP, `probe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`);
        const ok = await resolveStudioUrlToLocalFile(url, dlPath);
        if (!ok) {
          res.status(400).json({error: 'تعذر جلب الملف للفحص'});
          return;
        }
        targetPath = dlPath;
        tempFiles.push(dlPath);
      }

      if (!targetPath) {
        res.status(400).json({error: 'يرجى إرسال ملف أو رابط للفحص'});
        return;
      }

      const info = await probeMediaFile(targetPath);
      res.json(info);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'تعذر فحص مسارات الصوت والفيديو',
      });
    } finally {
      for (const fp of tempFiles) {
        safeUnlink(fp);
      }
    }
  });

  // Inflate SVGA 2.0 zlib stream for browser SVGA parts editor fallback
  app.post(
    '/api/studio/svga/inflate',
    express.raw({type: '*/*', limit: '60mb'}),
    (req, res) => {
      try {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (raw.length === 0) {
          res.status(400).json({error: 'ملف SVGA فارغ'});
          return;
        }
        const inflated = zlib.inflateSync(raw);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', String(inflated.length));
        res.send(inflated);
      } catch {
        res.status(400).json({error: 'تعذر فك ضغط بيانات SVGA'});
      }
    },
  );

  // Studio Activation Status (free preview for everyone; permanent unlock on valid code)
  app.get('/api/studio/activation/status', async (req, res) => {
    const resolved = await resolveStudioLicenseFromReqAsync(req);
    const whatsappPhone = await activationStore.fetchWhatsappFromFirestore();
    if (!resolved) {
      res.json({activated: false, whatsappPhone});
      return;
    }
    res.json({
      activated: true,
      permanent: resolved.payload.permanent,
      plan: resolved.payload.plan,
      expiresAt: resolved.payload.exp ? new Date(resolved.payload.exp).toISOString() : null,
      codeMask: maskCode(resolved.payload.code),
      licenseToken: resolved.token,
      whatsappPhone,
    });
  });

  app.post('/api/studio/activation/redeem', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({error: 'طلب غير مصرح به'});
      return;
    }
    const rawCode = typeof req.body?.code === 'string' ? req.body.code : '';
    const firebaseIdToken =
      typeof req.body?.firebaseIdToken === 'string' ? req.body.firebaseIdToken.trim() : '';
    const verifiedUser = firebaseIdToken
      ? await activationStore.verifyFirebaseUserToken(firebaseIdToken)
      : {ok: false};
    const existing = resolveStudioLicenseFromReq(req)?.token ?? null;
    const result = await activationStore.redeemCodeAsync(
      rawCode,
      existing,
      verifiedUser.ok ? verifiedUser.uid ?? null : null,
    );
    if (!result.ok || !result.licenseToken || !result.payload) {
      res.status(400).json({error: result.error || 'كود التفعيل غير صالح'});
      return;
    }
    setLicenseCookie(res, req, result.licenseToken);
    res.json({
      activated: true,
      permanent: result.payload.permanent,
      plan: result.payload.plan,
      expiresAt: result.payload.exp ? new Date(result.payload.exp).toISOString() : null,
      codeMask: maskCode(result.payload.code),
      licenseToken: result.licenseToken,
      record: result.record,
      reissuedForOwner: Boolean(result.reissuedForOwner),
    });
  });

  app.post('/api/studio/activation/authorize-export', requireStudioLicense, (_req, res) => {
    res.json({authorized: true});
  });

  app.post('/api/studio/activation/reset-local', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({error: 'طلب غير مصرح به'});
      return;
    }
    clearLicenseCookie(res, req);
    res.json({activated: false});
  });

  // Studio Admin Activation Codes Management
  app.get('/api/studio/admin/status', (req, res) => {
    const bearer = extractBearerToken(req);
    res.json({
      hasPasscode: activationStore.hasAdminPasscodeConfigured(),
      isEnvPasscode: activationStore.isUsingEnvPasscode(),
      isDevEnv: isDevEnvironment(req),
      authenticated: activationStore.verifyAdminToken(bearer),
      whatsappPhone: activationStore.getWhatsappPhone(),
      adminEmail: ADMIN_EMAIL,
    });
  });

  app.post('/api/studio/admin/dev-session', requireDevMode, (_req, res) => {
    const adminToken = activationStore.issueAdminToken();
    res.json({
      adminToken,
      hasPasscode: activationStore.hasAdminPasscodeConfigured(),
      isEnvPasscode: activationStore.isUsingEnvPasscode(),
    });
  });

  app.post('/api/studio/admin/bootstrap', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({error: 'طلب غير مصرح به'});
      return;
    }
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (email && email !== ADMIN_EMAIL.toLowerCase()) {
      res.status(403).json({error: `هذا الحساب غير مصرح له (${ADMIN_EMAIL} فقط)`});
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = activationStore.bootstrapAdminPasscode(passcode);
    if (!result.ok) {
      res.status(400).json({error: result.error});
      return;
    }
    const adminToken = activationStore.issueAdminToken();
    res.json({adminToken, email: ADMIN_EMAIL, message: 'تم تعيين كلمة مرور الإدارة بنجاح'});
  });

  app.post('/api/studio/admin/login', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({error: 'طلب غير مصرح به'});
      return;
    }
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (email && email !== ADMIN_EMAIL.toLowerCase()) {
      res.status(403).json({error: `هذا الحساب غير مصرح له (${ADMIN_EMAIL} فقط)`});
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!activationStore.verifyAdminPasscode(passcode)) {
      res.status(401).json({error: 'كلمة مرور الإدارة غير صحيحة'});
      return;
    }
    const adminToken = activationStore.issueAdminToken();
    res.json({adminToken, email: ADMIN_EMAIL});
  });

  app.post('/api/studio/admin/firebase-login', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({error: 'طلب غير مصرح به'});
      return;
    }
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    const verified = await activationStore.verifyFirebaseAdminIdToken(idToken);
    if (!verified.ok) {
      res.status(401).json({error: verified.error || 'حساب الإدارة غير مصرح له'});
      return;
    }
    const adminToken = activationStore.issueAdminToken();
    res.json({adminToken, email: verified.email});
  });

  app.post('/api/studio/admin/passcode', requireStudioAdmin, (req, res) => {
    if (activationStore.isUsingEnvPasscode()) {
      res.status(400).json({error: 'كلمة المرور مُعيّنة عبر متغير البيئة STUDIO_ADMIN_PASSCODE'});
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = activationStore.updateAdminPasscode(passcode);
    if (!result.ok) {
      res.status(400).json({error: result.error});
      return;
    }
    res.json({message: 'تم تحديث كلمة مرور إدارة الأكواد'});
  });

  app.post('/api/studio/admin/whatsapp', requireStudioAdmin, (req, res) => {
    const phone = typeof req.body?.phone === 'string' ? req.body.phone : '';
    const result = activationStore.setWhatsappPhone(phone);
    if (!result.ok || !result.phone) {
      res.status(400).json({error: result.error || 'تعذر حفظ رقم الواتساب'});
      return;
    }
    res.json({whatsappPhone: result.phone, message: 'تم تحديث رقم الواتساب المرتبط بالمنصة'});
  });

  app.get('/api/studio/admin/codes', requireStudioAdmin, (_req, res) => {
    res.json({codes: activationStore.listCodes()});
  });

  app.post('/api/studio/admin/codes', requireStudioAdmin, (req, res) => {
    const plan = req.body?.plan === 'monthly' ? 'monthly' : 'permanent';
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    const maxUses = typeof req.body?.maxUses === 'number' ? req.body.maxUses : 1;
    const record = activationStore.createCode({plan, note, maxUses});
    res.status(201).json({
      message: 'تم إنشاء كود التفعيل بنجاح',
      record,
    });
  });

  app.patch('/api/studio/admin/codes/:id', requireStudioAdmin, (req, res) => {
    const {id} = req.params;
    const revoked = Boolean(req.body?.revoked);
    const ok = revoked ? activationStore.revokeCode(id) : activationStore.restoreCode(id);
    if (!ok) {
      res.status(404).json({error: 'الكود غير موجود'});
      return;
    }
    res.json({message: revoked ? 'تم تعطيل الكود' : 'تم إعادة تفعيل الكود'});
  });

  app.delete('/api/studio/admin/codes/:id', requireStudioAdmin, (req, res) => {
    const {id} = req.params;
    const ok = activationStore.deleteCode(id);
    if (!ok) {
      res.status(404).json({error: 'الكود غير موجود'});
      return;
    }
    res.json({message: 'تم حذف الكود'});
  });

  // Convert effect format (MP4, MOV, VAP, YYEVA, Dual Channel, GIF, WebP, APNG, SVGA) — gated by valid activation license
  app.post(
    '/api/studio/convert',
    requireStudioLicense,
    (req, res, next) => {
      studioUpload.fields([
        {name: 'sourceFile', maxCount: 1},
        {name: 'audioFile', maxCount: 1},
        {name: 'frames', maxCount: 1800},
      ])(req, res, (err: unknown) => {
        if (!err) {
          next();
          return;
        }
        const mErr = err as {code?: string; message?: string};
        if (mErr.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: 'حجم الملف كبير جداً على الرفع المباشر — جرب تقليل دقة الأبعاد أو مستوى الضغط',
          });
          return;
        }
        if (mErr.code === 'LIMIT_FILE_COUNT') {
          res.status(413).json({
            error: 'عدد الإطارات كبير جداً — جرب خفض FPS أو المقياس قبل التحويل',
          });
          return;
        }
        res.status(400).json({
          error: mErr.message || 'تعذر استقبال ملفات التحويل',
        });
      });
    },
    async (req, res) => {
      if (!HAS_FFMPEG) {
        res.status(503).json({error: 'محرك التحويل FFmpeg غير متوفر على الخادم'});
        return;
      }

      const workDir = path.join(
        STUDIO_WORK_TMP,
        `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      );
      fs.mkdirSync(workDir, {recursive: true});

      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const uploadedToClean: string[] = [];
      for (const arr of Object.values(files)) {
        for (const f of arr) uploadedToClean.push(f.path);
      }

      try {
        const sourceFormat = String(req.body?.sourceFormat || 'mp4').trim();
        const targetFormat = String(req.body?.targetFormat || 'mp4').trim() as StudioTargetFormat;
        const allowedTargets = new Set<StudioTargetFormat>([
          'mp4',
          'mov',
          'vap',
          'yyeva',
          'dual-channel',
          'svga',
          'gif',
          'webp',
          'apng',
        ]);
        if (!allowedTargets.has(targetFormat)) {
          res.status(400).json({error: 'صيغة التحويل المستهدفة غير صالحة'});
          return;
        }

        const audioModeRaw = String(req.body?.audioMode || 'keep').trim();
        const audioMode =
          audioModeRaw === 'replace' || audioModeRaw === 'mute' ? audioModeRaw : 'keep';
        const fps = Number(req.body?.fps || 24);
        const preserveOriginalTiming =
          String(req.body?.preserveOriginalTiming ?? 'true') !== 'false';
        const compressionRaw = String(req.body?.compressionLevel || 'balanced').trim();
        const compressionLevel = (
          ['high', 'balanced', 'compact', 'ultra'].includes(compressionRaw)
            ? compressionRaw
            : 'balanced'
        ) as 'high' | 'balanced' | 'compact' | 'ultra';
        const scalePercentRaw = Number(req.body?.scalePercent || 100);
        const scalePercent = Number.isFinite(scalePercentRaw)
          ? Math.max(25, Math.min(100, scalePercentRaw))
          : 100;
        const dualLayoutRaw = String(req.body?.dualLayout || 'rgb-left').trim();
        const dualLayout = (
          ['auto', 'rgb-left', 'alpha-left', 'rgb-top', 'alpha-top'].includes(dualLayoutRaw)
            ? dualLayoutRaw
            : 'rgb-left'
        ) as 'auto' | 'rgb-left' | 'alpha-left' | 'rgb-top' | 'alpha-top';
        const movAlpha = String(req.body?.movAlpha || '') === 'true';

        let sourcePath: string | undefined;
        let framesDir: string | undefined;

        const frameFiles = files.frames ?? [];
        if (frameFiles.length > 0) {
          framesDir = path.join(workDir, 'frames');
          fs.mkdirSync(framesDir, {recursive: true});
          frameFiles.forEach((f, idx) => {
            const isWebpFrame =
              f.mimetype === 'image/webp' ||
              path.extname(f.originalname || '').toLowerCase() === '.webp';
            const ext = isWebpFrame ? '.webp' : '.png';
            const dest = path.join(framesDir!, `frame_${String(idx + 1).padStart(5, '0')}${ext}`);
            fs.renameSync(f.path, dest);
          });
        } else if (files.sourceFile?.[0]) {
          const origExt = path.extname(files.sourceFile[0].originalname || '') || '.bin';
          sourcePath = path.join(workDir, `source${origExt}`);
          fs.renameSync(files.sourceFile[0].path, sourcePath);
        } else if (typeof req.body?.sourceUrl === 'string' && req.body.sourceUrl.trim()) {
          const rawUrl = req.body.sourceUrl.trim();
          const ext = path.extname(rawUrl.split(/[?#]/)[0] || '') || '.mp4';
          sourcePath = path.join(workDir, `remote${ext}`);
          const ok = await resolveStudioUrlToLocalFile(rawUrl, sourcePath);
          if (!ok) {
            res.status(400).json({error: 'تعذر تحميل ملف المصدر من الرابط'});
            return;
          }
        } else {
          res.status(400).json({error: 'يرجى توفير ملف المصدر أو إطارات التأثير'});
          return;
        }

        let audioPath: string | undefined;
        if (files.audioFile?.[0]) {
          const aExt = path.extname(files.audioFile[0].originalname || '') || '.mp3';
          audioPath = path.join(workDir, `audio${aExt}`);
          fs.renameSync(files.audioFile[0].path, audioPath);
        }

        const result = await convertStudioEffect({
          sourcePath,
          framesDir,
          sourceFormat,
          targetFormat,
          audioPath,
          audioMode,
          fps: Number.isFinite(fps) ? fps : 24,
          preserveOriginalTiming,
          compressionLevel,
          scalePercent,
          dualLayout,
          movAlpha,
          outputDir: workDir,
        });

        const outBytes = fs.readFileSync(result.outputPath);
        res.setHeader('Content-Type', result.mimeType);
        res.setHeader('Content-Length', String(outBytes.length));
        res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
        res.setHeader('X-Converted-Filename', result.fileName);
        res.setHeader('X-Converted-Extension', result.extension);
        if (result.durationSec !== undefined) {
          res.setHeader('X-Converted-Duration', String(result.durationSec));
        }
        res.send(outBytes);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'فشلت عملية التحويل',
        });
      } finally {
        for (const p of uploadedToClean) safeUnlink(p);
        try {
          fs.rmSync(workDir, {recursive: true, force: true});
        } catch {
          // Ignore workspace cleanup errors
        }
      }
    },
  );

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

      const downloadFormat = inferGiftFormatServer(candidateUrl, gift?.format || mEntry?.format);
      const contentLength = upstream.headers.get('content-length');
      res.setHeader('Content-Type', getFormatMimeServer(downloadFormat));
      res.setHeader('Content-Disposition', `attachment; filename="${id}.${downloadFormat}"`);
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

  app.use('/thumbnails', (_req, res) => {
    res.status(404).json({error: 'الصورة المصغرة غير متاحة — يتم استخدام إطار الفيديو مباشرة'});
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

  app.use('/api/media/thumbnails', (_req, res) => {
    res.status(404).json({error: 'الصورة المصغرة غير متاحة — يتم استخدام إطار الفيديو مباشرة'});
  });

  // GET full library (RAM-cached + ETag 304 + pre-gzipped for sub-millisecond delivery)
  app.get('/api/library', (req, res) => {
    const bearer = extractBearerToken(req);
    const isAdminReq = activationStore.verifyAdminToken(bearer);
    const isDev = isDevEnvironment(req) || isAdminReq;
    const cached = getCachedLibraryHttpPayload(isDev);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('ETag', cached.etag);
    res.setHeader(
      'Cache-Control',
      isDev ? 'private, max-age=0, must-revalidate' : 'public, max-age=15, stale-while-revalidate=60',
    );
    res.setHeader('Vary', 'Accept-Encoding');

    if (req.headers['if-none-match'] === cached.etag) {
      res.status(304).end();
      return;
    }

    if (String(req.headers['accept-encoding'] || '').includes('gzip')) {
      res.setHeader('Content-Encoding', 'gzip');
      res.send(cached.gzipped);
      return;
    }
    res.send(cached.json);
  });

  // DEV-ONLY ROUTES BELOW
  app.get('/api/manifest', requireDevMode, (_req, res) => {
    res.json({
      filePath: 'public/gifts-manifest.json',
      codePath: 'src/data/embeddedGifts.ts',
      partsDir: 'src/data/gift-parts/',
      publicPartsDir: 'public/gifts-parts/',
      giftsDir: 'public/gifts/',
      shards: getGiftShardsSummary(ROOT_DIR),
      entries: readManifest(),
    });
  });

  app.post(
    '/api/gifts/upload',
    requireDevMode,
    upload.single('video'),
    async (req, res) => {
      const videoFile = req.file;

      const cleanupTmp = () => {
        safeUnlink(videoFile?.path);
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
        const coverTime = sanitizeCoverTime(req.body?.coverTime);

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
          coverTime,
          width,
          height,
          featured,
          sourceType: 'local',
          videoFileName,
          thumbnailFileName: null,
          videoUrl: `/api/media/videos/${videoFileName}`,
          thumbnailUrl: null,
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
        invalidateGiftCoverCache(gift.id);
        STREAM_HEAD_CACHE.delete(gift.id);

        const manifest = readManifest();
        const entryIdx = manifest.findIndex((m) => m.id === gift.id);
        const entry: MergedGiftEntry = {
          id: gift.id,
          name: gift.name,
          format: 'mp4',
          file: `/gifts/${videoFileName}`,
          thumbnail: null,
          categoryId: gift.categoryId,
          size: gift.size,
          duration: gift.duration,
          coverTime: gift.coverTime,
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

    if (req.body?.coverTime !== undefined) {
      if (req.body.coverTime === null || req.body.coverTime === '' || Number(req.body.coverTime) <= 0) {
        delete gift.coverTime;
      } else {
        const sanitized = sanitizeCoverTime(req.body.coverTime);
        if (sanitized !== undefined) {
          gift.coverTime = sanitized;
        }
      }
    }

    gift.updatedAt = new Date().toISOString();
    saveLibrary(lib);
    if (req.body?.coverTime !== undefined) {
      invalidateGiftCoverCache(gift.id);
    }

    if (gift.merged) {
      const manifest = readManifest();
      const idx = manifest.findIndex((m) => m.id === gift.id);
      if (idx !== -1) {
        manifest[idx] = {
          ...manifest[idx],
          name: gift.name,
          categoryId: gift.categoryId,
          featured: Boolean(gift.featured),
          coverTime: gift.coverTime,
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
      safeUnlink(resolveSafePath(MERGED_GIFTS_DIR, `${removed.id}.mp4`));
      safeUnlink(resolveSafePath(DIST_GIFTS_DIR, `${removed.id}.mp4`));
    } catch {
      // Ignore path cleanup errors
    }

    saveLibrary(lib);
    invalidateGiftCoverCache(removed.id);
    STREAM_HEAD_CACHE.delete(removed.id);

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
    clearDirectoryFiles(MERGED_GIFTS_DIR);
    clearDirectoryFiles(DIST_GIFTS_DIR);
    clearDirectoryFiles(COVERS_DIR);
    clearDirectoryFiles(PUBLIC_COVERS_DIR);
    clearDirectoryFiles(DIST_COVERS_DIR);
    COVER_RAM_CACHE.clear();
    STREAM_HEAD_CACHE.clear();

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
      cleanupGiftAssets(gift.id, gift.videoFileName);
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
        cleanupGiftAssets(gift.id, gift.videoFileName);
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
    name?: string;
    categoryId: string;
    duration?: number;
    coverTime?: number;
    size?: number;
    width?: number;
    height?: number;
    featured?: boolean;
  }): Promise<Gift> {
    const parsedUrl = new URL(params.videoUrl);
    const format = inferGiftFormatServer(parsedUrl.toString());
    const urlBaseName = path.basename(parsedUrl.pathname, path.extname(parsedUrl.pathname)) || params.id;
    const name = sanitizeDisplayName(params.name, urlBaseName);

    let duration =
      Number.isFinite(params.duration) && (params.duration ?? 0) > 0 && (params.duration ?? 0) < 36000
        ? Number((params.duration as number).toFixed(2))
        : 0;
    const coverTime = sanitizeCoverTime(params.coverTime);
    let size = Number.isFinite(params.size) && (params.size ?? 0) > 0 ? Math.round(params.size as number) : 0;
    let width =
      Number.isFinite(params.width) && (params.width ?? 0) > 0 ? Math.round(params.width as number) : undefined;
    let height =
      Number.isFinite(params.height) && (params.height ?? 0) > 0 ? Math.round(params.height as number) : undefined;

    if (format === 'svga') {
      if (duration === 0 || size === 0 || !width || !height) {
        const svgaInfo = await probeSvgaRemote(parsedUrl.toString());
        if (duration === 0 && svgaInfo.duration > 0) duration = svgaInfo.duration;
        if (size === 0 && svgaInfo.size > 0) size = svgaInfo.size;
        if (!width && svgaInfo.width > 0) width = svgaInfo.width;
        if (!height && svgaInfo.height > 0) height = svgaInfo.height;
      }
    } else if (duration === 0 || size === 0 || !width || !height) {
      const probed = await probeMp4(parsedUrl.toString());
      if (duration === 0 && probed.duration > 0) duration = probed.duration;
      if (size === 0 && probed.size > 0) size = probed.size;
      if (!width && probed.width > 0) width = probed.width;
      if (!height && probed.height > 0) height = probed.height;
    }

    const now = new Date().toISOString();
    return {
      id: params.id,
      name,
      categoryId: params.categoryId,
      format,
      size,
      duration,
      coverTime,
      width,
      height,
      featured: Boolean(params.featured),
      sourceType: 'external',
      externalVideoUrl: parsedUrl.toString(),
      videoFileName: `${params.id}.${format}`,
      thumbnailFileName: null,
      videoUrl: parsedUrl.toString(),
      thumbnailUrl: null,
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
      name: typeof req.body?.name === 'string' ? req.body.name : undefined,
      categoryId,
      duration: Number(req.body?.duration),
      coverTime: sanitizeCoverTime(req.body?.coverTime),
      size: Number(req.body?.size),
      width: Number(req.body?.width),
      height: Number(req.body?.height),
      featured: Boolean(req.body?.featured),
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
      coverTime?: number;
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
          coverTime: sanitizeCoverTime(row?.coverTime),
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

    // Hydrate MP4 metadata in parallel chunks of 4 (zero image thumbnail generation)
    const createdGifts: Gift[] = [];
    const CHUNK_SIZE = 4;
    for (let start = 0; start < prepared.length; start += CHUNK_SIZE) {
      const slice = prepared.slice(start, start + CHUNK_SIZE);
      const batchResults = await Promise.all(
        slice.map((item) =>
          hydrateExternalGiftRecord({
            id: item.id,
            videoUrl: item.videoUrl,
            coverTime: item.coverTime,
            name: item.name,
            categoryId: item.categoryId,
            featured: item.featured,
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

  // FULL PROGRAMMATIC PROJECT COMPRESSION (DEDUP + ORPHAN PRUNE + 540p SSIM-GUARDED + PURGE THUMBS + CLEANUP)
  app.post('/api/project/compress', requireDevMode, async (_req, res) => {
    const lib = readLibrary();
    const manifest = readManifest();
    const manifestById = new Map(manifest.map((m) => [m.id, m]));
    const activeLocalIds = new Set(
      lib.gifts.filter((g) => g.sourceType !== 'external').map((g) => g.id),
    );

    let dedupedBytes = 0;
    let videosSavedBytes = 0;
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

    // 1) Remove unused static screenshots, duplicate src/assets, leftover thumbnail directories, stale dist media, and orphan .zip archives
    dedupedBytes += removeTargetWithBytes(path.resolve(PUBLIC_DIR, 'assets'));
    dedupedBytes += removeTargetWithBytes(path.resolve(ROOT_DIR, 'src', 'assets'));
    dedupedBytes += removeTargetWithBytes(path.resolve(PUBLIC_DIR, 'thumbnails'));
    dedupedBytes += removeTargetWithBytes(path.resolve(PUBLIC_DIR, 'thumbs'));
    dedupedBytes += removeTargetWithBytes(path.resolve(STORAGE_DIR, 'thumbnails'));
    dedupedBytes += removeTargetWithBytes(path.resolve(DIST_DIR, 'assets', 'aistudio'));
    dedupedBytes += removeTargetWithBytes(path.resolve(DIST_DIR, 'thumbnails'));
    dedupedBytes += removeTargetWithBytes(path.resolve(DIST_DIR, 'thumbs'));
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

    // 2) Prune orphaned MP4s in public/gifts, dist/gifts, and storage/uploads (e.g. external gifts with leftover local copies)
    for (const dir of [MERGED_GIFTS_DIR, DIST_GIFTS_DIR, UPLOADS_DIR]) {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir)) {
        const id = entry.replace(/\.mp4$/i, '');
        if (!activeLocalIds.has(id)) {
          dedupedBytes += removeTargetWithBytes(resolveSafePath(dir, entry));
        }
      }
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
        removeTargetWithBytes(dir);
      }
    }

    for (const entry of manifest) {
      entry.thumbnail = null;
    }

    for (const gift of lib.gifts) {
      gift.thumbnailFileName = null;
      gift.thumbnailUrl = null;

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
    }

    // Clean temp leftovers
    clearDirectoryFiles(TMP_UPLOAD_DIR);

    saveLibrary(lib);
    writeManifest(manifest);

    const totalFreedBytes = dedupedBytes + videosSavedBytes;
    const freedMb = (totalFreedBytes / (1024 * 1024)).toFixed(2);
    res.json({
      message: `تم ضغط المشروع برمجياً بنجاح — تم توفير ${freedMb} MB (${compressedVideos} فيديو مضغوط + إزالة الصور والملفات الزائدة)`,
      compressedVideos,
      dedupedBytes,
      videosSavedBytes,
      thumbsSavedBytes: 0,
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
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      nextSequence: state.nextSequence,
      categories: state.categories,
      gifts: state.gifts,
      manifest: state.manifest,
      folders: state.folders,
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
    const manifest = readManifest();
    const existingCatIds = new Set(lib.categories.map((c) => c.id));
    const existingGiftIds = new Set(lib.gifts.map((g) => g.id));

    let importedCategories = 0;
    let importedGifts = 0;
    let skippedDuplicates = 0;
    let manifestUpdated = false;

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

    const rawGiftsSource = Array.isArray(body.gifts)
      ? body.gifts
      : Array.isArray(body.manifest)
        ? body.manifest
        : [];

    for (const rawGift of rawGiftsSource) {
      if (!rawGift || typeof rawGift !== 'object') continue;
      const id = typeof rawGift.id === 'string' ? rawGift.id.trim() : '';
      if (!GIFT_ID_REGEX.test(id)) continue;

      if (existingGiftIds.has(id)) {
        skippedDuplicates += 1;
        continue;
      }

      const categoryId = existingCatIds.has(String(rawGift.categoryId))
        ? String(rawGift.categoryId)
        : lib.categories[0]?.id ?? 'other-gifts';

      const duration =
        typeof rawGift.duration === 'number' &&
        Number.isFinite(rawGift.duration) &&
        rawGift.duration >= 0
          ? Number(rawGift.duration.toFixed(2))
          : 0;
      const coverTime = sanitizeCoverTime(rawGift.coverTime);
      const now = new Date().toISOString();

      const rawExtUrl =
        (typeof rawGift.externalVideoUrl === 'string' && isValidHttpUrl(rawGift.externalVideoUrl)
          ? rawGift.externalVideoUrl.trim()
          : null) ||
        (typeof rawGift.videoUrl === 'string' && isValidHttpUrl(rawGift.videoUrl)
          ? rawGift.videoUrl.trim()
          : null) ||
        (typeof rawGift.file === 'string' && isValidHttpUrl(rawGift.file)
          ? rawGift.file.trim()
          : null);

      const isExternal =
        rawGift.sourceType === 'external' || Boolean(rawExtUrl);

      if (isExternal && rawExtUrl) {
        const size =
          typeof rawGift.size === 'number' && Number.isFinite(rawGift.size) && rawGift.size > 0
            ? Math.round(rawGift.size)
            : 0;
        const importedGift: Gift = {
          id,
          name: sanitizeDisplayName(rawGift.name, id),
          categoryId,
          format: 'mp4',
          size,
          originalSize:
            typeof rawGift.originalSize === 'number' && rawGift.originalSize > 0
              ? Math.round(rawGift.originalSize)
              : size,
          optimized: Boolean(rawGift.optimized),
          savedPercent: typeof rawGift.savedPercent === 'number' ? rawGift.savedPercent : 0,
          duration,
          coverTime,
          featured: Boolean(rawGift.featured),
          width: typeof rawGift.width === 'number' ? rawGift.width : undefined,
          height: typeof rawGift.height === 'number' ? rawGift.height : undefined,
          sourceType: 'external',
          externalVideoUrl: rawExtUrl,
          videoFileName: `${id}.mp4`,
          thumbnailFileName: null,
          videoUrl: rawExtUrl,
          thumbnailUrl: null,
          createdAt: typeof rawGift.createdAt === 'string' ? rawGift.createdAt : now,
          updatedAt: now,
          merged: false,
          mergedAt: null,
          mergedFilePath: null,
          videoAvailable: true,
        };
        if (rawGift.merged !== false) {
          const mRes = mergeGiftRecord(importedGift, manifest);
          if (mRes.status === 'merged') manifestUpdated = true;
        }
        lib.gifts.unshift(importedGift);
        existingGiftIds.add(id);
        importedGifts += 1;
        continue;
      }

      const videoFileName = `${id}.mp4`;
      const existingLocalVideo = findValidGiftVideo(id, videoFileName);
      if (!existingLocalVideo) {
        continue;
      }

      const stat = fs.statSync(existingLocalVideo);
      const isAlreadyMerged = Boolean(findExistingFile([MERGED_GIFTS_DIR], videoFileName));
      const localGift: Gift = {
        id,
        name: sanitizeDisplayName(rawGift.name, id),
        categoryId,
        format: 'mp4',
        size: stat.size,
        duration,
        coverTime,
        featured: Boolean(rawGift.featured),
        width: typeof rawGift.width === 'number' ? rawGift.width : undefined,
        height: typeof rawGift.height === 'number' ? rawGift.height : undefined,
        sourceType: 'local',
        videoFileName,
        thumbnailFileName: null,
        videoUrl: isAlreadyMerged ? `/gifts/${videoFileName}` : `/api/media/videos/${videoFileName}`,
        thumbnailUrl: null,
        createdAt: typeof rawGift.createdAt === 'string' ? rawGift.createdAt : now,
        updatedAt: now,
        merged: false,
        mergedAt: null,
        mergedFilePath: null,
        videoAvailable: true,
      };
      if (isAlreadyMerged || rawGift.merged === true) {
        const mRes = mergeGiftRecord(localGift, manifest);
        if (mRes.status === 'merged') manifestUpdated = true;
      }
      lib.gifts.unshift(localGift);
      existingGiftIds.add(id);
      importedGifts += 1;
    }

    if (Array.isArray(body.folders)) {
      const existingFolders = readFolders();
      const existingFolderUrls = new Set(existingFolders.map((f) => f.url.trim()));
      const addedFolders: ResourceFolderLink[] = [];
      for (const rawFolder of body.folders) {
        if (!rawFolder || typeof rawFolder !== 'object') continue;
        const title = sanitizeDisplayName(rawFolder.title, '');
        const url = typeof rawFolder.url === 'string' ? rawFolder.url.trim() : '';
        if (!title || !isValidHttpUrl(url) || existingFolderUrls.has(url)) continue;
        existingFolderUrls.add(url);
        addedFolders.push({
          id:
            typeof rawFolder.id === 'string' && SAFE_FOLDER_ID_REGEX.test(rawFolder.id)
              ? rawFolder.id
              : `FOLDER_${Date.now().toString(36).toUpperCase()}_${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
          title,
          url,
          previewUrl:
            typeof rawFolder.previewUrl === 'string' && isValidHttpUrl(rawFolder.previewUrl)
              ? rawFolder.previewUrl.trim()
              : undefined,
          description: sanitizeDisplayName(rawFolder.description, '') || undefined,
          createdAt:
            typeof rawFolder.createdAt === 'string' ? rawFolder.createdAt : new Date().toISOString(),
        });
      }
      if (addedFolders.length > 0) {
        const mergedFolders = [...addedFolders, ...existingFolders];
        atomicWriteJson(SRC_FOLDERS_PATH, mergedFolders);
        lib.folders = mergedFolders;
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
    if (manifestUpdated) {
      writeManifest(manifest);
    }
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
      server: {
        middlewareMode: true,
        hmr: {server: httpServer},
        ws: {server: httpServer},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    const GZIP_CACHE = new Map<string, {mtimeMs: number; gzipped: Buffer; mime: string}>();
    const COMPRESSIBLE_EXT_MIME: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.webmanifest': 'application/manifest+json; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.html': 'text/html; charset=utf-8',
    };

    app.use((req, res, next) => {
      if (req.method !== 'GET' || !String(req.headers['accept-encoding'] || '').includes('gzip')) {
        next();
        return;
      }
      const cleanPath = req.path === '/' ? '/index.html' : req.path;
      const ext = path.extname(cleanPath).toLowerCase();
      const mime = COMPRESSIBLE_EXT_MIME[ext];
      if (!mime) {
        next();
        return;
      }
      const rel = cleanPath.replace(/^\/+/, '');
      const fullPath = path.resolve(distDir, rel);
      if (!fullPath.startsWith(distDir + path.sep) || !fs.existsSync(fullPath)) {
        next();
        return;
      }
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile() || stat.size < 1024 || stat.size > 6 * 1024 * 1024) {
          next();
          return;
        }
        let cached = GZIP_CACHE.get(fullPath);
        if (!cached || cached.mtimeMs !== stat.mtimeMs) {
          const raw = fs.readFileSync(fullPath);
          cached = {mtimeMs: stat.mtimeMs, gzipped: zlib.gzipSync(raw, {level: 6}), mime};
          if (GZIP_CACHE.size > 64) {
            const oldest = GZIP_CACHE.keys().next().value;
            if (oldest) GZIP_CACHE.delete(oldest);
          }
          GZIP_CACHE.set(fullPath, cached);
        }
        const base = path.basename(fullPath);
        const isImmutableAsset = fullPath.startsWith(path.resolve(distDir, 'assets') + path.sep);
        if (isImmutableAsset) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (
          base === 'index.html' ||
          base === 'sw.js' ||
          base === 'manifest.webmanifest' ||
          /^workbox-.*\.js$/.test(base)
        ) {
          res.setHeader('Cache-Control', 'no-cache');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
        res.setHeader('Content-Type', cached.mime);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.send(cached.gzipped);
      } catch {
        next();
      }
    });

    app.use('/assets', express.static(path.resolve(distDir, 'assets'), {maxAge: '365d', immutable: true}));
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'manifest.webmanifest' ||
            /^workbox-.*\.js$/.test(base)
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.use('/assets', (_req, res) => {
      res.status(404).json({error: 'الملف غير موجود'});
    });
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  // Non-blocking startup warmer for top 12 showcase gifts so first users get instant 7ms stream start
  const scheduleStartupStreamPrewarm = () => {
    setTimeout(() => {
      void (async () => {
        try {
          const lib = readLibrary();
          const featured = lib.gifts.filter((g) => g.featured);
          const targets = [...featured, ...lib.gifts]
            .filter((g, idx, arr) => arr.findIndex((x) => x.id === g.id) === idx)
            .slice(0, 12);
          const CHUNK = 4;
          for (let i = 0; i < targets.length; i += CHUNK) {
            await Promise.all(
              targets.slice(i, i + CHUNK).map(async (g) => {
                if (STREAM_HEAD_CACHE.has(g.id)) return;
                const url = resolveGiftExternalStreamUrl(g.id);
                if (!url) return;
                try {
                  const res = await fetch(url, {
                    headers: {
                      'User-Agent': 'Mozilla/5.0',
                      Range: `bytes=0-${STREAM_HEAD_CHUNK_BYTES - 1}`,
                    },
                    signal: AbortSignal.timeout(8000),
                  });
                  if (!res.ok && res.status !== 206) return;
                  const cr = res.headers.get('content-range');
                  const totalMatch = cr?.match(/\/(\d+)$/);
                  const totalSize = totalMatch
                    ? Number(totalMatch[1])
                    : Number(res.headers.get('content-length') || g.size || 0);
                  const buf = Buffer.from(await res.arrayBuffer());
                  if (buf.length > 0 && totalSize > 0) {
                    rememberHeadChunk(g.id, totalSize, buf);
                  }
                } catch {
                  // Ignore single prewarm failure
                }
              }),
            );
          }
        } catch {
          // Ignore startup prewarm errors
        }
      })();
    }, 1000);
  };

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AHMED GIFT LIBRARY server running on http://0.0.0.0:${PORT}`);
    scheduleStartupStreamPrewarm();
  });
}

startServer();
