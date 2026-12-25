export type AccentThemeId =
  | 'blue'
  | 'cyan'
  | 'navy'
  | 'indigo'
  | 'purple'
  | 'plum'
  | 'teal'
  | 'emerald'
  | 'sage'
  | 'olive'
  | 'amber'
  | 'bronze'
  | 'taupe'
  | 'steel'
  | 'slate';

export interface AccentThemeOption {
  id: AccentThemeId;
  label: string;
  /** Light-mode brand fill & primary swatch (>= 5.0:1 with #ffffff) */
  swatch: string;
  /** Dark-mode brand accent & text (>= 4.7:1 on dark surfaces) */
  swatchDark: string;
  /** Light-mode brand text (>= 4.7:1 on --bg, --card, --subtle, and --brand-soft) */
  textLight: string;
  /** Dark-mode brand fill (>= 5.0:1 with #ffffff) */
  fillDark: string;
}

export const ACCENT_THEMES: AccentThemeOption[] = [
  { id: 'blue', label: '經典藍', swatch: '#2b5cd9', swatchDark: '#60a5fa', textLight: '#2249b5', fillDark: '#2563eb' },
  { id: 'cyan', label: '晴空藍', swatch: '#0369a1', swatchDark: '#38bdf8', textLight: '#075985', fillDark: '#0369a1' },
  { id: 'navy', label: '午夜深藍', swatch: '#1e407c', swatchDark: '#7aa7eb', textLight: '#173366', fillDark: '#234b91' },
  { id: 'indigo', label: '深邃靛', swatch: '#4f46e5', swatchDark: '#818cf8', textLight: '#4338ca', fillDark: '#4f46e5' },
  { id: 'purple', label: '薰衣草紫', swatch: '#7c3aed', swatchDark: '#a78bfa', textLight: '#6d28d9', fillDark: '#7c3aed' },
  { id: 'plum', label: '暮夜紫', swatch: '#6b3fa0', swatchDark: '#c084fc', textLight: '#583187', fillDark: '#6b3fa0' },
  { id: 'teal', label: '深海青', swatch: '#0e6e67', swatchDark: '#2dd4bf', textLight: '#0c5f59', fillDark: '#0f766e' },
  { id: 'emerald', label: '松林綠', swatch: '#047857', swatchDark: '#34d399', textLight: '#04664a', fillDark: '#047857' },
  { id: 'sage', label: '鼠尾草綠', swatch: '#346b57', swatchDark: '#7dd3b0', textLight: '#295746', fillDark: '#2f6350' },
  { id: 'olive', label: '抹茶橄欖', swatch: '#4d6b2a', swatchDark: '#a3c962', textLight: '#3f5a20', fillDark: '#4d6b2a' },
  { id: 'amber', label: '琥珀金', swatch: '#9c5607', swatchDark: '#fbbf24', textLight: '#834605', fillDark: '#a15807' },
  { id: 'bronze', label: '焦糖暖棕', swatch: '#8a5228', swatchDark: '#d99b66', textLight: '#74431e', fillDark: '#8a5228' },
  { id: 'taupe', label: '沙漠鈦灰', swatch: '#64584f', swatchDark: '#c4b5a5', textLight: '#514740', fillDark: '#64584f' },
  { id: 'steel', label: '霧海藍灰', swatch: '#3b5978', swatchDark: '#8fb2d4', textLight: '#2e4762', fillDark: '#3b5978' },
  { id: 'slate', label: '石墨灰', swatch: '#334155', swatchDark: '#cbd5e1', textLight: '#273447', fillDark: '#475569' },
];

const STORAGE_KEY = 'ft_accent_theme';
const VALID_IDS = new Set<string>(ACCENT_THEMES.map((t) => t.id));
const LEGACY_THEME_MAP: Readonly<Record<string, AccentThemeId>> = {
  rose: 'plum',
  orange: 'amber',
};

function resolveAccentTheme(raw: string | null | undefined): AccentThemeId {
  if (!raw) return 'blue';
  if (VALID_IDS.has(raw)) return raw as AccentThemeId;
  return LEGACY_THEME_MAP[raw] ?? 'blue';
}

export function getStoredAccentTheme(): AccentThemeId {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return resolveAccentTheme(saved);
  } catch {
    // ignore storage errors
  }
  return 'blue';
}

export function applyAccentTheme(id: AccentThemeId): void {
  const safeId = resolveAccentTheme(id);
  if (typeof document !== 'undefined') {
    if (safeId === 'blue') {
      document.documentElement.removeAttribute('data-accent');
    } else {
      document.documentElement.setAttribute('data-accent', safeId);
    }
  }
  try {
    localStorage.setItem(STORAGE_KEY, safeId);
  } catch {
    // ignore storage errors
  }
}

export function initAccentTheme(): AccentThemeId {
  const id = getStoredAccentTheme();
  applyAccentTheme(id);
  return id;
}

/**
 * Reads the currently active accent theme from the DOM (`data-accent`),
 * falling back to localStorage / default `'blue'`.
 */
export function getActiveAccentTheme(): AccentThemeId {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-accent');
    return resolveAccentTheme(attr);
  }
  return getStoredAccentTheme();
}

const CHART_COMPANIONS_LIGHT: Record<AccentThemeId, readonly string[]> = {
  blue: ['#0e7490', '#6366f1', '#0f766e', '#b45309', '#3b82f6', '#4d6b2a', '#64748b'],
  cyan: ['#2563eb', '#0d9488', '#4f46e5', '#a16207', '#38bdf8', '#346b57', '#64748b'],
  navy: ['#0369a1', '#4f46e5', '#0e6e67', '#9c5607', '#3b5978', '#346b57', '#64748b'],
  indigo: ['#2b5cd9', '#7c3aed', '#0e7490', '#047857', '#9c5607', '#3b5978', '#64748b'],
  purple: ['#4f46e5', '#0369a1', '#6b3fa0', '#0e6e67', '#9c5607', '#346b57', '#64748b'],
  plum: ['#4f46e5', '#0e6e67', '#7c3aed', '#3b5978', '#8a5228', '#346b57', '#64748b'],
  teal: ['#0369a1', '#047857', '#4f46e5', '#9c5607', '#346b57', '#3b5978', '#64748b'],
  emerald: ['#0e6e67', '#4d6b2a', '#0369a1', '#9c5607', '#3b5978', '#6b3fa0', '#64748b'],
  sage: ['#0e6e67', '#3b5978', '#4d6b2a', '#8a5228', '#0369a1', '#64584f', '#64748b'],
  olive: ['#346b57', '#9c5607', '#0e6e67', '#8a5228', '#3b5978', '#64584f', '#64748b'],
  amber: ['#8a5228', '#4d6b2a', '#0e6e67', '#3b5978', '#64584f', '#4f46e5', '#64748b'],
  bronze: ['#9c5607', '#64584f', '#346b57', '#3b5978', '#0e6e67', '#4d6b2a', '#64748b'],
  taupe: ['#8a5228', '#3b5978', '#346b57', '#9c5607', '#4d6b2a', '#0e6e67', '#475569'],
  steel: ['#0369a1', '#0e6e67', '#4f46e5', '#64584f', '#346b57', '#8a5228', '#64748b'],
  slate: ['#3b5978', '#0e6e67', '#346b57', '#64584f', '#4f46e5', '#8a5228', '#0369a1'],
};

const CHART_COMPANIONS_DARK: Record<AccentThemeId, readonly string[]> = {
  blue: ['#2dd4bf', '#818cf8', '#38bdf8', '#fbbf24', '#34d399', '#a78bfa', '#94a3b8'],
  cyan: ['#60a5fa', '#2dd4bf', '#818cf8', '#fbbf24', '#7dd3b0', '#a78bfa', '#94a3b8'],
  navy: ['#38bdf8', '#818cf8', '#2dd4bf', '#fbbf24', '#7dd3b0', '#c4b5a5', '#94a3b8'],
  indigo: ['#60a5fa', '#a78bfa', '#38bdf8', '#34d399', '#fbbf24', '#8fb2d4', '#94a3b8'],
  purple: ['#818cf8', '#38bdf8', '#c084fc', '#2dd4bf', '#fbbf24', '#7dd3b0', '#94a3b8'],
  plum: ['#818cf8', '#2dd4bf', '#a78bfa', '#8fb2d4', '#d99b66', '#7dd3b0', '#94a3b8'],
  teal: ['#38bdf8', '#34d399', '#818cf8', '#fbbf24', '#7dd3b0', '#8fb2d4', '#94a3b8'],
  emerald: ['#2dd4bf', '#a3c962', '#38bdf8', '#fbbf24', '#8fb2d4', '#c084fc', '#94a3b8'],
  sage: ['#2dd4bf', '#8fb2d4', '#a3c962', '#d99b66', '#38bdf8', '#c4b5a5', '#94a3b8'],
  olive: ['#7dd3b0', '#fbbf24', '#2dd4bf', '#d99b66', '#8fb2d4', '#c4b5a5', '#94a3b8'],
  amber: ['#d99b66', '#a3c962', '#2dd4bf', '#8fb2d4', '#c4b5a5', '#818cf8', '#94a3b8'],
  bronze: ['#fbbf24', '#c4b5a5', '#7dd3b0', '#8fb2d4', '#2dd4bf', '#a3c962', '#94a3b8'],
  taupe: ['#d99b66', '#8fb2d4', '#7dd3b0', '#fbbf24', '#a3c962', '#2dd4bf', '#cbd5e1'],
  steel: ['#38bdf8', '#2dd4bf', '#818cf8', '#c4b5a5', '#7dd3b0', '#d99b66', '#94a3b8'],
  slate: ['#8fb2d4', '#2dd4bf', '#7dd3b0', '#c4b5a5', '#818cf8', '#d99b66', '#38bdf8'],
};

/**
 * Returns a harmonious 8-color non-red chart palette anchored to the user's
 * active primary accent theme (index 0 = primary theme color).
 */
export function getAccentChartPalette(
  id: AccentThemeId,
  isDark: boolean
): readonly string[] {
  const safeId = resolveAccentTheme(id);
  const opt = ACCENT_THEMES.find((t) => t.id === safeId) ?? ACCENT_THEMES[0]!;
  const primary = isDark ? opt.swatchDark : opt.swatch;
  const companions = isDark
    ? CHART_COMPANIONS_DARK[safeId]
    : CHART_COMPANIONS_LIGHT[safeId];
  return [primary, ...companions];
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = Number.parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixHex(hexA: string, hexB: string, ratioB: number): string {
  const [r1, g1, b1] = parseHexRgb(hexA);
  const [r2, g2, b2] = parseHexRgb(hexB);
  const t = Math.max(0, Math.min(1, ratioB));
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export interface AccentPeakReplayPalette {
  bgHex: readonly [string, string, string];
  bgCss: string;
  orbsHex: readonly [string, string, string];
  orb1Css: string;
  orb2Css: string;
  orb3Css: string;
  accent: string;
}

/**
 * Generates a WCAG-verified (>= 5.0:1) Peak-Day Replay slide palette
 * anchored dynamically to the user's selected personal accent theme.
 */
export function getAccentPeakReplayPalette(
  id: AccentThemeId,
  isDark: boolean
): AccentPeakReplayPalette {
  const safeId = resolveAccentTheme(id);
  const opt = ACCENT_THEMES.find((t) => t.id === safeId) ?? ACCENT_THEMES[0]!;
  const companionsDark = CHART_COMPANIONS_DARK[safeId];
  const companionsLight = CHART_COMPANIONS_LIGHT[safeId];

  const bgHex: [string, string, string] = isDark
    ? [
        mixHex(opt.fillDark, '#090d16', 0.80),
        mixHex(opt.fillDark, '#0d1322', 0.72),
        mixHex(companionsDark[0]!, '#090d16', 0.86),
      ]
    : [
        mixHex(opt.swatch, '#ffffff', 0.91),
        mixHex(opt.swatch, '#ffffff', 0.85),
        mixHex(companionsLight[0]!, '#ffffff', 0.92),
      ];

  const orbsHex: [string, string, string] = isDark
    ? [
        mixHex(opt.fillDark, '#090d16', 0.22),
        mixHex(companionsLight[0]!, '#090d16', 0.18),
        mixHex(companionsLight[1]!, '#090d16', 0.18),
      ]
    : [opt.swatchDark, companionsDark[0]!, companionsDark[1]!];

  return {
    bgHex,
    bgCss: `linear-gradient(155deg, ${bgHex[0]} 0%, ${bgHex[1]} 48%, ${bgHex[2]} 100%)`,
    orbsHex,
    orb1Css: `radial-gradient(circle, ${orbsHex[0]} 0%, transparent 72%)`,
    orb2Css: `radial-gradient(circle, ${orbsHex[1]} 0%, transparent 72%)`,
    orb3Css: `radial-gradient(circle, ${orbsHex[2]} 0%, transparent 72%)`,
    accent: isDark ? mixHex(opt.swatchDark, '#ffffff', 0.36) : opt.textLight,
  };
}
