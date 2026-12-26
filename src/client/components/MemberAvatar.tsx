import { memo } from 'react';
import {
  Camera,
  Cat,
  Coffee,
  Compass,
  Crown,
  Dog,
  Heart,
  Leaf,
  Mountain,
  Music,
  Plane,
  Smile,
  Sparkles,
  Star,
  Sun,
  Utensils,
} from 'lucide-react';

export interface AvatarPalette {
  id: string;
  label: string;
  bg: string;
  fg: string;
}

export const AVATAR_PALETTES: AvatarPalette[] = [
  { id: 'cobalt', label: '鈷藍', bg: '#2563EB', fg: '#FFFFFF' },
  { id: 'emerald', label: '翠綠', bg: '#047857', fg: '#FFFFFF' },
  { id: 'amber', label: '琥珀', bg: '#b45309', fg: '#FFFFFF' },
  { id: 'rose', label: '玫瑰', bg: '#E11D48', fg: '#FFFFFF' },
  { id: 'violet', label: '紫羅蘭', bg: '#7C3AED', fg: '#FFFFFF' },
  { id: 'teal', label: '青綠', bg: '#0f766e', fg: '#FFFFFF' },
  { id: 'coral', label: '珊瑚', bg: '#c2410c', fg: '#FFFFFF' },
  { id: 'indigo', label: '靛青', bg: '#4F46E5', fg: '#FFFFFF' },
  { id: 'sky', label: '晴空', bg: '#0369a1', fg: '#FFFFFF' },
  { id: 'pink', label: '櫻粉', bg: '#DB2777', fg: '#FFFFFF' },
];

export const AVATAR_ICONS = [
  { id: 'initial', label: '文字', Icon: null },
  { id: 'smile', label: '微笑', Icon: Smile },
  { id: 'sun', label: '太陽', Icon: Sun },
  { id: 'heart', label: '愛心', Icon: Heart },
  { id: 'coffee', label: '咖啡', Icon: Coffee },
  { id: 'camera', label: '相機', Icon: Camera },
  { id: 'plane', label: '飛機', Icon: Plane },
  { id: 'utensils', label: '美食', Icon: Utensils },
  { id: 'compass', label: '探索', Icon: Compass },
  { id: 'sparkles', label: '星光', Icon: Sparkles },
  { id: 'music', label: '音樂', Icon: Music },
  { id: 'mountain', label: '山景', Icon: Mountain },
  { id: 'leaf', label: '綠葉', Icon: Leaf },
  { id: 'cat', label: '貓咪', Icon: Cat },
  { id: 'dog', label: '小狗', Icon: Dog },
  { id: 'crown', label: '皇冠', Icon: Crown },
  { id: 'star', label: '星星', Icon: Star },
] as const;

export type AvatarIconId = (typeof AVATAR_ICONS)[number]['id'];

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function getDefaultPaletteForSeed(seed: string): AvatarPalette {
  const idx = hashString(seed || 'member') % AVATAR_PALETTES.length;
  return AVATAR_PALETTES[idx] ?? AVATAR_PALETTES[0]!;
}

export function parsePresetAvatar(
  avatar: string | undefined,
  seed: string
): { colorId: string; iconId: AvatarIconId } {
  if (avatar && avatar.startsWith('preset:')) {
    const [, colorId, iconId] = avatar.split(':');
    const validColor = AVATAR_PALETTES.some((p) => p.id === colorId)
      ? colorId!
      : getDefaultPaletteForSeed(seed).id;
    const validIcon = AVATAR_ICONS.some((ic) => ic.id === iconId)
      ? (iconId as AvatarIconId)
      : 'initial';
    return { colorId: validColor, iconId: validIcon };
  }
  return { colorId: getDefaultPaletteForSeed(seed).id, iconId: 'initial' };
}

export function formatPresetAvatar(colorId: string, iconId: AvatarIconId): string {
  return `preset:${colorId}:${iconId}`;
}

export async function renderCroppedAvatar(
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sSize: number,
  size = 160
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('無法處理頭像圖片');
  ctx.drawImage(img, sx, sy, sSize, sSize, 0, 0, size, size);

  const webp = canvas.toDataURL('image/webp', 0.78);
  if (webp.startsWith('data:image/webp') && webp.length <= 64_000) {
    return webp;
  }
  const jpeg = canvas.toDataURL('image/jpeg', 0.78);
  if (jpeg.length <= 64_000) return jpeg;
  return canvas.toDataURL('image/jpeg', 0.55);
}

export async function compressAvatarFile(file: File): Promise<string> {
  const img = new Image();
  const objectUrl = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('無法讀取這張頭像照片'));
      img.src = objectUrl;
    });

    const srcMin = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = Math.floor((img.naturalWidth - srcMin) / 2);
    const sy = Math.floor((img.naturalHeight - srcMin) / 2);
    return await renderCroppedAvatar(img, sx, sy, srcMin, 160);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<
  AvatarSize,
  { box: string; icon: string; text: string }
> = {
  xs: { box: 'h-4 w-4', icon: 'h-2.5 w-2.5', text: 'text-[11px]' },
  sm: { box: 'h-5 w-5', icon: 'h-3 w-3', text: 'text-[11px]' },
  md: { box: 'h-8 w-8', icon: 'h-4 w-4', text: 'text-xs' },
  lg: { box: 'h-11 w-11', icon: 'h-5 w-5', text: 'text-sm' },
  xl: { box: 'h-16 w-16', icon: 'h-7 w-7', text: 'text-xl' },
};

interface Props {
  name: string;
  avatar?: string;
  userId?: string;
  size?: AvatarSize;
  ring?: boolean;
  className?: string;
}

export const MemberAvatar = memo(function MemberAvatar({
  name,
  avatar,
  userId,
  size = 'md',
  ring = false,
  className = '',
}: Props) {
  const s = SIZE_CLASSES[size];
  const ringCls = ring ? 'ring-2 ring-white/90' : '';

  if (avatar && avatar.startsWith('data:image/')) {
    return (
      <img
        src={avatar}
        alt={name}
        draggable={false}
        className={`${s.box} shrink-0 rounded-full object-cover select-none ${ringCls} ${className}`}
      />
    );
  }

  const parsed = parsePresetAvatar(avatar, userId || name);
  const palette =
    AVATAR_PALETTES.find((p) => p.id === parsed.colorId) ??
    getDefaultPaletteForSeed(userId || name);
  const iconEntry = AVATAR_ICONS.find((ic) => ic.id === parsed.iconId);
  const IconComp = iconEntry?.Icon ?? null;
  const initial = (name || '員').trim().slice(0, 1);

  return (
    <span
      className={`${s.box} inline-flex shrink-0 items-center justify-center rounded-full font-bold leading-none select-none ${ringCls} ${className}`}
      style={{ background: palette.bg, color: palette.fg }}
      aria-hidden="true"
    >
      {IconComp ? (
        <IconComp className={s.icon} strokeWidth={2.25} />
      ) : (
        <span className={s.text}>{initial}</span>
      )}
    </span>
  );
});
