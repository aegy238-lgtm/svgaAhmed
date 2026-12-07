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
const PUBLIC_MANIFEST_PATH = path.resolve(PUBLIC_DIR, 'gifts-manifest.json');
const SRC_DATA_DIR = path.resolve(ROOT_DIR, 'src', 'data');
const SRC_MANIFEST_PATH = path.resolve(SRC_DATA_DIR, 'gifts.json');

const GIFT_ID_REGEX = /^GIFT_\d{6,}$/;
const SAFE_MEDIA_REGEX = /^[A-Za-z0-9_-]+\.(mp4|jpg|jpeg|png|webp)$/;
const SAFE_CATEGORY_ID_REGEX = /^[a-z0-9-]{2,64}$/;

interface StoredLibrary {
  nextSequence: number;
  categories: Category[];
  gifts: Gift[];
}

const DEFAULT_CATEGORIES: Omit<Category, 'createdAt'>[] = [
  {id: 'animated-gifts', name: 'الهدايا المتحركة', isDefault: true},
  {id: 'cars', name: 'السيارات', isDefault: true},
  {id: 'entry-effects', name: 'تأثيرات الدخول', isDefault: true},
  {id: 'avatar-frames', name: 'إطارات الصور', isDefault: true},
  {id: 'vip-badges', name: 'شارات VIP', isDefault: true},
  {id: 'level-badges', name: 'شارات المستويات', isDefault: true},
  {id: 'chat-bubbles', name: 'فقاعات المحادثة', isDefault: true},
  {id: 'profile-effects', name: 'تأثيرات الصفحة الشخصية', isDefault: true},
  {id: 'name-frames', name: 'إطارات الأسماء', isDefault: true},
  {id: 'other-gifts', name: 'هدايا أخرى', isDefault: true},
];

function ensureDirectories() {
  for (const dir of [
    STORAGE_DIR,
    UPLOADS_DIR,
    THUMBNAILS_DIR,
    TMP_UPLOAD_DIR,
    PUBLIC_DIR,
    MERGED_GIFTS_DIR,
    SRC_DATA_DIR,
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
    if (!fs.existsSync(PUBLIC_MANIFEST_PATH)) {
      atomicWriteJson(PUBLIC_MANIFEST_PATH, []);
      atomicWriteJson(SRC_MANIFEST_PATH, []);
      return [];
    }
    const raw = fs.readFileSync(PUBLIC_MANIFEST_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeManifest(entries: MergedGiftEntry[]) {
  atomicWriteJson(PUBLIC_MANIFEST_PATH, entries);
  atomicWriteJson(SRC_MANIFEST_PATH, entries);
}

function readLibrary(): StoredLibrary {
  ensureDirectories();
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
        ? parsed.categories
        : DEFAULT_CATEGORIES.map((c) => ({...c, createdAt: now}));
    const gifts = Array.isArray(parsed.gifts) ? parsed.gifts : [];
    const nextSequence =
      typeof parsed.nextSequence === 'number' && Number.isFinite(parsed.nextSequence) && parsed.nextSequence >= 1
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
    const fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, header, 0, 64, 0);
    fs.closeSync(fd);
    if (bytesRead < 12) return false;
    // Standard ISO BMFF / MP4 signature contains 'ftyp' at bytes 4..8 (or within first 32 bytes)
    if (header.subarray(4, 8).toString('ascii') === 'ftyp') return true;
    return header.subarray(0, Math.min(bytesRead, 32)).includes(Buffer.from('ftyp', 'ascii'));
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
    // JPEG: FF D8 FF
    if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return true;
    // PNG: 89 50 4E 47
    if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) return true;
    // WEBP: RIFF....WEBP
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

function buildLibraryResponse() {
  const lib = readLibrary();
  const manifest = readManifest();
  const manifestById = new Map(manifest.map((entry) => [entry.id, entry]));

  let dirty = false;
  const gifts = lib.gifts.map((gift) => {
    const manifestEntry = manifestById.get(gift.id);
    const expectedMergedPath = resolveSafePath(MERGED_GIFTS_DIR, `${gift.id}.mp4`);
    const actuallyMerged = Boolean(manifestEntry && fs.existsSync(expectedMergedPath));
    const mergedFilePath = actuallyMerged ? `/gifts/${gift.id}.mp4` : null;

    if (gift.merged !== actuallyMerged || gift.mergedFilePath !== mergedFilePath) {
      dirty = true;
      return {
        ...gift,
        merged: actuallyMerged,
        mergedFilePath,
        mergedAt: actuallyMerged ? gift.mergedAt ?? manifestEntry?.mergedAt ?? new Date().toISOString() : null,
      };
    }
    return gift;
  });

  if (dirty) {
    lib.gifts = gifts;
    saveLibrary(lib);
  }

  const totalSizeBytes = gifts.reduce((acc, g) => acc + (g.size || 0), 0);
  const mergedGifts = gifts.filter((g) => g.merged).length;

  return {
    nextSequence: lib.nextSequence,
    categories: lib.categories,
    gifts,
    manifest,
    stats: {
      totalGifts: gifts.length,
      mergedGifts,
      totalSizeBytes,
      categoriesCount: lib.categories.length,
    },
  };
}

function mergeGiftRecord(gift: Gift, manifest: MergedGiftEntry[]): {
  status: 'merged' | 'duplicate' | 'missing_source';
  entry?: MergedGiftEntry;
} {
  if (manifest.some((item) => item.id === gift.id)) {
    return {status: 'duplicate'};
  }

  const sourcePath = resolveSafePath(UPLOADS_DIR, gift.videoFileName);
  if (!fs.existsSync(sourcePath)) {
    return {status: 'missing_source'};
  }

  const targetFileName = `${gift.id}.mp4`;
  const targetPath = resolveSafePath(MERGED_GIFTS_DIR, targetFileName);
  fs.copyFileSync(sourcePath, targetPath);

  const now = new Date().toISOString();
  const entry: MergedGiftEntry = {
    id: gift.id,
    name: gift.name,
    format: 'mp4',
    file: `/gifts/${targetFileName}`,
    categoryId: gift.categoryId,
    size: gift.size,
    duration: gift.duration,
    mergedAt: now,
  };

  manifest.push(entry);
  gift.merged = true;
  gift.mergedAt = now;
  gift.mergedFilePath = entry.file;

  return {status: 'merged', entry};
}

async function startServer() {
  ensureDirectories();

  const app = express();
  app.use(express.json({limit: '10mb'}));

  const upload = multer({
    dest: TMP_UPLOAD_DIR,
    limits: {
      fileSize: 150 * 1024 * 1024, // 150 MB max per video
      files: 2,
    },
  });

  // Serve merged gifts folder & manifest directly
  app.use(
    '/gifts',
    express.static(MERGED_GIFTS_DIR, {
      acceptRanges: true,
      maxAge: '1d',
    }),
  );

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

    let filePath: string;
    try {
      filePath = resolveSafePath(UPLOADS_DIR, filename);
    } catch {
      res.status(400).json({error: 'مسار غير مسموح'});
      return;
    }

    if (!fs.existsSync(filePath)) {
      res.status(404).json({error: 'ملف الفيديو غير موجود'});
      return;
    }

    const stat = fs.statSync(filePath);
    const fileSize = stat.size;
    const range = req.headers.range;

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');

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
      fs.createReadStream(filePath, {start, end}).pipe(res);
    } else {
      res.setHeader('Content-Length', String(fileSize));
      fs.createReadStream(filePath).pipe(res);
    }
  });

  // Serve extracted JPEG/PNG/WebP thumbnails
  app.get('/api/media/thumbnails/:filename', (req, res) => {
    const {filename} = req.params;
    if (!SAFE_MEDIA_REGEX.test(filename) || filename.endsWith('.mp4')) {
      res.status(400).json({error: 'اسم الصورة المصغرة غير صالح'});
      return;
    }

    let filePath: string;
    try {
      filePath = resolveSafePath(THUMBNAILS_DIR, filename);
    } catch {
      res.status(400).json({error: 'مسار غير مسموح'});
      return;
    }

    if (!fs.existsSync(filePath)) {
      res.status(404).json({error: 'الصورة المصغرة غير موجودة'});
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.sendFile(filePath);
  });

  // GET full library
  app.get('/api/library', (_req, res) => {
    res.json(buildLibraryResponse());
  });

  // GET project manifest
  app.get('/api/manifest', (_req, res) => {
    res.json({
      filePath: 'public/gifts-manifest.json',
      codePath: 'src/data/gifts.json',
      giftsDir: 'public/gifts/',
      entries: readManifest(),
    });
  });

  // POST upload single MP4 + optional thumbnail (frontend loops for multi-file batch uploads with live progress)
  app.post(
    '/api/gifts/upload',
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

        const defaultName = path.basename(videoFile.originalname, path.extname(videoFile.originalname)) || id;
        const name = sanitizeDisplayName(req.body?.name, defaultName);

        const requestedCategoryId = typeof req.body?.categoryId === 'string' ? req.body.categoryId : '';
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
        const width = Number.isFinite(parsedWidth) && parsedWidth > 0 ? Math.round(parsedWidth) : undefined;
        const height = Number.isFinite(parsedHeight) && parsedHeight > 0 ? Math.round(parsedHeight) : undefined;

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

  // PATCH edit gift metadata
  app.patch('/api/gifts/:id', (req, res) => {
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

    gift.updatedAt = new Date().toISOString();
    saveLibrary(lib);

    // Keep merged project manifest in sync if already merged
    if (gift.merged) {
      const manifest = readManifest();
      const idx = manifest.findIndex((m) => m.id === gift.id);
      if (idx !== -1) {
        manifest[idx] = {
          ...manifest[idx],
          name: gift.name,
          categoryId: gift.categoryId,
        };
        writeManifest(manifest);
      }
    }

    res.json({message: 'تم تحديث بيانات الهدية بنجاح', gift});
  });

  // DELETE gift (removes uploaded file, thumbnail, and merged copy if present)
  app.delete('/api/gifts/:id', (req, res) => {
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

  // POST MERGE SINGLE GIFT TO CODE
  app.post('/api/gifts/:id/merge', (req, res) => {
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
      res.status(404).json({
        error: `ملف الفيديو الأصلي للهدية ${gift.id} غير موجود في التخزين`,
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

  // DELETE UNMERGE SINGLE GIFT FROM CODE (keeps gift in library)
  app.delete('/api/gifts/:id/merge', (req, res) => {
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

  // POST MERGE ALL GIFTS TO CODE
  app.post('/api/gifts/merge-all', (_req, res) => {
    const lib = readLibrary();
    const manifest = readManifest();

    let mergedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const gift of lib.gifts) {
      const result = mergeGiftRecord(gift, manifest);
      if (result.status === 'merged') {
        mergedCount += 1;
      } else if (result.status === 'duplicate') {
        skippedCount += 1;
      } else {
        failedCount += 1;
      }
    }

    if (mergedCount > 0) {
      writeManifest(manifest);
      saveLibrary(lib);
    }

    res.json({
      message:
        mergedCount > 0
          ? `تم دمج ${mergedCount} هدية جديدة في الكود بنجاح` +
            (skippedCount > 0 ? ` (وتخطي ${skippedCount} مدمجة مسبقاً لمنع التكرار)` : '')
          : 'جميع الهدايا مدمجة بالفعل في المشروع ولا توجد هدايا جديدة للدمج',
      mergedCount,
      skippedCount,
      failedCount,
      manifestCount: manifest.length,
    });
  });

  // CATEGORIES CRUD
  app.post('/api/categories', (req, res) => {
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
    const category: Category = {
      id: createCategorySlug(name, existingIds),
      name,
      isDefault: false,
      createdAt: new Date().toISOString(),
    };

    lib.categories.push(category);
    saveLibrary(lib);
    res.status(201).json({message: `تم إنشاء التصنيف "${name}"`, category});
  });

  app.patch('/api/categories/:id', (req, res) => {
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
    saveLibrary(lib);
    res.json({message: 'تم تعديل اسم التصنيف بنجاح', category});
  });

  app.delete('/api/categories/:id', (req, res) => {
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

  // BACKUP EXPORT
  app.get('/api/backup/export', (_req, res) => {
    const state = buildLibraryResponse();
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

  // BACKUP IMPORT
  app.post('/api/backup/import', (req, res) => {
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
          isDefault: Boolean(rawCat.isDefault),
          createdAt: typeof rawCat.createdAt === 'string' ? rawCat.createdAt : new Date().toISOString(),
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
        if (!fs.existsSync(videoPath)) {
          // Only import gift metadata when its media file exists or allow metadata restore if user keeps uploads folder
          continue;
        }

        const thumbFileName = `${id}.jpg`;
        const hasThumb = fs.existsSync(resolveSafePath(THUMBNAILS_DIR, thumbFileName));
        const categoryId = existingCatIds.has(String(rawGift.categoryId))
          ? String(rawGift.categoryId)
          : lib.categories[0]?.id ?? 'other-gifts';

        const stat = fs.statSync(videoPath);
        const duration =
          typeof rawGift.duration === 'number' && Number.isFinite(rawGift.duration) && rawGift.duration >= 0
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
      message: `تم الاستيراد: ${importedCategories} تصنيف و ${importedGifts} هدية` +
        (skippedDuplicates > 0 ? ` (تم تخطي ${skippedDuplicates} مكرر)` : ''),
      importedCategories,
      importedGifts,
      skippedDuplicates,
    });
  });

  // Multer & global API error handler
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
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
  });

  // Vite middleware for dev, static dist for prod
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
