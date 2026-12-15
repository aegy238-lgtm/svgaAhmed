export type AppLanguage = 'ar' | 'en';
export type GiftFormat = 'mp4' | 'svga' | 'webp' | 'png';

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
  format: GiftFormat;
  size: number;
  originalSize?: number;
  optimized?: boolean;
  savedPercent?: number;
  ssim?: number;
  duration: number;
  coverTime?: number;
  width?: number;
  height?: number;
  featured?: boolean;
  sourceType?: 'local' | 'external';
  externalVideoUrl?: string | null;
  videoFileName: string;
  thumbnailFileName: string | null;
  videoUrl: string;
  thumbnailUrl: string | null;
  createdAt: string;
  updatedAt: string;
  merged: boolean;
  mergedAt: string | null;
  mergedFilePath: string | null;
  fileHash?: string;
  fallbackVideoUrl?: string;
  videoAvailable?: boolean;
}

export interface MergedGiftEntry {
  id: string;
  name: string;
  format: GiftFormat;
  file: string;
  thumbnail?: string | null;
  coverTime?: number;
  categoryId?: string;
  size?: number;
  originalSize?: number;
  optimized?: boolean;
  savedPercent?: number;
  duration?: number;
  width?: number;
  height?: number;
  featured?: boolean;
  sourceType?: 'local' | 'external';
  mergedAt?: string;
}

export interface MediaConfig {
  cdnBaseUrl: string;
}

export interface ResourceFolderLink {
  id: string;
  title: string;
  url: string;
  previewUrl?: string;
  description?: string;
  createdAt: string;
}

export interface LibraryData {
  isDevMode: boolean;
  nextSequence: number;
  cdnBaseUrl?: string;
  categories: Category[];
  gifts: Gift[];
  manifest: MergedGiftEntry[];
  folders?: ResourceFolderLink[];
  stats: {
    totalGifts: number;
    mergedGifts: number;
    totalSizeBytes: number;
    totalOriginalSizeBytes?: number;
    optimizedGifts?: number;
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
