import { formatForeign, formatTwd } from '../types';
import {
  UNIFIED_SHARE_HEIGHT,
  UNIFIED_SHARE_WIDTH,
  buildPageFilename,
  canvasToCompactJpeg,
  shareImagePages,
  type ShareImagePage,
} from './share-image-utils';

export interface MyExpenseShareItem {
  label: string;
  myForeignMinor: number;
  shareCount: number;
}

export interface MyExpenseShareRow {
  title: string;
  dateLabel: string;
  category: string;
  currency: string;
  myBaseMinor: number;
  isPersonal: boolean;
  items: MyExpenseShareItem[];
}

export interface MyExpensesSharePayload {
  tripName: string;
  userName: string;
  totalBaseMinor: number;
  rows: MyExpenseShareRow[];
  dark?: boolean;
  filenameBase?: string;
}

interface MyExpenseRowSlice {
  row: MyExpenseShareRow;
  items: MyExpenseShareItem[];
  itemStartIndex: number;
  isContinued: boolean;
  hasMore: boolean;
}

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
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${text.slice(0, Math.max(1, lo))}…`;
}

const ITEM_LINE_H = 42;

function measureRowSliceHeight(slice: MyExpenseRowSlice): number {
  const baseH = slice.isContinued ? 96 : 128;
  const itemsH =
    slice.items.length > 0 ? 18 + slice.items.length * ITEM_LINE_H + 14 : 0;
  const moreH = slice.hasMore ? 34 : 0;
  return baseH + itemsH + moreH;
}

/**
 * Renders the user's personal & split expense summary into one or more crisp
 * uniform 3:4 portrait pages (1200x1600px exported) with `第 X / N 頁` badge
 * whenever pagination is required.
 */
export async function renderMyExpensesCardImages(
  payload: MyExpensesSharePayload
): Promise<ShareImagePage[]> {
  const W = 1080;
  const H = 1440;
  const PAD = 56;
  const CARD_W = W - PAD * 2;
  const HEADER_H = 330;
  const CONT_HEADER_H = 148;
  const HEADER_GAP = 34;
  const CONT_HEADER_GAP = 28;
  const FOOTER_H = 96;
  const CARD_GAP = 22;

  const page1Budget = H - PAD - HEADER_H - HEADER_GAP - FOOTER_H;
  const contBudget = H - PAD - CONT_HEADER_H - CONT_HEADER_GAP - FOOTER_H;

  const pagePlans: Array<{
    isFirstPage: boolean;
    slices: MyExpenseRowSlice[];
  }> = [{ isFirstPage: true, slices: [] }];

  let currentBudget = page1Budget;
  let currentUsed = 0;

  const openNextPage = () => {
    pagePlans.push({ isFirstPage: false, slices: [] });
    currentBudget = contBudget;
    currentUsed = 0;
  };

  const currentSlices = () => pagePlans[pagePlans.length - 1]!.slices;

  for (const row of payload.rows) {
    const fullSlice: MyExpenseRowSlice = {
      row,
      items: row.items,
      itemStartIndex: 0,
      isContinued: false,
      hasMore: false,
    };
    const fullH = measureRowSliceHeight(fullSlice);
    const gapBefore = currentSlices().length > 0 ? CARD_GAP : 0;

    if (currentUsed + gapBefore + fullH <= currentBudget) {
      currentSlices().push(fullSlice);
      currentUsed += gapBefore + fullH;
      continue;
    }

    if (row.items.length === 0) {
      if (currentSlices().length > 0) {
        openNextPage();
      }
      currentSlices().push(fullSlice);
      currentUsed += fullH;
      continue;
    }

    // Move compact row whole to next page rather than splitting unnecessarily
    if (currentSlices().length > 0 && fullH <= contBudget) {
      openNextPage();
      currentSlices().push(fullSlice);
      currentUsed += fullH;
      continue;
    }

    // Split a very long itemized expense across pages
    let cursor = 0;
    while (cursor < row.items.length) {
      const isContinued = cursor > 0;
      const remainingItems = row.items.slice(cursor);
      const restSlice: MyExpenseRowSlice = {
        row,
        items: remainingItems,
        itemStartIndex: cursor,
        isContinued,
        hasMore: false,
      };
      const restGap = currentSlices().length > 0 ? CARD_GAP : 0;
      const restH = measureRowSliceHeight(restSlice);
      if (currentUsed + restGap + restH <= currentBudget) {
        currentSlices().push(restSlice);
        currentUsed += restGap + restH;
        cursor = row.items.length;
        break;
      }

      const overhead = (isContinued ? 96 : 128) + 18 + 14 + 34;
      const availForItems = currentBudget - currentUsed - restGap - overhead;
      const fitCount = Math.floor(availForItems / ITEM_LINE_H);

      if (fitCount < 3 && currentSlices().length > 0) {
        openNextPage();
        continue;
      }

      const maxTake = Math.max(1, remainingItems.length - 1);
      const take = Math.max(1, Math.min(Math.max(1, fitCount), maxTake));
      const partialSlice: MyExpenseRowSlice = {
        row,
        items: row.items.slice(cursor, cursor + take),
        itemStartIndex: cursor,
        isContinued,
        hasMore: true,
      };
      currentSlices().push(partialSlice);
      cursor += take;
      openNextPage();
    }
  }

  const totalPages = pagePlans.length;
  const dark = Boolean(payload.dark);
  const pal = dark
    ? {
        bgStops: ['#061e24', '#0b333c', '#091926'] as const,
        orbs: ['#10b981', '#0ea5e9', '#6366f1'] as const,
        orbAlpha: [0.42, 0.36, 0.24] as const,
        glass: 'rgba(255, 255, 255, 0.11)',
        glassPill: 'rgba(255, 255, 255, 0.14)',
        border: 'rgba(255, 255, 255, 0.20)',
        ink: '#ffffff',
        muted: 'rgba(255, 255, 255, 0.72)',
        accent: '#6ee7b7',
        watermark: 'rgba(255, 255, 255, 0.24)',
        itemInk: 'rgba(255, 255, 255, 0.86)',
        itemAmt: '#ffffff',
        divider: 'rgba(255, 255, 255, 0.14)',
      }
    : {
        bgStops: ['#ecfdf5', '#d1fae5', '#ecfeff'] as const,
        orbs: ['#34d399', '#38bdf8', '#818cf8'] as const,
        orbAlpha: [0.28, 0.24, 0.18] as const,
        glass: 'rgba(255, 255, 255, 0.72)',
        glassPill: 'rgba(255, 255, 255, 0.78)',
        border: 'rgba(15, 23, 42, 0.08)',
        ink: '#0f172a',
        muted: 'rgba(15, 23, 42, 0.62)',
        accent: '#047857',
        watermark: 'rgba(15, 23, 42, 0.06)',
        itemInk: '#334155',
        itemAmt: '#0f172a',
        divider: 'rgba(15, 23, 42, 0.08)',
      };

  const filenameBase = payload.filenameBase || 'kairos-my-expenses.jpg';
  const outputPages: ShareImagePage[] = [];

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const plan = pagePlans[pageIdx]!;
    const sliceHeights = plan.slices.map(measureRowSliceHeight);
    const activeHeaderH = plan.isFirstPage ? HEADER_H : CONT_HEADER_H;
    const activeHeaderGap = plan.isFirstPage ? HEADER_GAP : CONT_HEADER_GAP;

    const canvas = document.createElement('canvas');
    canvas.width = UNIFIED_SHARE_WIDTH;
    canvas.height = UNIFIED_SHARE_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法建立圖片畫布');
    ctx.scale(UNIFIED_SHARE_WIDTH / W, UNIFIED_SHARE_HEIGHT / H);

    // 1. Replay-style full-canvas aurora gradient
    const bgGrad = ctx.createLinearGradient(0, 0, W * 0.85, H);
    bgGrad.addColorStop(0, pal.bgStops[0]);
    bgGrad.addColorStop(0.5, pal.bgStops[1]);
    bgGrad.addColorStop(1, pal.bgStops[2]);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // 2. Ambient aurora orbs
    const orbConfigs = [
      { x: W * 0.16, y: 180, r: 460, color: pal.orbs[0], alpha: pal.orbAlpha[0] },
      { x: W * 0.86, y: H * 0.76, r: 500, color: pal.orbs[1], alpha: pal.orbAlpha[1] },
      { x: W * 0.52, y: H * 0.44, r: 400, color: pal.orbs[2], alpha: pal.orbAlpha[2] },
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

    // 3. Subtle Replay-style watermark typography
    ctx.save();
    ctx.globalCompositeOperation = dark ? 'overlay' : 'multiply';
    ctx.fillStyle = pal.watermark;
    ctx.font = `900 170px ${FONT_STACK}`;
    ctx.textBaseline = 'top';
    ctx.fillText('MY SPEND', 24, 180);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('JOURNEY', W - 24, H - 48);
    ctx.restore();

    // 4. Frosted Glass Header Card
    const hx = PAD;
    const hy = PAD;
    roundRect(ctx, hx, hy, CARD_W, activeHeaderH, 36);
    ctx.fillStyle = pal.glass;
    ctx.fill();
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (plan.isFirstPage) {
      let pagePillW = 0;
      if (totalPages > 1) {
        const pagePillText = `第 ${pageIdx + 1} / ${totalPages} 頁`;
        ctx.font = `700 22px ${FONT_STACK}`;
        pagePillW = Math.max(150, ctx.measureText(pagePillText).width + 40);
        roundRect(
          ctx,
          hx + CARD_W - 48 - pagePillW,
          hy + 42,
          pagePillW,
          44,
          22
        );
        ctx.fillStyle = pal.glassPill;
        ctx.fill();
        ctx.fillStyle = pal.accent;
        ctx.textAlign = 'center';
        ctx.fillText(
          pagePillText,
          hx + CARD_W - 48 - pagePillW / 2,
          hy + 72
        );
        ctx.textAlign = 'left';
      }

      const badgeLabel = `✦  KAIROS · 我的消費 · 共 ${payload.rows.length} 筆`;
      ctx.font = `700 22px ${FONT_STACK}`;
      const maxBadgeW = CARD_W - 96 - (pagePillW > 0 ? pagePillW + 16 : 0);
      const badgeW = Math.min(maxBadgeW, ctx.measureText(badgeLabel).width + 44);
      roundRect(ctx, hx + 48, hy + 42, badgeW, 44, 22);
      ctx.fillStyle = pal.glassPill;
      ctx.fill();
      ctx.fillStyle = pal.accent;
      ctx.fillText(
        truncateText(ctx, badgeLabel, badgeW - 36),
        hx + 70,
        hy + 72
      );

      ctx.fillStyle = pal.ink;
      ctx.font = `900 44px ${FONT_STACK}`;
      ctx.fillText(
        truncateText(ctx, payload.tripName, CARD_W - 96),
        hx + 48,
        hy + 148
      );

      ctx.fillStyle = pal.muted;
      ctx.font = `600 26px ${FONT_STACK}`;
      ctx.fillText(`${payload.userName} 的實際消費`, hx + 48, hy + 206);

      ctx.fillStyle = pal.ink;
      ctx.font = `900 62px ${FONT_STACK}`;
      ctx.fillText(formatTwd(payload.totalBaseMinor), hx + 48, hy + 286);
    } else {
      // Compact continuation header
      const pagePillText = `第 ${pageIdx + 1} / ${totalPages} 頁`;
      ctx.font = `700 22px ${FONT_STACK}`;
      const pagePillW = Math.max(150, ctx.measureText(pagePillText).width + 40);
      roundRect(
        ctx,
        hx + CARD_W - 40 - pagePillW,
        hy + 28,
        pagePillW,
        42,
        21
      );
      ctx.fillStyle = pal.glassPill;
      ctx.fill();
      ctx.fillStyle = pal.accent;
      ctx.textAlign = 'center';
      ctx.fillText(pagePillText, hx + CARD_W - 40 - pagePillW / 2, hy + 56);
      ctx.textAlign = 'left';

      ctx.fillStyle = pal.accent;
      ctx.font = `700 22px ${FONT_STACK}`;
      ctx.fillText('✦  KAIROS · 我的消費明細', hx + 40, hy + 56);

      ctx.fillStyle = pal.ink;
      ctx.font = `800 32px ${FONT_STACK}`;
      const totalStr = formatTwd(payload.totalBaseMinor);
      const totalW = ctx.measureText(totalStr).width;
      ctx.textAlign = 'right';
      ctx.fillText(totalStr, hx + CARD_W - 40, hy + 114);
      ctx.textAlign = 'left';

      ctx.fillStyle = pal.ink;
      ctx.font = `700 28px ${FONT_STACK}`;
      ctx.fillText(
        truncateText(
          ctx,
          `${payload.tripName} · ${payload.userName}`,
          CARD_W - 100 - totalW
        ),
        hx + 40,
        hy + 114
      );
    }

    // 5. Expense Frosted Glass Cards
    let cursorY = hy + activeHeaderH + activeHeaderGap;
    plan.slices.forEach((slice, idx) => {
      const { row } = slice;
      const rh = sliceHeights[idx]!;
      roundRect(ctx, PAD, cursorY, CARD_W, rh, 28);
      ctx.fillStyle = pal.glass;
      ctx.fill();
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Subtle left accent bar
      roundRect(ctx, PAD + 16, cursorY + 24, 6, slice.isContinued ? 48 : 62, 3);
      ctx.fillStyle = row.isPersonal ? '#6366f1' : '#10b981';
      ctx.fill();

      if (slice.isContinued) {
        ctx.fillStyle = pal.muted;
        ctx.font = `600 22px ${FONT_STACK}`;
        const rangeLabel = `第 ${slice.itemStartIndex + 1}–${slice.itemStartIndex + slice.items.length} 項`;
        const rangeW = ctx.measureText(rangeLabel).width;
        ctx.textAlign = 'right';
        ctx.fillText(rangeLabel, PAD + CARD_W - 36, cursorY + 56);
        ctx.textAlign = 'left';

        ctx.fillStyle = pal.ink;
        ctx.font = `700 28px ${FONT_STACK}`;
        ctx.fillText(
          truncateText(ctx, `${row.title} · 續上頁`, CARD_W - 96 - rangeW),
          PAD + 40,
          cursorY + 58
        );
      } else {
        // Amount on right
        const amountStr = formatTwd(row.myBaseMinor);
        ctx.font = `800 34px ${FONT_STACK}`;
        const amountW = ctx.measureText(amountStr).width;
        ctx.fillStyle = pal.ink;
        ctx.textAlign = 'right';
        ctx.fillText(amountStr, PAD + CARD_W - 36, cursorY + 62);
        ctx.textAlign = 'left';

        // Title
        ctx.fillStyle = pal.ink;
        ctx.font = `700 30px ${FONT_STACK}`;
        const titleMaxW = CARD_W - 76 - amountW - 28;
        ctx.fillText(
          truncateText(ctx, row.title, titleMaxW),
          PAD + 40,
          cursorY + 60
        );

        // Metadata subtitle
        const meta = [
          row.dateLabel,
          row.category,
          row.isPersonal ? '個人私帳' : '團體分帳',
        ]
          .filter(Boolean)
          .join(' · ');
        ctx.fillStyle = pal.muted;
        ctx.font = `500 22px ${FONT_STACK}`;
        ctx.fillText(truncateText(ctx, meta, titleMaxW), PAD + 40, cursorY + 98);
      }

      // Line items
      if (slice.items.length > 0) {
        const divY = cursorY + (slice.isContinued ? 88 : 124);
        ctx.strokeStyle = pal.divider;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(PAD + 40, divY);
        ctx.lineTo(PAD + CARD_W - 36, divY);
        ctx.stroke();

        slice.items.forEach((it, i) => {
          const iy = divY + 34 + i * ITEM_LINE_H;
          const itemLabel =
            it.shareCount > 1
              ? `${it.label} · ${it.shareCount} 人平分`
              : it.label;
          const fStr = formatForeign(row.currency, it.myForeignMinor);
          ctx.font = `600 22px ${FONT_STACK}`;
          const fw = ctx.measureText(fStr).width;

          ctx.fillStyle = pal.itemInk;
          ctx.font = `500 22px ${FONT_STACK}`;
          ctx.fillText(
            truncateText(ctx, itemLabel, CARD_W - 76 - fw - 24),
            PAD + 40,
            iy
          );

          ctx.fillStyle = pal.itemAmt;
          ctx.font = `600 22px ${FONT_STACK}`;
          ctx.textAlign = 'right';
          ctx.fillText(fStr, PAD + CARD_W - 36, iy);
          ctx.textAlign = 'left';
        });

        if (slice.hasMore) {
          const remaining =
            row.items.length - (slice.itemStartIndex + slice.items.length);
          const moreY = divY + 34 + slice.items.length * ITEM_LINE_H;
          ctx.fillStyle = pal.accent;
          ctx.font = `600 21px ${FONT_STACK}`;
          ctx.fillText(`續下頁，還有 ${remaining} 項…`, PAD + 40, moreY);
        }
      }

      cursorY += rh + CARD_GAP;
    });

    // Footer
    ctx.fillStyle = pal.muted;
    ctx.font = `500 20px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    const footerLabel =
      totalPages > 1
        ? `Kairos 旅遊助手 · 我的消費明細 · 第 ${pageIdx + 1} / ${totalPages} 頁`
        : 'Kairos 旅遊助手 · 我的消費明細';
    ctx.fillText(footerLabel, W / 2, H - 36);
    ctx.textAlign = 'left';

    const { blob, dataUrl } = await canvasToCompactJpeg(canvas);
    outputPages.push({
      blob,
      dataUrl,
      filename: buildPageFilename(filenameBase, pageIdx, totalPages),
      label: totalPages > 1 ? `第 ${pageIdx + 1} / ${totalPages} 頁` : undefined,
    });
  }

  return outputPages;
}

export async function renderMyExpensesCardImage(
  payload: MyExpensesSharePayload
): Promise<{ blob: Blob; dataUrl: string; filename: string }> {
  const pages = await renderMyExpensesCardImages(payload);
  const first = pages[0];
  if (!first) throw new Error('產生消費明細圖卡失敗');
  return {
    blob: first.blob,
    dataUrl: first.dataUrl,
    filename: first.filename,
  };
}

export async function shareOrDownloadMyExpensesImage(
  payload: MyExpensesSharePayload
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const pages = await renderMyExpensesCardImages(payload);
  return shareImagePages(pages, '我的消費明細');
}
