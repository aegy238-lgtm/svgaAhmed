import {spawn} from 'child_process';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.resolve(ROOT_DIR, 'public', 'gifts-manifest.json');
const PUBLIC_COVERS_DIR = path.resolve(ROOT_DIR, 'public', 'covers');
const OUT_HOT_PATH = path.resolve(ROOT_DIR, 'src', 'data', 'embeddedCoversHot.ts');
const OUT_PARTS_DIR = path.resolve(ROOT_DIR, 'src', 'data', 'cover-parts');
const OUT_LOADER_PATH = path.resolve(ROOT_DIR, 'src', 'data', 'embeddedCovers.ts');

const SHARD_SIZE = 50;

interface ManifestItem {
  id: string;
  featured?: boolean;
}

function runFfmpeg(args: string[], inputBuf?: Buffer): Promise<Buffer | null> {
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
            // ignore
          }
          resolve(null);
        }
      }, 8000);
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
        resolve(code === 0 && chunks.length > 0 ? Buffer.concat(chunks) : null);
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

async function optimizeCoverForCode(id: string): Promise<string | null> {
  const srcPath = path.resolve(PUBLIC_COVERS_DIR, `${id}.webp`);
  if (!fs.existsSync(srcPath)) return null;
  const raw = fs.readFileSync(srcPath);
  const compact = await runFfmpeg(
    [
      '-y',
      '-v',
      'error',
      '-f',
      'webp_pipe',
      '-i',
      'pipe:0',
      '-vf',
      'scale=150:-2',
      '-c:v',
      'libwebp',
      '-quality',
      '54',
      '-f',
      'webp',
      'pipe:1',
    ],
    raw,
  );
  const finalBuf = compact && compact.length >= 400 && compact.length < raw.length ? compact : raw;
  return `data:image/webp;base64,${finalBuf.toString('base64')}`;
}

function giftIdNum(id: string): number {
  const n = Number(id.replace('GIFT_', ''));
  return Number.isFinite(n) ? n : 0;
}

async function main() {
  const items = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as ManifestItem[];
  const ordered = [...items].sort((a, b) => giftIdNum(a.id) - giftIdNum(b.id));

  const dataUriById = new Map<string, string>();
  const CONCURRENCY = 16;
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= ordered.length) return;
      const item = ordered[idx];
      const uri = await optimizeCoverForCode(item.id);
      if (uri) {
        dataUriById.set(item.id, uri);
      } else {
        console.error('Missing cover for', item.id);
      }
    }
  }

  await Promise.all(Array.from({length: CONCURRENCY}, () => worker()));
  if (dataUriById.size !== ordered.length) {
    throw new Error(`Expected ${ordered.length} covers, got ${dataUriById.size}`);
  }

  // Hot covers: top featured + newest 24 so Page 1 + Visual Picks + Hero paint at 0ms
  const newestFirst = [...ordered].reverse();
  const featured = newestFirst.filter((g) => g.featured);
  const hotIds: string[] = [];
  const hotSeen = new Set<string>();
  for (const item of [...featured, ...newestFirst]) {
    if (hotSeen.has(item.id)) continue;
    hotSeen.add(item.id);
    hotIds.push(item.id);
    if (hotIds.length >= 28) break;
  }

  const hotObj: Record<string, string> = {};
  for (const id of hotIds) {
    const uri = dataUriById.get(id);
    if (uri) hotObj[id] = uri;
  }

  fs.writeFileSync(
    OUT_HOT_PATH,
    `/* Auto-generated embedded cover art for instant 0ms first-paint (Hero, Visual Picks & Page 1) */\nexport const EMBEDDED_COVERS_HOT: Record<string, string> = ${JSON.stringify(
      hotObj,
    )};\n`,
    'utf8',
  );

  // Sharded cover parts (50 IDs per shard)
  fs.rmSync(OUT_PARTS_DIR, {recursive: true, force: true});
  fs.mkdirSync(OUT_PARTS_DIR, {recursive: true});

  const maxNum = ordered.reduce((acc, item) => Math.max(acc, giftIdNum(item.id)), 0);
  const totalShards = Math.max(1, Math.ceil(maxNum / SHARD_SIZE));
  const loaderCases: string[] = [];

  for (let partNum = 1; partNum <= totalShards; partNum += 1) {
    const startId = (partNum - 1) * SHARD_SIZE + 1;
    const endId = partNum * SHARD_SIZE;
    const shardObj: Record<string, string> = {};
    let count = 0;

    for (const item of ordered) {
      const n = giftIdNum(item.id);
      if (n >= startId && n <= endId) {
        const uri = dataUriById.get(item.id);
        if (uri) {
          shardObj[item.id] = uri;
          count += 1;
        }
      }
    }

    if (count === 0) continue;
    const pad = String(partNum).padStart(2, '0');
    const filePath = path.resolve(OUT_PARTS_DIR, `part-${pad}.ts`);
    fs.writeFileSync(
      filePath,
      `/* Embedded gift cover shard ${partNum} (IDs ${startId}..${endId}) */\nconst COVERS_PART_${pad}: Record<string, string> = ${JSON.stringify(
        shardObj,
      )};\nexport default COVERS_PART_${pad};\n`,
      'utf8',
    );
    loaderCases.push(
      `    case ${partNum}:\n      return import('./cover-parts/part-${pad}');`,
    );
  }

  const loaderCode = `/* Auto-generated sharded embedded cover loader — all gift covers baked directly in source code */
import {EMBEDDED_COVERS_HOT} from './embeddedCoversHot';

const SHARD_SIZE = ${SHARD_SIZE};
const loadedCovers = new Map<string, string>(Object.entries(EMBEDDED_COVERS_HOT));
const loadedShards = new Set<number>();
const inflightShards = new Map<number, Promise<void>>();

function parseGiftNumericId(giftId: string): number {
  const match = giftId.match(/^GIFT_(\\d+)$/);
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function importCoverShard(partNum: number): Promise<{default: Record<string, string>}> | null {
  switch (partNum) {
${loaderCases.join('\n')}
    default:
      return null;
  }
}

export function getEmbeddedCoverSync(giftId: string): string | null {
  return loadedCovers.get(giftId) ?? null;
}

export function getEmbeddedCoverShardNumber(giftId: string): number {
  const n = parseGiftNumericId(giftId);
  return n > 0 ? Math.ceil(n / SHARD_SIZE) : 0;
}

export async function loadEmbeddedCover(giftId: string): Promise<string | null> {
  const syncHit = loadedCovers.get(giftId);
  if (syncHit) return syncHit;

  const partNum = getEmbeddedCoverShardNumber(giftId);
  if (partNum <= 0) return null;
  if (loadedShards.has(partNum)) return loadedCovers.get(giftId) ?? null;

  let task = inflightShards.get(partNum);
  if (!task) {
    const loader = importCoverShard(partNum);
    if (!loader) return null;
    task = loader
      .then((mod) => {
        const entries = mod?.default;
        if (entries && typeof entries === 'object') {
          for (const [id, dataUri] of Object.entries(entries)) {
            if (typeof dataUri === 'string' && dataUri.startsWith('data:image/')) {
              loadedCovers.set(id, dataUri);
            }
          }
        }
        loadedShards.add(partNum);
      })
      .catch(() => {
        // Ignore transient shard load failures
      })
      .finally(() => {
        inflightShards.delete(partNum);
      });
    inflightShards.set(partNum, task);
  }

  await task;
  return loadedCovers.get(giftId) ?? null;
}

export function prewarmEmbeddedCoverShards(giftIds: string[]): void {
  const seenShards = new Set<number>();
  for (const id of giftIds) {
    if (loadedCovers.has(id)) continue;
    const partNum = getEmbeddedCoverShardNumber(id);
    if (partNum > 0 && !loadedShards.has(partNum) && !seenShards.has(partNum)) {
      seenShards.add(partNum);
      void loadEmbeddedCover(id);
    }
  }
}
`;

  fs.writeFileSync(OUT_LOADER_PATH, loaderCode, 'utf8');

  let totalB64Bytes = fs.statSync(OUT_HOT_PATH).size;
  for (const f of fs.readdirSync(OUT_PARTS_DIR)) {
    totalB64Bytes += fs.statSync(path.resolve(OUT_PARTS_DIR, f)).size;
  }

  console.log('BAKED EMBEDDED COVERS:', {
    gifts: dataUriById.size,
    hotCount: hotIds.length,
    hotSizeKB: Math.round(fs.statSync(OUT_HOT_PATH).size / 1024),
    shards: loaderCases.length,
    totalCodeMB: (totalB64Bytes / (1024 * 1024)).toFixed(2),
  });
}

main();
