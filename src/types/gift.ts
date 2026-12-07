export type AppLanguage = 'ar' | 'en';

export interface Category {
  id: string;
  name: string;
  nameEn?: string;
  isDefault?: boolean;
  createdAt: string;
}

export interface Gift {
  id: string;
  name: string;
  categoryId: string;
  format: 'mp4';
  size: number;
  duration: number;
  width?: number;
  height?: number;
  featured?: boolean;
  videoFileName: string;
  thumbnailFileName: string | null;
  videoUrl: string;
  thumbnailUrl: string | null;
  createdAt: string;
  updatedAt: string;
  merged: boolean;
  mergedAt: string | null;
  mergedFilePath: string | null;
  fallbackVideoUrl?: string;
  videoAvailable?: boolean;
}

export interface MergedGiftEntry {
  id: string;
  name: string;
  format: 'mp4';
  file: string;
  thumbnail?: string | null;
  categoryId?: string;
  size?: number;
  duration?: number;
  featured?: boolean;
  mergedAt?: string;
}

export interface LibraryData {
  isDevMode: boolean;
  nextSequence: number;
  categories: Category[];
  gifts: Gift[];
  manifest: MergedGiftEntry[];
  stats: {
    totalGifts: number;
    mergedGifts: number;
    totalSizeBytes: number;
    categoriesCount: number;
  };
}

export type SortOption = 'newest' | 'oldest' | 'name_asc' | 'name_desc' | 'size_desc' | 'duration_desc';
export type SizeFilter = 'all' | 'small' | 'medium' | 'large';
export type DurationFilter = 'all' | 'short' | 'medium' | 'long';
export type DateFilter = 'all' | 'today' | 'week' | 'month';
export type MergeStatusFilter = 'all' | 'merged' | 'unmerged';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}
