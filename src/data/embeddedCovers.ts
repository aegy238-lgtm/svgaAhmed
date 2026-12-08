/* Auto-generated sharded embedded cover loader — all gift covers baked directly in source code */
import {EMBEDDED_COVERS_HOT} from './embeddedCoversHot';

const SHARD_SIZE = 50;
const loadedCovers = new Map<string, string>(Object.entries(EMBEDDED_COVERS_HOT));
const loadedShards = new Set<number>();
const inflightShards = new Map<number, Promise<void>>();

function parseGiftNumericId(giftId: string): number {
  const match = giftId.match(/^GIFT_(\d+)$/);
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function importCoverShard(partNum: number): Promise<{default: Record<string, string>}> | null {
  switch (partNum) {
    case 1:
      return import('./cover-parts/part-01');
    case 2:
      return import('./cover-parts/part-02');
    case 3:
      return import('./cover-parts/part-03');
    case 4:
      return import('./cover-parts/part-04');
    case 5:
      return import('./cover-parts/part-05');
    case 6:
      return import('./cover-parts/part-06');
    case 7:
      return import('./cover-parts/part-07');
    case 8:
      return import('./cover-parts/part-08');
    case 9:
      return import('./cover-parts/part-09');
    case 10:
      return import('./cover-parts/part-10');
    case 11:
      return import('./cover-parts/part-11');
    case 12:
      return import('./cover-parts/part-12');
    case 13:
      return import('./cover-parts/part-13');
    case 14:
      return import('./cover-parts/part-14');
    case 15:
      return import('./cover-parts/part-15');
    case 16:
      return import('./cover-parts/part-16');
    case 17:
      return import('./cover-parts/part-17');
    case 18:
      return import('./cover-parts/part-18');
    case 19:
      return import('./cover-parts/part-19');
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
