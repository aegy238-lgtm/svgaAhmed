import {EMBEDDED_GIFTS} from '../data/embeddedGifts';
import bakedManifest from '../data/gifts.json';
import type {Category, Gift, LibraryData, MergedGiftEntry} from '../types/gift';

const FALLBACK_CATEGORIES: Category[] = [
  {id: 'animated-gifts', name: 'الهدايا المتحركة', nameEn: 'Animated Gifts', isDefault: true, createdAt: ''},
  {id: 'cars', name: 'السيارات', nameEn: 'Cars', isDefault: true, createdAt: ''},
  {id: 'entry-effects', name: 'تأثيرات الدخول', nameEn: 'Entry Effects', isDefault: true, createdAt: ''},
  {id: 'avatar-frames', name: 'إطارات الصور', nameEn: 'Avatar Frames', isDefault: true, createdAt: ''},
  {id: 'vip-badges', name: 'شارات VIP', nameEn: 'VIP Badges', isDefault: true, createdAt: ''},
  {id: 'level-badges', name: 'شارات المستويات', nameEn: 'Level Badges', isDefault: true, createdAt: ''},
  {id: 'chat-bubbles', name: 'فقاعات المحادثة', nameEn: 'Chat Bubbles', isDefault: true, createdAt: ''},
  {id: 'profile-effects', name: 'تأثيرات الصفحة الشخصية', nameEn: 'Profile Effects', isDefault: true, createdAt: ''},
  {id: 'name-frames', name: 'إطارات الأسماء', nameEn: 'Name Frames', isDefault: true, createdAt: ''},
  {id: 'other-gifts', name: 'هدايا أخرى', nameEn: 'More', isDefault: true, createdAt: ''},
];

function buildBakedFallbackLibrary(): LibraryData {
  const embeddedById = new Map(EMBEDDED_GIFTS.map((item) => [item.id, item]));
  const rawEntries =
    EMBEDDED_GIFTS.length > 0
      ? EMBEDDED_GIFTS
      : ((Array.isArray(bakedManifest) ? bakedManifest : []) as MergedGiftEntry[]);

  const gifts: Gift[] = rawEntries
    .map((entry) => {
      const embedded = embeddedById.get(entry.id);
      const videoUrl = embedded?.embeddedVideoUrl || entry.file;
      const thumbnailUrl = embedded?.embeddedThumbnailUrl || entry.thumbnail || null;
      return {
        id: entry.id,
        name: entry.name,
        categoryId: entry.categoryId || 'animated-gifts',
        format: 'mp4' as const,
        size: entry.size || 0,
        duration: entry.duration || 0,
        featured: Boolean(entry.featured),
        videoFileName: `${entry.id}.mp4`,
        thumbnailFileName: thumbnailUrl ? `${entry.id}.jpg` : null,
        videoUrl,
        thumbnailUrl,
        createdAt: entry.mergedAt || new Date().toISOString(),
        updatedAt: entry.mergedAt || new Date().toISOString(),
        merged: true,
        mergedAt: entry.mergedAt || new Date().toISOString(),
        mergedFilePath: videoUrl,
        videoAvailable: Boolean(embedded?.embeddedVideoUrl) || undefined,
      };
    })
    .reverse();

  return {
    isDevMode: false,
    nextSequence: gifts.length + 1,
    categories: FALLBACK_CATEGORIES,
    gifts,
    manifest: [],
    stats: {
      totalGifts: gifts.length,
      mergedGifts: gifts.length,
      totalSizeBytes: gifts.reduce((acc, g) => acc + g.size, 0),
      categoriesCount: FALLBACK_CATEGORIES.length,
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

export async function fetchLibrary(): Promise<LibraryData> {
  try {
    const res = await fetch('/api/library', {cache: 'no-store'});
    const data = await parseJsonResponse<LibraryData>(res);
    const embeddedById = new Map(EMBEDDED_GIFTS.map((item) => [item.id, item]));

    if (!data.isDevMode && data.gifts.length === 0 && EMBEDDED_GIFTS.length > 0) {
      return {
        ...buildBakedFallbackLibrary(),
        categories: data.categories.length > 0 ? data.categories : FALLBACK_CATEGORIES,
      };
    }

    if (embeddedById.size > 0) {
      data.gifts = data.gifts.map((gift) => {
        const embedded = embeddedById.get(gift.id);
        if (!embedded) return gift;
        if (gift.videoAvailable === false || !data.isDevMode) {
          return {
            ...gift,
            videoUrl: gift.videoAvailable ? gift.videoUrl : embedded.embeddedVideoUrl,
            thumbnailUrl: gift.thumbnailUrl || embedded.embeddedThumbnailUrl,
            videoAvailable: gift.videoAvailable || Boolean(embedded.embeddedVideoUrl),
          };
        }
        return gift;
      });
    }

    return data;
  } catch {
    // Graceful static-deployment fallback using Vite-bundled embeddedGifts.ts / gifts.json
    return buildBakedFallbackLibrary();
  }
}

export async function uploadGiftFile(params: {
  file: File;
  name: string;
  categoryId: string;
  duration: number;
  width?: number;
  height?: number;
  featured?: boolean;
  thumbnailBlob?: Blob | null;
}): Promise<{message: string; gift: Gift}> {
  const formData = new FormData();
  formData.append('video', params.file, params.file.name);
  if (params.thumbnailBlob) {
    formData.append('thumbnail', params.thumbnailBlob, 'thumb.jpg');
  }
  formData.append('name', params.name);
  formData.append('categoryId', params.categoryId);
  formData.append('duration', String(params.duration || 0));
  if (params.featured) formData.append('featured', 'true');
  if (params.width) formData.append('width', String(params.width));
  if (params.height) formData.append('height', String(params.height));

  const res = await fetch('/api/gifts/upload', {
    method: 'POST',
    body: formData,
  });
  return parseJsonResponse<{message: string; gift: Gift}>(res);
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
    body: formData,
  });
  return parseJsonResponse<{message: string; gift: Gift}>(res);
}

export async function updateGift(
  id: string,
  payload: {name?: string; categoryId?: string; featured?: boolean},
): Promise<{message: string; gift: Gift}> {
  const res = await fetch(`/api/gifts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{message: string; gift: Gift}>(res);
}

export async function deleteGift(id: string): Promise<{message: string}> {
  const res = await fetch(`/api/gifts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return parseJsonResponse<{message: string}>(res);
}

export async function atomicDeleteAllGifts(): Promise<{
  message: string;
  deletedCount: number;
}> {
  const res = await fetch('/api/gifts', {
    method: 'DELETE',
    headers: {'Content-Type': 'application/json'},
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
  });
  return parseJsonResponse(res);
}

export async function unmergeGiftFromCode(id: string): Promise<{
  message: string;
  gift: Gift;
}> {
  const res = await fetch(`/api/gifts/${encodeURIComponent(id)}/merge`, {
    method: 'DELETE',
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
    headers: {'Content-Type': 'application/json'},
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
    headers: {'Content-Type': 'application/json'},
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
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({name, nameEn}),
  });
  return parseJsonResponse(res);
}

export async function deleteCategory(id: string): Promise<{message: string}> {
  const res = await fetch(`/api/categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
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
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload),
  });
  return parseJsonResponse(res);
}
