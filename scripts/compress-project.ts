import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {
  compressThumbnailJpeg,
  optimizeMp4WithQualityGuard,
} from '../server/videoOptimizer.ts';
import type {Gift, MergedGiftEntry} from '../src/types/gift.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const STORAGE_DIR = path.resolve(ROOT_DIR, 'storage');
const UPLOADS_DIR = path.resolve(STORAGE_DIR, 'uploads');
const THUMBNAILS_DIR = path.resolve(STORAGE_DIR, 'thumbnails');
const TMP_DIR = path.resolve(STORAGE_DIR, 'tmp');
const DB_PATH = path.resolve(STORAGE_DIR, 'library.json');

const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');
const PUBLIC_GIFTS_DIR = path.resolve(PUBLIC_DIR, 'gifts');
const PUBLIC_THUMBS_DIR = path.resolve(PUBLIC_DIR, 'thumbnails');
const PUBLIC_MANIFEST_PATH = path.resolve(PUBLIC_DIR, 'gifts-manifest.json');
const UNUSED_AISTUDIO_ASSETS = path.resolve(PUBLIC_DIR, 'assets', 'aistudio');

const SRC_DATA_DIR = path.resolve(ROOT_DIR, 'src', 'data');
const SRC_EMBEDDED_TS_PATH = path.resolve(SRC_DATA_DIR, 'embeddedGifts.ts');
const SRC_ASSETS_GIFTS_DIR = path.resolve(ROOT_DIR, 'src', 'assets', 'gifts');
const SRC_ASSETS_THUMBS_DIR = path.resolve(ROOT_DIR, 'src', 'assets', 'thumbnails');

function dirSize(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, {withFileTypes: true})) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) total += dirSize(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

function removeIfExists(p: string) {
  try {
    if (fs.existsSync(p)) fs.rmSync(p, {recursive: true, force: true});
  } catch {
    // Ignore cleanup errors
  }
}

async function run() {
  fs.mkdirSync(TMP_DIR, {recursive: true});

  const beforeProjectAssetsBytes =
    dirSize(STORAGE_DIR) + dirSize(PUBLIC_DIR) + dirSize(SRC_ASSETS_GIFTS_DIR) + dirSize(SRC_ASSETS_THUMBS_DIR);

  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) as {
    nextSequence: number;
    categories: unknown[];
    gifts: Gift[];
  };
  const manifest: MergedGiftEntry[] = fs.existsSync(PUBLIC_MANIFEST_PATH)
    ? JSON.parse(fs.readFileSync(PUBLIC_MANIFEST_PATH, 'utf8'))
    : [];
  const manifestById = new Map(manifest.map((m) => [m.id, m]));

  // 1) Remove unused static screenshots & duplicate src/assets media
  removeIfExists(UNUSED_AISTUDIO_ASSETS);
  removeIfExists(path.resolve(PUBLIC_DIR, 'assets'));
  removeIfExists(SRC_ASSETS_GIFTS_DIR);
  removeIfExists(SRC_ASSETS_THUMBS_DIR);
  removeIfExists(TMP_DIR);
  fs.mkdirSync(TMP_DIR, {recursive: true});

  let dedupedCount = 0;
  let compressedVideos = 0;
  let compressedThumbs = 0;

  // Batch process optional start/end arguments for fast incremental runs
  const startArg = Number(process.argv[2] || 1);
  const endArg = Number(process.argv[3] || db.gifts.length);

  const orderedGifts = [...db.gifts].reverse(); // oldest -> newest (GIFT_000001..N)
  for (let idx = 0; idx < orderedGifts.length; idx += 1) {
    const num = idx + 1;
    if (num < startArg || num > endArg) continue;

    const gift = orderedGifts[idx];
    if (gift.sourceType === 'external') continue;

    const publicVideo = path.resolve(PUBLIC_GIFTS_DIR, `${gift.id}.mp4`);
    const uploadVideo = path.resolve(UPLOADS_DIR, `${gift.id}.mp4`);
    const publicThumb = path.resolve(PUBLIC_THUMBS_DIR, `${gift.id}.jpg`);
    const uploadThumb = path.resolve(THUMBNAILS_DIR, `${gift.id}.jpg`);

    // Deduplicate merged storage files
    if (gift.merged && fs.existsSync(publicVideo) && fs.existsSync(uploadVideo)) {
      fs.unlinkSync(uploadVideo);
      dedupedCount += 1;
    }
    if (gift.merged && fs.existsSync(publicThumb) && fs.existsSync(uploadThumb)) {
      fs.unlinkSync(uploadThumb);
    }

    const activeVideo = fs.existsSync(publicVideo)
      ? publicVideo
      : fs.existsSync(uploadVideo)
        ? uploadVideo
        : null;

    if (activeVideo && (!gift.height || gift.height > 540)) {
      const tmpOut = path.resolve(TMP_DIR, `${gift.id}.cmp.mp4`);
      const beforeSize = fs.statSync(activeVideo).size;
      const res = await optimizeMp4WithQualityGuard(activeVideo, tmpOut, {
        compactMode: true,
      });
      if (res.optimizedSize < beforeSize) {
        fs.renameSync(tmpOut, activeVideo);
        compressedVideos += 1;
        gift.originalSize = gift.originalSize || res.originalSize;
        gift.size = res.optimizedSize;
        gift.optimized = true;
        gift.savedPercent = Number(
          (((gift.originalSize - gift.size) / Math.max(1, gift.originalSize)) * 100).toFixed(1),
        );
        if (res.ssim !== null) gift.ssim = res.ssim;
        if (res.width > 0) gift.width = res.width;
        if (res.height > 0) gift.height = res.height;

        const mEntry = manifestById.get(gift.id);
        if (mEntry) {
          mEntry.size = gift.size;
          mEntry.originalSize = gift.originalSize;
          mEntry.optimized = true;
          mEntry.savedPercent = gift.savedPercent;
          mEntry.width = gift.width;
          mEntry.height = gift.height;
        }
        console.log(
          `${gift.id}: ${(beforeSize / 1024).toFixed(0)}KB -> ${(res.optimizedSize / 1024).toFixed(0)}KB (total -${gift.savedPercent}%) | SSIM=${res.ssim} | ${res.width}x${res.height}`,
        );
      } else {
        removeIfExists(tmpOut);
      }
    }

    const activeThumb = fs.existsSync(publicThumb)
      ? publicThumb
      : fs.existsSync(uploadThumb)
        ? uploadThumb
        : null;
    if (activeThumb) {
      const tRes = await compressThumbnailJpeg(activeThumb);
      if (tRes.savedBytes > 0) compressedThumbs += 1;
    }
  }

  removeIfExists(TMP_DIR);

  // Sync compact JSON & direct embeddedGifts.ts
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
  fs.writeFileSync(PUBLIC_MANIFEST_PATH, JSON.stringify(manifest));

  const rows = manifest.map((entry) => {
    const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file);
    const directFile = isExternal ? entry.file : `/gifts/${entry.id}.mp4`;
    const flags =
      (entry.featured ? 1 : 0) |
      (!isExternal ? 2 : 0) |
      (entry.thumbnail === null ? 4 : 0);
    return `  [${JSON.stringify(entry.id)},${JSON.stringify(entry.name)},${JSON.stringify(entry.categoryId || 'animated-gifts')},${JSON.stringify(directFile)},${Number(entry.size || 0)},${Number(entry.duration || 0)},${Number(entry.width || 0)},${Number(entry.height || 0)},${JSON.stringify(entry.mergedAt || '')},${flags}],`;
  });

  const embeddedContent = [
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
  ].join('\n');

  fs.writeFileSync(SRC_EMBEDDED_TS_PATH, embeddedContent);

  const afterProjectAssetsBytes =
    dirSize(STORAGE_DIR) + dirSize(PUBLIC_DIR) + dirSize(SRC_ASSETS_GIFTS_DIR) + dirSize(SRC_ASSETS_THUMBS_DIR);

  console.log('\n--- PROJECT COMPRESSION SUMMARY ---');
  console.log(`Deduped files     : ${dedupedCount}`);
  console.log(`Compressed videos : ${compressedVideos}`);
  console.log(`Compressed thumbs : ${compressedThumbs}`);
  console.log(`Assets Before     : ${(beforeProjectAssetsBytes / (1024 * 1024)).toFixed(2)} MB`);
  console.log(`Assets After      : ${(afterProjectAssetsBytes / (1024 * 1024)).toFixed(2)} MB`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
