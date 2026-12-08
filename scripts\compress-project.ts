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
const PACKED_THUMBS_DIR = path.resolve(PUBLIC_DIR, 'thumbs');
const PUBLIC_MANIFEST_PATH = path.resolve(PUBLIC_DIR, 'gifts-manifest.json');

const SRC_DATA_DIR = path.resolve(ROOT_DIR, 'src', 'data');
const SRC_EMBEDDED_TS_PATH = path.resolve(SRC_DATA_DIR, 'embeddedGifts.ts');
const SRC_GIFTS_JSON_PATH = path.resolve(SRC_DATA_DIR, 'gifts.json');
const SRC_ASSETS_DIR = path.resolve(ROOT_DIR, 'src', 'assets');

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
    dirSize(STORAGE_DIR) +
    dirSize(PUBLIC_DIR) +
    dirSize(SRC_ASSETS_DIR) +
    fs
      .readdirSync(ROOT_DIR)
      .filter((f) => /\.zip$/i.test(f))
      .reduce((acc, f) => acc + fs.statSync(path.join(ROOT_DIR, f)).size, 0);

  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) as {
    nextSequence: number;
    categories: unknown[];
    gifts: Gift[];
    folders?: unknown[];
  };
  const manifest: MergedGiftEntry[] = fs.existsSync(PUBLIC_MANIFEST_PATH)
    ? JSON.parse(fs.readFileSync(PUBLIC_MANIFEST_PATH, 'utf8'))
    : [];
  const manifestById = new Map(manifest.map((m) => [m.id, m]));

  // 1) Remove unused AI Studio static screenshots/recordings, unused src/assets, and orphan root .zip archives
  removeIfExists(path.resolve(PUBLIC_DIR, 'assets'));
  removeIfExists(SRC_ASSETS_DIR);
  removeIfExists(TMP_DIR);
  fs.mkdirSync(TMP_DIR, {recursive: true});

  for (const entry of fs.readdirSync(ROOT_DIR)) {
    if (/\.zip$/i.test(entry)) {
      removeIfExists(path.resolve(ROOT_DIR, entry));
    }
  }
  if (fs.existsSync(path.resolve(ROOT_DIR, 'package-lock.json'))) {
    removeIfExists(path.resolve(ROOT_DIR, 'bun.lock'));
  }

  const activeLocalIds = new Set(
    db.gifts.filter((g) => g.sourceType !== 'external').map((g) => g.id),
  );
  const activeAllIds = new Set(db.gifts.map((g) => g.id));

  let dedupedCount = 0;
  let compressedVideos = 0;
  let compressedThumbs = 0;
  let thumbSavedBytes = 0;

  // Unpack any missing thumbnails from packed packs into public/thumbnails before pruning packs
  if (fs.existsSync(PACKED_THUMBS_DIR)) {
    fs.mkdirSync(PUBLIC_THUMBS_DIR, {recursive: true});
    for (const file of fs.readdirSync(PACKED_THUMBS_DIR)) {
      if (!/^pack-\d+\.json$/i.test(file)) continue;
      try {
        const pack = JSON.parse(
          fs.readFileSync(path.join(PACKED_THUMBS_DIR, file), 'utf8'),
        ) as Record<string, string>;
        for (const [id, b64] of Object.entries(pack)) {
          if (!activeAllIds.has(id) || typeof b64 !== 'string') continue;
          const outPath = path.resolve(PUBLIC_THUMBS_DIR, `${id}.jpg`);
          if (!fs.existsSync(outPath)) {
            fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
          }
        }
      } catch {
        // Ignore malformed pack file
      }
    }
  }

  // 2) Prune orphaned MP4s in public/gifts and storage/uploads (e.g. external gifts with leftover local files)
  for (const dir of [PUBLIC_GIFTS_DIR, UPLOADS_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      const id = entry.replace(/\.mp4$/i, '');
      if (!activeLocalIds.has(id)) {
        removeIfExists(path.join(dir, entry));
        dedupedCount += 1;
      }
    }
    if (fs.readdirSync(dir).length === 0 && dir === PUBLIC_GIFTS_DIR) {
      removeIfExists(dir);
    }
  }

  // 3) Prune orphaned thumbnails not belonging to any active gift
  for (const dir of [PUBLIC_THUMBS_DIR, THUMBNAILS_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      const id = entry.replace(/\.(jpg|jpeg|png|webp)$/i, '');
      if (!activeAllIds.has(id)) {
        removeIfExists(path.join(dir, entry));
        dedupedCount += 1;
      }
    }
  }

  const orderedGifts = [...db.gifts].reverse();
  const thumbTargets: string[] = [];

  for (const gift of orderedGifts) {
    const publicThumb = path.resolve(PUBLIC_THUMBS_DIR, `${gift.id}.jpg`);
    const uploadThumb = path.resolve(THUMBNAILS_DIR, `${gift.id}.jpg`);

    if (gift.merged && fs.existsSync(publicThumb) && fs.existsSync(uploadThumb)) {
      fs.unlinkSync(uploadThumb);
      dedupedCount += 1;
    }

    const activeThumb = fs.existsSync(publicThumb)
      ? publicThumb
      : fs.existsSync(uploadThumb)
        ? uploadThumb
        : null;
    if (activeThumb) {
      thumbTargets.push(activeThumb);
    }

    if (gift.sourceType === 'external') continue;

    const publicVideo = path.resolve(PUBLIC_GIFTS_DIR, `${gift.id}.mp4`);
    const uploadVideo = path.resolve(UPLOADS_DIR, `${gift.id}.mp4`);

    if (gift.merged && fs.existsSync(publicVideo) && fs.existsSync(uploadVideo)) {
      fs.unlinkSync(uploadVideo);
      dedupedCount += 1;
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
      } else {
        removeIfExists(tmpOut);
      }
    }
  }

  // 4) Perceptually compress all thumbnails concurrently (progressive 200p, quality 63, metadata stripped)
  const CONCURRENCY = 8;
  let idx = 0;
  async function thumbWorker() {
    while (true) {
      const cur = idx++;
      if (cur >= thumbTargets.length) break;
      const tRes = await compressThumbnailJpeg(thumbTargets[cur]);
      if (tRes.savedBytes > 0) {
        compressedThumbs += 1;
        thumbSavedBytes += tRes.savedBytes;
      }
    }
  }
  await Promise.all(Array.from({length: CONCURRENCY}, () => thumbWorker()));

  // 5) Remove duplicate Base64 public/thumbs packs when every thumbnail exists directly in public/thumbnails
  const allThumbsOnDisk = db.gifts.every((g) =>
    fs.existsSync(path.resolve(PUBLIC_THUMBS_DIR, `${g.id}.jpg`)),
  );
  if (allThumbsOnDisk && fs.existsSync(PACKED_THUMBS_DIR)) {
    removeIfExists(PACKED_THUMBS_DIR);
    dedupedCount += 1;
  }

  removeIfExists(TMP_DIR);

  // 6) Sync compact JSON & direct embeddedGifts.ts
  fs.writeFileSync(DB_PATH, JSON.stringify(db));
  fs.writeFileSync(PUBLIC_MANIFEST_PATH, JSON.stringify(manifest));
  fs.writeFileSync(SRC_GIFTS_JSON_PATH, JSON.stringify(manifest));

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
    dirSize(STORAGE_DIR) + dirSize(PUBLIC_DIR) + dirSize(SRC_ASSETS_DIR);

  console.log('\n--- PROJECT COMPRESSION SUMMARY ---');
  console.log(`Deduped/pruned    : ${dedupedCount}`);
  console.log(`Compressed videos : ${compressedVideos}`);
  console.log(`Compressed thumbs : ${compressedThumbs} (saved ${(thumbSavedBytes / (1024 * 1024)).toFixed(2)} MB)`);
  console.log(`Assets Before     : ${(beforeProjectAssetsBytes / (1024 * 1024)).toFixed(2)} MB`);
  console.log(`Assets After      : ${(afterProjectAssetsBytes / (1024 * 1024)).toFixed(2)} MB`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
