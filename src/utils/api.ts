import {createDefaultCategories} from '../data/defaultCategories';
import {EMBEDDED_GIFTS, type EmbeddedGiftEntry} from '../data/embeddedGifts';
import bakedFolders from '../data/folders.json';
import mediaConfig from '../data/mediaConfig.json';
import type {
  Category,
  Gift,
  LibraryData,
  MediaConfig,
  MergedGiftEntry,
  ResourceFolderLink,
} from '../types/gift';
import {inferGiftFormat} from './media';
import {readCachedLibrarySnapshot, saveCachedLibrarySnapshot} from './phoneCache';
import {getAdminHeaders} from './studioActivationClient';

const FALLBACK_CATEGORIES = createDefaultCategories();

export const RESOLVED_EMBEDDED_GIFTS: EmbeddedGiftEntry[] = Array.isArray(EMBEDDED_GIFTS)
  ? EMBEDDED_GIFTS
  : [];

function getStaticCdnBaseUrl(): string {
  const raw = (mediaConfig as Partial<MediaConfig>)?.cdnBaseUrl;
  return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
}

function resolveStaticUrl(pathOrUrl: string | null | undefined, cdnBaseUrl: string): string {
  if (!pathOrUrl) return '';
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  if (!cdnBaseUrl) return pathOrUrl;
  const cleanRel = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${cdnBaseUrl}${cleanRel}`;
}

function embeddedEntryToGift(
  entry: EmbeddedGiftEntry,
  cdnBaseUrl: string,
  fallbackNow: string,
): Gift {
  const isExternal = entry.sourceType === 'external' || /^https?:\/\//i.test(entry.file || '');
  const rawVideo = entry.embeddedVideoUrl || entry.file || `/gifts/${entry.id}.mp4`;
  const format = inferGiftFormat(rawVideo, entry.format);
  const videoUrl = isExternal ? rawVideo : resolveStaticUrl(rawVideo, cdnBaseUrl) || rawVideo;
  const fallbackVideoUrl = !isExternal && videoUrl !== rawVideo ? rawVideo : undefined;
  const stamp = entry.mergedAt || fallbackNow;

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
    sourceType: isExternal ? ('external' as const) : ('local' as const),
    externalVideoUrl: isExternal ? rawVideo : null,
    videoFileName: `${entry.id}.${format}`,
    thumbnailFileName: null,
    videoUrl,
    fallbackVideoUrl,
    thumbnailUrl: null,
    createdAt: stamp,
    updatedAt: stamp,
    merged: true,
    mergedAt: stamp,
    mergedFilePath: rawVideo,
    videoAvailable: true,
  };
}

function buildBakedFallbackLibrary(): LibraryData {
  const cdnBaseUrl = getStaticCdnBaseUrl();
  const now = new Date().toISOString();
  const gifts = RESOLVED_EMBEDDED_GIFTS
    .map((entry) => {
      const g = embeddedEntryToGift(entry, cdnBaseUrl, now);
      if (g.categoryId === 'vip-badges') {
        g.featured = false;
      }
      return g;
    })
    .reverse();

  const folders = (Array.isArray(bakedFolders) ? bakedFolders : []) as ResourceFolderLink[];

  return {
    isDevMode: false,
    nextSequence: gifts.length + 1,
    cdnBaseUrl,
    categories: FALLBACK_CATEGORIES,
    gifts,
    manifest: [],
    folders,
    stats: {
      totalGifts: gifts.length,
      mergedGifts: gifts.length,
      totalSizeBytes: gifts.reduce((acc, g) => acc + g.size, 0),
      totalOriginalSizeBytes: gifts.reduce((acc, g) => acc + (g.originalSize || g.size), 0),
      optimizedGifts: gifts.filter((g) => g.optimized).length,
      categoriesCount: FALLBACK_CATEGORIES.length,
    },
  };
}

export function getEmbeddedLibrarySync(): LibraryData {
  return buildBakedFallbackLibrary();
}

export async function getCachedOrEmbeddedLibrary(): Promise<LibraryData> {
  const embedded = buildBakedFallbackLibrary();
  const cached = await readCachedLibrarySnapshot();

  const byId = new Map<string, Gift>();
  for (const g of embedded.gifts) {
    if (g.categoryId === 'vip-badges') g.featured = false;
    byId.set(g.id, g);
  }
  if (cached && Array.isArray(cached.gifts)) {
    for (const g of cached.gifts) {
      if (g.categoryId === 'vip-badges') g.featured = false;
      if (!byId.has(g.id)) {
        byId.set(g.id, g);
      }
    }
  }

  const mergedGifts = Array.from(byId.values());
  const categories =
    cached?.categories && cached.categories.length > 0 ? cached.categories : embedded.categories;
  const folders =
    Array.isArray(cached?.folders) && cached.folders.length > 0 ? cached.folders : embedded.folders;

  return {
    isDevMode: false,
    nextSequence: mergedGifts.length + 1,
    cdnBaseUrl: embedded.cdnBaseUrl,
    categories,
    gifts: mergedGifts,
    manifest: [],
    folders,
    stats: {
      totalGifts: mergedGifts.length,
      mergedGifts: mergedGifts.filter((g) => g.merged).length,
      totalSizeBytes: mergedGifts.reduce((acc, g) => acc + g.size, 0),
      totalOriginalSizeBytes: mergedGifts.reduce((acc, g) => acc + (g.originalSize || g.size), 0),
      optimizedGifts: mergedGifts.filter((g) => g.optimized).length,
      categoriesCount: categories.length,
    },
  };
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const rawText = await res.text();

  let data: Record<string, unknown> | null = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const message =
      typeof data?.error === 'string'
        ? data.error
        : `فشل الطلب برمز الحالة (${res.status})`;
    throw new Error(message);
  }

  if (!isJson || data === null) {
    throw new Error('استجابة الخادم غير صالحة (توقع JSON) — يرجى المحاولة مرة أخرى');
  }

  return data as T;
}

async function fetchPublicManifestEntries(): Promise<MergedGiftEntry[]> {
  try {
    const indexRes = await fetch('/gifts-parts/index.json');
    if (indexRes.ok && (indexRes.headers.get('content-type') || '').includes('json')) {
      const indexJson = (await indexRes.json()) as {
        folders?: Array<{partId?: string}>;
      };
      const folders = Array.isArray(indexJson?.folders) ? indexJson.folders : [];
      if (folders.length > 0) {
        const partArrays = await Promise.all(
          folders.map(async (folder) => {
            if (!folder?.partId) return [] as MergedGiftEntry[];
            const partRes = await fetch(`/gifts-parts/${folder.partId}.json`);
            if (!partRes.ok) return [] as MergedGiftEntry[];
            const parsed = await partRes.json();
            return Array.isArray(parsed) ? (parsed as MergedGiftEntry[]) : [];
          }),
        );
        const combined = partArrays.flat().filter((x) => x && typeof x.id === 'string');
        if (combined.length > 0) return combined;
      }
    }
  } catch {
    // Fall back to monolithic public/gifts-manifest.json
  }

  try {
    const manifestRes = await fetch('/gifts-manifest.json');
    if (manifestRes.ok && (manifestRes.headers.get('content-type') || '').includes('json')) {
      const parsed = await manifestRes.json();
      if (Array.isArray(parsed)) {
        return parsed.filter((x): x is MergedGiftEntry => Boolean(x && typeof x.id === 'string'));
      }
    }
  } catch {
    // Ignore network/parse errors
  }

  return [];
}

function buildLibraryFromEntries(
  entries: MergedGiftEntry[],
  categories?: Category[],
  folders?: ResourceFolderLink[],
  cdnBaseUrl = getStaticCdnBaseUrl(),
): LibraryData {
  const now = new Date().toISOString();
  const gifts: Gift[] = entries
    .map((entry) =>
      embeddedEntryToGift(
        {
          ...entry,
          embeddedVideoUrl: entry.file,
          embeddedThumbnailUrl: null,
        },
        cdnBaseUrl,
        now,
      ),
    )
    .reverse();

  const resolvedCats = categories && categories.length > 0 ? categories : FALLBACK_CATEGORIES;
  const resolvedFolders = Array.isArray(folders)
    ? folders
    : ((Array.isArray(bakedFolders) ? bakedFolders : []) as ResourceFolderLink[]);

  return {
    isDevMode: false,
    nextSequence: gifts.length + 1,
    cdnBaseUrl,
    categories: resolvedCats,
    gifts,
    manifest: [],
    folders: resolvedFolders,
    stats: {
      totalGifts: gifts.length,
      mergedGifts: gifts.length,
      totalSizeBytes: gifts.reduce((acc, g) => acc + g.size, 0),
      totalOriginalSizeBytes: gifts.reduce((acc, g) => acc + (g.originalSize || g.size), 0),
      optimizedGifts: gifts.filter((g) => g.optimized).length,
      categoriesCount: resolvedCats.length,
    },
  };
}

export async function fetchLibrary(): Promise<LibraryData> {
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId =
      controller && typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), 6500)
        : null;

    let res: Response;
    try {
      res = await fetch('/api/library', {
        headers: getAdminHeaders(),
        signal: controller?.signal,
      });
    } finally {
      if (timeoutId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timeoutId);
      }
    }

    const data = await parseJsonResponse<LibraryData>(res);
    const incomingGifts = Array.isArray(data.gifts) ? data.gifts : [];
    const incomingCategories = Array.isArray(data.categories) ? data.categories : [];
    data.gifts = incomingGifts;
    data.categories = incomingCategories.length > 0 ? incomingCategories : FALLBACK_CATEGORIES;

    const embeddedById = new Map(RESOLVED_EMBEDDED_GIFTS.map((item) => [item.id, item]));

    if (!data.isDevMode && data.gifts.length === 0) {
      if (RESOLVED_EMBEDDED_GIFTS.length > 0) {
        const result = {
          ...buildBakedFallbackLibrary(),
          categories: data.categories,
          folders: Array.isArray(data.folders) ? data.folders : (bakedFolders as ResourceFolderLink[]),
        };
        void saveCachedLibrarySnapshot(result);
        return result;
      }
      const publicEntries = await fetchPublicManifestEntries();
      if (publicEntries.length > 0) {
        const result = buildLibraryFromEntries(
          publicEntries,
          data.categories,
          data.folders,
          data.cdnBaseUrl || getStaticCdnBaseUrl(),
        );
        void saveCachedLibrarySnapshot(result);
        return result;
      }
    }

    if (embeddedById.size > 0) {
      data.gifts = data.gifts.map((gift) => {
        const embedded = embeddedById.get(gift.id);
        if (!embedded) return gift;

        const format = inferGiftFormat(
          gift.externalVideoUrl || gift.videoUrl || embedded.file,
          gift.format || embedded.format,
        );
        if (!data.isDevMode || gift.videoAvailable === false) {
          const recoveredUrl =
            gift.videoAvailable === false
              ? embedded.embeddedVideoUrl || gift.videoUrl
              : gift.videoUrl || embedded.embeddedVideoUrl;
          return {
            ...gift,
            format,
            videoUrl: recoveredUrl,
            fallbackVideoUrl:
              gift.fallbackVideoUrl ||
              (recoveredUrl !== embedded.embeddedVideoUrl ? embedded.embeddedVideoUrl : undefined),
            thumbnailUrl: null,
            coverTime: gift.coverTime ?? embedded.coverTime,
            merged: true,
            mergedFilePath: gift.mergedFilePath || embedded.file,
            videoAvailable: Boolean(recoveredUrl) || gift.videoAvailable,
          };
        }

        return {
          ...gift,
          format,
          fallbackVideoUrl: gift.fallbackVideoUrl,
          thumbnailUrl: null,
        };
      });

      if (!data.isDevMode) {
        const existingIds = new Set(data.gifts.map((g) => g.id));
        const missingEmbedded = RESOLVED_EMBEDDED_GIFTS.filter((item) => !existingIds.has(item.id));
        if (missingEmbedded.length > 0) {
          const cdnBaseUrl = data.cdnBaseUrl || getStaticCdnBaseUrl();
          const now = new Date().toISOString();
          const hydrated = missingEmbedded
            .reverse()
            .map((item) => embeddedEntryToGift(item, cdnBaseUrl, now));
          data.gifts = [...hydrated, ...data.gifts];
          data.stats = {
            ...data.stats,
            totalGifts: data.gifts.length,
            mergedGifts: data.gifts.filter((g) => g.merged).length,
            totalSizeBytes: data.gifts.reduce((acc, g) => acc + (g.size || 0), 0),
            totalOriginalSizeBytes: data.gifts.reduce(
              (acc, g) => acc + (g.originalSize || g.size || 0),
              0,
            ),
            optimizedGifts: data.gifts.filter((g) => g.optimized).length,
          };
        }
      }
    }

    if (!Array.isArray(data.folders)) {
      data.folders = (Array.isArray(bakedFolders) ? bakedFolders : []) as ResourceFolderLink[];
    }

    void saveCachedLibrarySnapshot(data);
    return data;
  } catch {
    const publicEntries = await fetchPublicManifestEntries();
    if (publicEntries.length > 0) {
      const result = buildLibraryFromEntries(publicEntries);
      void saveCachedLibrarySnapshot(result);
      return result;
    }
    return getCachedOrEmbeddedLibrary();
  }
}

export async function uploadGiftFile(params: {
  file: File;
  name: string;
  categoryId: string;
  duration: number;
  coverTime?: number;
  width?: number;
  height?: number;
  featured?: boolean;
  optimize?: boolean;
}): Promise<{message: string; gift: Gift}> {
  const formData = new FormData();
  formData.append('video', params.file, params.file.name);
  formData.append('name', params.name);
  formData.append('categoryId', params.categoryId);
  formData.append('duration', String(params.duration || 0));
  if (params.coverTime !== undefined && params.coverTime > 0) {
    formData.append('coverTime', String(params.coverTime));
  }
  if (params.featured) formData.append('featured', 'true');
  if (params.optimize === false) formData.append('optimize', 'false');
  if (params.width) formData.append('width', String(params.width));
  if (params.height) formData.append('height', String(params.height));

  const res = await fetch('/api/gifts/upload', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: formData,
  });
  return parseJsonResponse<{message: string; gift: Gift}>(res);
}

export async function createGiftFromUrl(params: {
  videoUrl: string;
  name: string;
  categoryId: string;
  duration?: number;
  coverTime?: number;
  size?: number;
  width?: number;
  height?: number;
  featured?: boolean;
  autoMerge?: boolean;
}): Promise<{message: string; gift: Gift}> {
  const res = await fetch('/api/gifts/from-url', {
    method: 'POST',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify(params),
  });
  return parseJsonResponse<{message: string; gift: Gift}>(res);
}

export async function createGiftsFromUrlsBatch(
  items: Array<{
    videoUrl: string;
    name?: string;
    categoryId: string;
    coverTime?: number;
    featured?: boolean;
    autoMerge?: boolean;
  }>,
): Promise<{
  message: string;
  gifts: Gift[];
  mergedCount: number;
  failed: Array<{index: number; videoUrl: string; error: string}>;
}> {
  const res = await fetch('/api/gifts/from-urls-batch', {
    method: 'POST',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({items}),
  });
  return parseJsonResponse(res);
}

export async function optimizeAllGifts(): Promise<{
  message: string;
  optimizedCount: number;
  skippedCount: number;
  totalSavedBytes: number;
}> {
  const res = await fetch('/api/gifts/optimize-all', {
    method: 'POST',
    headers: getAdminHeaders(),
  });
  return parseJsonResponse(res);
}

export async function compressProject(): Promise<{
  message: string;
  compressedVideos: number;
  dedupedBytes: number;
  videosSavedBytes: number;
  thumbsSavedBytes: number;
  totalFreedBytes: number;
}> {
  const res = await fetch('/api/project/compress', {
    method: 'POST',
    headers: getAdminHeaders(),
  });
  return parseJsonResponse(res);
}

export async function updateMediaConfig(cdnBaseUrl: string): Promise<{
  message: string;
  config: MediaConfig;
}> {
  const res = await fetch('/api/media-config', {
    method: 'PATCH',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({cdnBaseUrl}),
  });
  return parseJsonResponse(res);
}

export async function relinkGiftVideo(params: {
  id: string;
  file: File;
  duration?: number;
}): Promise<{message: string; gift: Gift}> {
  const formData = new FormData();
  formData.append('video', params.file, params.file.name);
  if (params.duration !== undefined && params.duration > 0) {
    formData.append('duration', String(params.duration));
  }
  const res = await fetch(`/api/gifts/${encodeURIComponent(params.id)}/relink`, {
    method: 'POST',
    headers: getAdminHeaders(),
    body: formData,
  });
  return parseJsonResponse<{message: string; gift: Gift}>(res);
}

export async function updateGift(
  id: string,
  payload: {name?: string; categoryId?: string; featured?: boolean; coverTime?: number | null},
): Promise<{message: string; gift: Gift}> {
  const res = await fetch(`/api/gifts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{message: string; gift: Gift}>(res);
}

export async function deleteGift(id: string): Promise<{message: string}> {
  const res = await fetch(`/api/gifts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  return parseJsonResponse<{message: string}>(res);
}

export async function atomicDeleteAllGifts(): Promise<{
  message: string;
  deletedCount: number;
}> {
  const res = await fetch('/api/gifts', {
    method: 'DELETE',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({confirmPhrase: 'DELETE_ALL'}),
  });
  return parseJsonResponse<{message: string; deletedCount: number}>(res);
}

export async function mergeGiftToCode(id: string): Promise<{
  message: string;
  gift: Gift;
  entry: MergedGiftEntry;
  manifestCount: number;
}> {
  const res = await fetch(`/api/gifts/${encodeURIComponent(id)}/merge`, {
    method: 'POST',
    headers: getAdminHeaders(),
  });
  return parseJsonResponse(res);
}

export async function unmergeGiftFromCode(id: string): Promise<{
  message: string;
  gift: Gift;
}> {
  const res = await fetch(`/api/gifts/${encodeURIComponent(id)}/merge`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  return parseJsonResponse(res);
}

export async function mergeAllGiftsToCode(ids?: string[]): Promise<{
  message: string;
  mergedCount: number;
  skippedCount: number;
  failedCount: number;
  manifestCount: number;
}> {
  const res = await fetch('/api/gifts/merge-all', {
    method: 'POST',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify(ids ? {ids} : {}),
  });
  return parseJsonResponse(res);
}

export async function createCategory(
  name: string,
  nameEn?: string,
): Promise<{
  message: string;
  category: Category;
}> {
  const res = await fetch('/api/categories', {
    method: 'POST',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({name, nameEn}),
  });
  return parseJsonResponse(res);
}

export async function renameCategory(
  id: string,
  name: string,
  nameEn?: string,
): Promise<{message: string; category: Category}> {
  const res = await fetch(`/api/categories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({name, nameEn}),
  });
  return parseJsonResponse(res);
}

export async function deleteCategory(id: string): Promise<{message: string}> {
  const res = await fetch(`/api/categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  return parseJsonResponse(res);
}

export async function importBackupJson(payload: unknown): Promise<{
  message: string;
  importedCategories: number;
  importedGifts: number;
  skippedDuplicates: number;
}> {
  const res = await fetch('/api/backup/import', {
    method: 'POST',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function createFolderLink(payload: {
  title: string;
  url: string;
  previewUrl?: string;
  description?: string;
}): Promise<{message: string; folder: ResourceFolderLink}> {
  const res = await fetch('/api/folders', {
    method: 'POST',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function updateFolderLink(
  id: string,
  payload: {
    title?: string;
    url?: string;
    previewUrl?: string;
    description?: string;
  },
): Promise<{message: string; folder: ResourceFolderLink}> {
  const res = await fetch(`/api/folders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}

export async function deleteFolderLink(id: string): Promise<{message: string}> {
  const res = await fetch(`/api/folders/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  return parseJsonResponse(res);
}
