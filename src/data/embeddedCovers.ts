import {EMBEDDED_COVERS_HOT} from './embeddedCoversHot';

const loadedCovers = new Map<string, string>(Object.entries(EMBEDDED_COVERS_HOT));

export function getEmbeddedCoverSync(_giftId: string): string | null {
  return loadedCovers.get(_giftId) || null;
}

export async function loadEmbeddedCover(_giftId: string): Promise<string | null> {
  return loadedCovers.get(_giftId) || null;
}

export function prewarmEmbeddedCoverShards(_giftIds: string[]): void {}
