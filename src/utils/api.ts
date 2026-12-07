import type {Category, Gift, LibraryData, MergedGiftEntry} from '../types/gift';

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof data?.error === 'string'
        ? data.error
        : `Request failed with status ${res.status}`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchLibrary(): Promise<LibraryData> {
  const res = await fetch('/api/library', {cache: 'no-store'});
  return parseJsonResponse<LibraryData>(res);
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
