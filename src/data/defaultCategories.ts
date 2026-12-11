import type {Category} from '../types/gift';

export const DEFAULT_CATEGORIES_BASE: Omit<Category, 'createdAt'>[] = [
  {id: 'animated-gifts', name: 'الهدايا المتحركة', nameEn: 'Animated Gifts', isDefault: true},
  {id: 'gift-section', name: '🎁 قسم الهدايا', nameEn: 'Gifts Section', isDefault: true},
  {id: 'cars', name: 'السيارات', nameEn: 'Cars', isDefault: true},
  {id: 'entry-effects', name: 'تأثيرات الدخول', nameEn: 'Entry Effects', isDefault: true},
  {id: 'avatar-frames', name: 'إطارات الصور', nameEn: 'Avatar Frames', isDefault: true},
  {id: 'vip-badges', name: 'شارات VIP', nameEn: 'VIP Badges', isDefault: true},
  {id: 'level-badges', name: 'شارات المستويات', nameEn: 'Level Badges', isDefault: true},
  {id: 'chat-bubbles', name: 'فقاعات المحادثة', nameEn: 'Chat Bubbles', isDefault: true},
  {id: 'profile-effects', name: 'تأثيرات الصفحة الشخصية', nameEn: 'Profile Effects', isDefault: true},
  {id: 'name-frames', name: 'إطارات الأسماء', nameEn: 'Name Frames', isDefault: true},
  {id: 'other-gifts', name: 'هدايا أخرى', nameEn: 'More', isDefault: true},
];

export function createDefaultCategories(createdAt = ''): Category[] {
  return DEFAULT_CATEGORIES_BASE.map((cat) => ({...cat, createdAt}));
}
