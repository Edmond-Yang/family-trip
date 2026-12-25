import { formatForeign, formatTwd } from '../types';
import {
  getAccentPeakReplayPalette,
  getActiveAccentTheme,
  type AccentThemeId,
} from './accent-theme';
import { canvasToCompactJpeg } from './share-image-utils';

export interface ReplaySharePayload {
  slideIndex: number;
  totalSlides: number;
  bgWords: [string, string];
  totalBase: number;
  daysCount: number;
  expensesCount: number;
  avgPerMember: number;
  avgPerDay: number;
  tripForeignTotals: Array<{ currency: string; amount: number }>;
  topCategory: { category: string; amountBase: number; count: number } | null;
  topCatPct: number;
  topCategories: Array<{ category: string; amountBase: number; count: number; pct: number }>;
  topSpenderName: string;
  topSpenderOwedBase: number;
  topMembers: Array<{ name: string; owedBase: number }>;
  peakDayLabel: string;
  peakDayTotalBase: number;
  peakDayCount: number;
  biggestExpense: {
    title: string;
    category: string;
    baseAmount: number;
    foreignText: string;
  } | null;
  dark?: boolean;
  accentTheme?: AccentThemeId;
}

const SLIDE_PALETTES_DARK = [
  {
    bg: ['#0b1026', '#17153b', '#0f172a'],
    orbs: ['#6366f1', '#ec4899', '#38bdf8'],
    accent: '#a5b4fc',
  },
  {
    bg: ['#1f0a1d', '#3b0d2c', '#180c24'],
    orbs: ['#f43f5e', '#fb923c', '#c084fc'],
    accent: '#fda4af',
  },
  {
    bg: ['#061e24', '#0b333c', '#091926'],
    orbs: ['#10b981', '#0ea5e9', '#34d399'],
    accent: '#6ee7b7',
  },
  {
    bg: ['#241409', '#3c1e0e', '#1a0f1f'],
    orbs: ['#f59e0b', '#ec4899', '#fb7185'],
    accent: '#fcd34d',
  },
  {
    bg: ['#0f172a', '#1e1b4b', '#090d16'],
    orbs: ['#818cf8', '#38bdf8', '#f472b6'],
    accent: '#93c5fd',
  },
] as const;

const SLIDE_PALETTES_LIGHT = [
  {
    bg: ['#eef2ff', '#e0e7ff', '#f0f9ff'],
    orbs: ['#818cf8', '#f472b6', '#38bdf8'],
    accent: '#4338ca',
  },
  {
    bg: ['#fff1f2', '#ffe4e6', '#fdf2f8'],
    orbs: ['#fb7185', '#fdba74', '#d8b4fe'],
    accent: '#be123c',
  },
  {
    bg: ['#ecfdf5', '#d1fae5', '#ecfeff'],
    orbs: ['#34d399', '#38bdf8', '#2dd4bf'],
    accent: '#065f46',
  },
  {
    bg: ['#fffbeb', '#fef3c7', '#fff1f2'],
    orbs: ['#fbbf24', '#f472b6', '#fb7185'],
    accent: '#b45309',
  },
  {
    bg: ['#f1f5f9', '#e0e7ff', '#f8fafc'],
    orbs: ['#818cf8', '#38bdf8', '#f472b6'],
    accent: '#1d4ed8',
  },
] as const;

const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang TC", "Noto Sans TC", sans-serif';

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startPx: number,
  minPx: number,
  weight: number
): number {
  let size = startPx;
  while (size > minPx) {
    ctx.font = `${weight} ${size}px ${FONT_STACK}`;
    if (ctx.measureText(text).width <= maxWidth) return size;
    size -= 4;
  }
  return minPx;
}

export async function renderReplaySlideImage(
  data: ReplaySharePayload
): Promise<{ blob: Blob; dataUrl: string; filename: string }> {
  const W = 1080;
  const H = 1440;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('無法建立圖片畫布');

  const isDark = data.dark !== false;
  const palettes = isDark ? SLIDE_PALETTES_DARK : SLIDE_PALETTES_LIGHT;
  const activeAccent = data.accentTheme ?? getActiveAccentTheme();
  const palette =
    data.slideIndex === 3
      ? (() => {
          const peak = getAccentPeakReplayPalette(activeAccent, isDark);
          return {
            bg: peak.bgHex,
            orbs: peak.orbsHex,
            accent: peak.accent,
          };
        })()
      : (palettes[data.slideIndex] ?? palettes[0]);
  const inkMain = isDark ? '#ffffff' : '#0f172a';
  const inkSub = isDark ? 'rgba(255,255,255,0.88)' : 'rgba(15,23,42,0.78)';
  const inkMuted = isDark ? 'rgba(255,255,255,0.85)' : 'rgba(15,23,42,0.72)';
  const barTrack = isDark ? 'rgba(255,255,255,0.18)' : 'rgba(15,23,42,0.12)';
  const barFill = isDark ? '#ffffff' : palette.accent;

  // 1. Background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, W * 0.8, H);
  bgGrad.addColorStop(0, palette.bg[0]);
  bgGrad.addColorStop(0.5, palette.bg[1]);
  bgGrad.addColorStop(1, palette.bg[2]);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Aurora orbs
  const orbConfigs = [
    { x: W * 0.16, y: H * 0.14, r: 460, color: palette.orbs[0], alpha: isDark ? 0.45 : 0.28 },
    { x: W * 0.86, y: H * 0.84, r: 500, color: palette.orbs[1], alpha: isDark ? 0.42 : 0.24 },
    { x: W * 0.52, y: H * 0.48, r: 390, color: palette.orbs[2], alpha: isDark ? 0.26 : 0.18 },
  ];
  for (const orb of orbConfigs) {
    ctx.save();
    ctx.globalAlpha = orb.alpha;
    const rad = ctx.createRadialGradient(orb.x, orb.y, 0, orb.x, orb.y, orb.r);
    rad.addColorStop(0, orb.color);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // 3. Blended watermark background words (subtle top framing + prominent breathing window at bottom)
  ctx.save();
  ctx.globalCompositeOperation = isDark ? 'overlay' : 'multiply';
  ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.36)' : 'rgba(15, 23, 42, 0.11)';
  ctx.globalAlpha = 0.58;
  ctx.font = `900 162px ${FONT_STACK}`;
  ctx.textBaseline = 'top';
  ctx.fillText(data.bgWords[0].toUpperCase(), 32, 158);
  ctx.globalAlpha = 0.94;
  ctx.font = `900 166px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(data.bgWords[1].toUpperCase(), W - 36, H - 108);
  ctx.restore();

  // 4. Clean standalone top eyebrow (no carousel progress bars or X/Y counter)
  const padX = 72;
  const dividerColor = isDark
    ? 'rgba(255, 255, 255, 0.14)'
    : 'rgba(15, 23, 42, 0.10)';
  ctx.fillStyle = inkSub;
  ctx.font = `700 24px ${FONT_STACK}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText('✦  TRIP REPLAY', padX, 78);

  // 5. Slide-specific foreground content (balanced optical-center editorial layout above bottom watermark)
  ctx.textAlign = 'left';
  const contentW = W - padX * 2;

  if (data.slideIndex === 0) {
    let y = 340;
    ctx.fillStyle = palette.accent;
    ctx.font = `700 30px ${FONT_STACK}`;
    ctx.fillText('這趟旅程我們一共花了', padX, y);
    y += 56;

    const totalText = formatTwd(data.totalBase);
    const totalFontPx = fitFontSize(ctx, totalText, contentW, 134, 60, 900);
    ctx.fillStyle = inkMain;
    ctx.font = `900 ${totalFontPx}px ${FONT_STACK}`;
    ctx.fillText(totalText, padX, y);
    y += Math.round(totalFontPx * 1.18);

    if (data.tripForeignTotals.length > 0) {
      const foreignLine = data.tripForeignTotals
        .slice(0, 3)
        .map((ft) => formatForeign(ft.currency, ft.amount))
        .join('  ·  ');
      ctx.fillStyle = inkSub;
      ctx.font = `700 34px ${FONT_STACK}`;
      ctx.fillText(truncateText(ctx, foreignLine, contentW), padX, y);
      y += 96;
    } else {
      y += 36;
    }

    // Open Apple Music Replay hairline metric strip (zero outer box)
    ctx.fillStyle = dividerColor;
    ctx.fillRect(padX, y, contentW, 2);
    y += 42;

    const colW = contentW / 3;
    const metrics = [
      { label: '旅程天數', value: `${data.daysCount} 天` },
      { label: '總筆數', value: `${data.expensesCount} 筆` },
      { label: '每人平均', value: formatTwd(data.avgPerMember) },
    ];
    metrics.forEach((m, idx) => {
      const mx = padX + idx * colW;
      ctx.fillStyle = inkMuted;
      ctx.font = `600 24px ${FONT_STACK}`;
      ctx.fillText(m.label, mx, y);
      const metricFontPx = fitFontSize(ctx, m.value, colW - 24, 46, 24, 900);
      ctx.fillStyle = inkMain;
      ctx.font = `900 ${metricFontPx}px ${FONT_STACK}`;
      ctx.fillText(m.value, mx, y + 44);
    });
  } else if (data.slideIndex === 1) {
    let y = 304;
    ctx.fillStyle = palette.accent;
    ctx.font = `700 30px ${FONT_STACK}`;
    ctx.fillText('最愛花錢的分類冠軍', padX, y);
    y += 52;

    const catName = data.topCategory?.category ?? '尚無';
    const catFontPx = fitFontSize(ctx, `${catName}  ${data.topCatPct}%`, contentW, 108, 52, 900);
    ctx.fillStyle = inkMain;
    ctx.font = `900 ${catFontPx}px ${FONT_STACK}`;
    const safeCat = truncateText(ctx, catName, contentW * 0.72);
    ctx.fillText(safeCat, padX, y);
    const catW = ctx.measureText(safeCat).width;
    ctx.fillStyle = palette.accent;
    ctx.font = `900 ${Math.round(catFontPx * 0.68)}px ${FONT_STACK}`;
    ctx.fillText(`${data.topCatPct}%`, padX + catW + 24, y + Math.round(catFontPx * 0.24));
    y += Math.round(catFontPx * 1.18);

    if (data.topCategory) {
      ctx.fillStyle = inkSub;
      ctx.font = `600 30px ${FONT_STACK}`;
      ctx.fillText(
        `共 ${data.topCategory.count} 筆 · ${formatTwd(data.topCategory.amountBase)}`,
        padX,
        y
      );
      y += 68;
    } else {
      y += 24;
    }

    // Open proportional bar race directly on poster canvas
    ctx.fillStyle = dividerColor;
    ctx.fillRect(padX, y, contentW, 2);
    y += 38;

    const cats = data.topCategories.slice(0, 3);
    const rowH = 114;
    cats.forEach((cat, idx) => {
      const ry = y + idx * rowH;
      const isFirst = idx === 0;
      ctx.fillStyle = isFirst ? palette.accent : inkMuted;
      ctx.font = `900 28px ${FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.fillText(String(idx + 1).padStart(2, '0'), padX, ry);

      ctx.fillStyle = isFirst ? inkMain : inkSub;
      ctx.font = `${isFirst ? 900 : 700} 30px ${FONT_STACK}`;
      ctx.fillText(
        truncateText(ctx, `${cat.category} · ${cat.count} 筆`, contentW * 0.54),
        padX + 54,
        ry - 2
      );
      ctx.textAlign = 'right';
      ctx.fillText(`${formatTwd(cat.amountBase)} · ${cat.pct}%`, W - padX, ry - 2);
      ctx.textAlign = 'left';

      const barY = ry + 48;
      roundRect(ctx, padX, barY, contentW, 14, 7);
      ctx.fillStyle = barTrack;
      ctx.fill();
      roundRect(ctx, padX, barY, Math.max(24, (contentW * cat.pct) / 100), 14, 7);
      ctx.fillStyle = isFirst
        ? barFill
        : isDark
          ? 'rgba(255,255,255,0.52)'
          : 'rgba(15,23,42,0.42)';
      ctx.fill();
    });
  } else if (data.slideIndex === 2) {
    let y = 324;
    ctx.fillStyle = palette.accent;
    ctx.font = `700 30px ${FONT_STACK}`;
    ctx.fillText('♛  全團消費 MVP', padX, y);
    y += 58;

    const mvpFontPx = fitFontSize(ctx, data.topSpenderName || '無', contentW, 108, 54, 900);
    ctx.fillStyle = inkMain;
    ctx.font = `900 ${mvpFontPx}px ${FONT_STACK}`;
    ctx.fillText(truncateText(ctx, data.topSpenderName || '無', contentW), padX, y);
    y += Math.round(mvpFontPx * 1.18);

    ctx.fillStyle = inkSub;
    ctx.font = `800 36px ${FONT_STACK}`;
    ctx.fillText(`實際消費 ${formatTwd(data.topSpenderOwedBase)}`, padX, y);
    y += 90;

    // Open runners-up (#2 & #3 only — no duplicate #1 row, no outer box)
    const runnersUp = data.topMembers.slice(1, 3);
    if (runnersUp.length > 0) {
      ctx.fillStyle = dividerColor;
      ctx.fillRect(padX, y, contentW, 2);
      const rowH = 104;
      runnersUp.forEach((m, idx) => {
        const ry = y + idx * rowH;
        if (idx > 0) {
          ctx.fillStyle = dividerColor;
          ctx.fillRect(padX, ry, contentW, 2);
        }
        ctx.fillStyle = inkMuted;
        ctx.font = `900 30px ${FONT_STACK}`;
        ctx.textAlign = 'left';
        ctx.fillText(String(idx + 2).padStart(2, '0'), padX, ry + 34);
        ctx.fillStyle = inkMain;
        ctx.font = `700 34px ${FONT_STACK}`;
        ctx.fillText(truncateText(ctx, m.name, 480), padX + 68, ry + 32);
        ctx.textAlign = 'right';
        ctx.font = `800 34px ${FONT_STACK}`;
        ctx.fillText(formatTwd(m.owedBase), W - padX, ry + 32);
        ctx.textAlign = 'left';
      });
    }
  } else if (data.slideIndex === 3) {
    let y = 340;
    ctx.fillStyle = palette.accent;
    ctx.font = `700 30px ${FONT_STACK}`;
    ctx.fillText('🔥  全場最高潮的一天', padX, y);
    y += 58;

    const peakFontPx = fitFontSize(ctx, data.peakDayLabel, contentW, 102, 52, 900);
    ctx.fillStyle = inkMain;
    ctx.font = `900 ${peakFontPx}px ${FONT_STACK}`;
    ctx.fillText(truncateText(ctx, data.peakDayLabel, contentW), padX, y);
    y += Math.round(peakFontPx * 1.2);

    const daySummary = `單日花費 ${formatTwd(data.peakDayTotalBase)} · 共 ${data.peakDayCount} 筆`;
    ctx.fillStyle = inkSub;
    ctx.font = `700 34px ${FONT_STACK}`;
    ctx.fillText(truncateText(ctx, daySummary, contentW), padX, y);
    y += 106;

    // Editorial vertical accent rule for Biggest Single Expense
    if (data.biggestExpense) {
      const ruleH = 186;
      roundRect(ctx, padX, y, 8, ruleH, 4);
      ctx.fillStyle = palette.accent;
      ctx.fill();

      const innerX = padX + 34;
      const innerW = contentW - 34;
      ctx.fillStyle = inkMuted;
      ctx.font = `700 26px ${FONT_STACK}`;
      ctx.fillText(`單筆最大手筆 · ${data.biggestExpense.category}`, innerX, y + 6);

      ctx.fillStyle = inkMain;
      ctx.font = `900 46px ${FONT_STACK}`;
      ctx.fillText(
        truncateText(ctx, data.biggestExpense.title, innerW),
        innerX,
        y + 56
      );

      const baseStr = formatTwd(data.biggestExpense.baseAmount);
      ctx.fillStyle = inkMain;
      ctx.font = `800 38px ${FONT_STACK}`;
      ctx.fillText(baseStr, innerX, y + 128);
      if (data.biggestExpense.foreignText) {
        const bw = ctx.measureText(baseStr).width;
        ctx.fillStyle = inkSub;
        ctx.font = `700 30px ${FONT_STACK}`;
        ctx.fillText(data.biggestExpense.foreignText, innerX + bw + 24, y + 134);
      }
    }
  } else {
    let y = 312;
    ctx.fillStyle = palette.accent;
    ctx.font = `700 30px ${FONT_STACK}`;
    ctx.fillText('旅程精華總結', padX, y);
    y += 52;

    ctx.fillStyle = inkMain;
    ctx.font = `900 72px ${FONT_STACK}`;
    ctx.fillText('每一筆回憶', padX, y);
    y += 86;
    ctx.fillText('都算得清清楚楚', padX, y);
    y += 116;

    // Apple Music Replay year-end summary sheet (open full-width hairline rows — zero 2x2 grid boxes)
    const summaryRows = [
      { label: '全團總花費', value: formatTwd(data.totalBase) },
      {
        label: '冠軍分類',
        value: data.topCategory
          ? `${data.topCategory.category} · ${data.topCatPct}%`
          : '無',
      },
      { label: '消費 MVP', value: data.topSpenderName || '無' },
      { label: '平均每日', value: formatTwd(data.avgPerDay) },
    ];
    const rowH = 92;
    ctx.fillStyle = dividerColor;
    ctx.fillRect(padX, y, contentW, 2);
    summaryRows.forEach((row, idx) => {
      const ry = y + idx * rowH;
      ctx.fillStyle = inkMuted;
      ctx.font = `600 28px ${FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.fillText(row.label, padX, ry + 30);

      ctx.fillStyle = inkMain;
      ctx.font = `900 34px ${FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.fillText(truncateText(ctx, row.value, contentW * 0.62), W - padX, ry + 27);
      ctx.textAlign = 'left';

      ctx.fillStyle = dividerColor;
      ctx.fillRect(padX, ry + rowH, contentW, 2);
    });
  }

  // 6. Subtle bottom signature
  ctx.fillStyle = isDark ? 'rgba(255,255,255,0.42)' : 'rgba(15,23,42,0.42)';
  ctx.font = `600 24px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.fillText('Kairos 旅遊助手 · Replay', W / 2, H - 56);

  const { blob, dataUrl } = await canvasToCompactJpeg(canvas, {
    maxWidth: 720,
    maxHeight: 1600,
    quality: 0.85,
  });

  return {
    blob,
    dataUrl,
    filename: `trip-replay-${data.slideIndex + 1}.jpg`,
  };
}

export async function shareOrDownloadReplayImage(
  data: ReplaySharePayload
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const { blob, filename } = await renderReplaySlideImage(data);
  const file = new File([blob], filename, { type: 'image/jpeg' });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      // iOS Safari only renders an image thumbnail preview (and "Save Image")
      // when `files` is shared alone without `title` / `text` / `url`.
      await navigator.share({
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to direct download on non-abort share error
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return 'downloaded';
}
