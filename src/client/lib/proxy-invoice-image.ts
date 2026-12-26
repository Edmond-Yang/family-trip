import type { ExpenseRecord, SettlementResponse, TripMember } from '../types';
import {
  UNIFIED_SHARE_HEIGHT,
  UNIFIED_SHARE_WIDTH,
  buildPageFilename,
  canvasToCompactJpeg,
  type ShareImagePage,
} from './share-image-utils';

export interface ProxyInvoiceItemLine {
  label: string;
  foreignText: string;
}

export interface ProxyInvoiceExpenseEntry {
  expenseId: string;
  title: string;
  spentAt: string;
  currency: string;
  paidById: string | null;
  paidByName: string;
  owedBaseMinor: number;
  owedForeignMinor: number;
  items: ProxyInvoiceItemLine[];
  metaNote: string;
}

export interface ProxyInvoicePayerSummary {
  payerId: string;
  payerName: string;
  amountBaseMinor: number;
}

export interface ProxyInvoiceData {
  proxyUser: TripMember;
  entries: ProxyInvoiceExpenseEntry[];
  totalOwedBase: number;
  totalPaidBase: number;
  totalItemCount: number;
  byPayer: ProxyInvoicePayerSummary[];
  prepaidNetBase: number;
  netDueBase: number;
  netCreditBase: number;
}

export interface ProxyInvoiceImageOptions {
  tripName: string;
  dateLabel: string;
  invoice: ProxyInvoiceData;
  dark?: boolean;
  filenameBase?: string;
}

interface ProxyInvoiceEntrySlice {
  entry: ProxyInvoiceExpenseEntry;
  items: ProxyInvoiceItemLine[];
  itemStartIndex: number;
  isContinued: boolean;
  hasMore: boolean;
}

function formatForeign(amountMinor: number, currency: string): string {
  return `${currency} ${amountMinor.toLocaleString('zh-TW')}`;
}

function formatTwd(n: number): string {
  return `NT$ ${Math.round(n).toLocaleString('zh-TW')}`;
}

export function buildProxyInvoiceData(
  proxyUser: TripMember,
  expenses: ExpenseRecord[],
  memberNameMap: Map<string, string>,
  settlement: SettlementResponse | null
): ProxyInvoiceData {
  const entries: ProxyInvoiceExpenseEntry[] = [];
  const payerTotals = new Map<string, number>();
  let totalOwedBase = 0;
  let totalItemCount = 0;

  const sortedExpenses = [...expenses]
    .filter((e) => e.status === 'settled_split')
    .sort((a, b) => a.spentAt.localeCompare(b.spentAt));

  for (const exp of sortedExpenses) {
    const split = exp.breakdown?.splits.find(
      (s) => s.userId === proxyUser.user_id && s.owedBaseMinor > 0
    );
    if (!split) continue;

    const paidById = exp.paidBy;
    const paidByName = paidById
      ? memberNameMap.get(paidById) || '團員'
      : '未指定';

    const items: ProxyInvoiceItemLine[] = [];
    if (exp.splitMode === 'itemized' && exp.items.length > 0) {
      for (const item of exp.items) {
        if (!item.participantIds.includes(proxyUser.user_id)) continue;
        const displayLabel =
          item.translatedLabel && item.translatedLabel !== item.label
            ? `${item.translatedLabel} · ${item.label}`
            : item.label || '未命名品項';
        const sharedCount = item.participantIds.length;
        const foreignText =
          sharedCount > 1
            ? `${formatForeign(item.amountMinor, exp.currency)} ÷ ${sharedCount}`
            : formatForeign(item.amountMinor, exp.currency);
        items.push({ label: displayLabel, foreignText });
      }
    } else if (exp.items.length > 0) {
      // Include receipt line items even for equal/shares/exact splits so the invoice shows every purchased item
      const splitCount = exp.breakdown?.splits.length ?? 1;
      for (const item of exp.items) {
        const displayLabel =
          item.translatedLabel && item.translatedLabel !== item.label
            ? `${item.translatedLabel} · ${item.label}`
            : item.label || '未命名品項';
        const foreignText =
          exp.splitMode === 'equal' && splitCount > 1
            ? `${formatForeign(item.amountMinor, exp.currency)} ÷ ${splitCount}`
            : formatForeign(item.amountMinor, exp.currency);
        items.push({ label: displayLabel, foreignText });
      }
    }

    const metaParts: string[] = [];
    if (exp.currency !== 'TWD') {
      const rate = exp.breakdown?.effectiveFxRate ?? exp.fxRate;
      metaParts.push(`匯率 ${Number(rate.toFixed(4))}`);
    }
    if ((exp.breakdown?.fxFeeBaseMinor ?? 0) > 0) {
      metaParts.push('含手續費');
    }
    if (exp.taxRefundMinor > 0 || (exp.taxRefundBaseMinor ?? 0) > 0) {
      metaParts.push('已扣退稅');
    }
    if (exp.cashbackShared && (exp.breakdown?.cashbackBaseMinor ?? 0) > 0) {
      metaParts.push('已折回饋');
    }
    if (items.length === 0) {
      const splitCount = exp.breakdown?.splits.length ?? 1;
      if (exp.splitMode === 'equal' && splitCount > 1) {
        metaParts.unshift(`${splitCount} 人平均分攤`);
      } else if (exp.splitMode === 'shares') {
        metaParts.unshift('依份數比例');
      } else if (exp.splitMode === 'exact') {
        metaParts.unshift('指定金額');
      }
    }

    entries.push({
      expenseId: exp.id,
      title: exp.title,
      spentAt: exp.spentAt,
      currency: exp.currency,
      paidById,
      paidByName,
      owedBaseMinor: split.owedBaseMinor,
      owedForeignMinor: split.owedForeignMinor,
      items,
      metaNote: metaParts.join(' · '),
    });

    totalOwedBase += split.owedBaseMinor;
    totalItemCount += items.length > 0 ? items.length : 1;
    if (paidById) {
      payerTotals.set(
        paidById,
        (payerTotals.get(paidById) ?? 0) + split.owedBaseMinor
      );
    }
  }

  const byPayer: ProxyInvoicePayerSummary[] = [...payerTotals.entries()]
    .map(([payerId, amountBaseMinor]) => ({
      payerId,
      payerName: memberNameMap.get(payerId) || '團員',
      amountBaseMinor,
    }))
    .sort((a, b) => b.amountBaseMinor - a.amountBaseMinor);

  const balanceRow = settlement?.balances.find(
    (b) => b.userId === proxyUser.user_id
  );
  const totalPaidBase = balanceRow?.totalPaidBase ?? 0;
  const prepaidNetBase = balanceRow?.prepaidNetBase ?? 0;
  // Exact ledger balance identity: netBalanceBase = totalPaidBase - totalOwedBase + prepaidNetBase
  // (> 0 means net receivable/creditor; < 0 means net due/debtor)
  const rawNetDue = totalOwedBase - totalPaidBase - prepaidNetBase;
  const netDueBase = Math.max(0, rawNetDue);
  const netCreditBase = Math.max(0, -rawNetDue);

  return {
    proxyUser,
    entries,
    totalOwedBase,
    totalPaidBase,
    totalItemCount,
    byPayer,
    prepaidNetBase,
    netDueBase,
    netCreditBase,
  };
}

function drawRoundedRect(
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

const ITEM_ROW_H = 26;

function measureSliceHeight(slice: ProxyInvoiceEntrySlice): number {
  const baseRowH = slice.isContinued ? 44 : 52;
  const itemsH =
    slice.items.length > 0
      ? slice.items.length * ITEM_ROW_H + 6
      : slice.isContinued
        ? 0
        : 22;
  const contNoteH = slice.hasMore ? 22 : 0;
  const metaH = !slice.hasMore && slice.entry.metaNote ? 20 : 0;
  return baseRowH + itemsH + contNoteH + metaH + 14;
}

/**
 * Paginates a member's itemized expense invoice into one or more crisp uniform
 * 3:4 portrait pages (logical 800x1066 scaled cleanly to exact 1200x1600px).
 * Even a single receipt with 15+ line items splits cleanly across pages.
 */
export async function generateProxyInvoiceImages(
  opts: ProxyInvoiceImageOptions
): Promise<ShareImagePage[]> {
  const {
    tripName,
    dateLabel,
    invoice,
    dark = false,
    filenameBase = 'kairos-member-expenses.jpg',
  } = opts;

  const width = 800;
  const pad = 40;
  const cardW = width - pad * 2;
  const scale = UNIFIED_SHARE_WIDTH / width;
  const PAGE_H = Math.floor(UNIFIED_SHARE_HEIGHT / scale);

  const palette = dark
    ? {
        bgStops: ['#0b1026', '#161b3a', '#0c1528'] as const,
        orbs: ['#38bdf8', '#818cf8', '#2dd4bf'] as const,
        orbAlpha: [0.40, 0.36, 0.24] as const,
        glass: 'rgba(255, 255, 255, 0.11)',
        glassInner: 'rgba(255, 255, 255, 0.08)',
        glassPill: 'rgba(255, 255, 255, 0.15)',
        border: 'rgba(255, 255, 255, 0.20)',
        divider: 'rgba(255, 255, 255, 0.14)',
        ink: '#ffffff',
        muted: 'rgba(255, 255, 255, 0.72)',
        accent: '#93c5fd',
        watermark: 'rgba(255, 255, 255, 0.22)',
      }
    : {
        bgStops: ['#eef2ff', '#e0f2fe', '#f0f9ff'] as const,
        orbs: ['#60a5fa', '#818cf8', '#38bdf8'] as const,
        orbAlpha: [0.28, 0.24, 0.18] as const,
        glass: 'rgba(255, 255, 255, 0.74)',
        glassInner: 'rgba(255, 255, 255, 0.62)',
        glassPill: 'rgba(255, 255, 255, 0.84)',
        border: 'rgba(15, 23, 42, 0.08)',
        divider: 'rgba(15, 23, 42, 0.08)',
        ink: '#0f172a',
        muted: 'rgba(15, 23, 42, 0.62)',
        accent: '#1d4ed8',
        watermark: 'rgba(15, 23, 42, 0.06)',
      };

  const fontFamily =
    '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang TC", "Noto Sans TC", sans-serif';

  const isProxy = Boolean(invoice.proxyUser.is_proxy);
  const heroHeaderH = 228;
  const contHeaderH = 88;
  const entriesHeaderH = 36;
  const entriesSummaryFooterH = invoice.entries.length > 0 ? 52 : 0;
  const footerH = 54;
  const fixedBottom = footerH + pad;
  const cardInnerPad = 20;

  const measurePayerCardH = (count: number, includePrepaidNote: boolean) =>
    count > 0 ? 54 + count * 42 + (includePrepaidNote ? 34 : 0) + 14 : 0;

  const MAX_PAYERS_PAGE1 = 11;
  const MAX_PAYERS_CONT = 17;
  const page1Payers = invoice.byPayer.slice(0, MAX_PAYERS_PAGE1);
  const overflowPayers = invoice.byPayer.slice(MAX_PAYERS_PAGE1);
  const hasOverflowPayers = overflowPayers.length > 0;
  const page1PayerCardH = measurePayerCardH(
    page1Payers.length,
    !hasOverflowPayers &&
      (invoice.prepaidNetBase !== 0 || invoice.totalPaidBase > 0)
  );

  const page1FixedTop =
    pad +
    heroHeaderH +
    (page1PayerCardH > 0 ? 20 + page1PayerCardH : 0) +
    20 +
    entriesHeaderH;
  const contFixedTop = pad + contHeaderH + 18;

  const rawPage1Budget = hasOverflowPayers
    ? 0
    : PAGE_H -
      page1FixedTop -
      fixedBottom -
      cardInnerPad -
      entriesSummaryFooterH;
  const contBudget = Math.max(
    360,
    PAGE_H - contFixedTop - fixedBottom - cardInnerPad - entriesSummaryFooterH
  );

  // Plan paginated slices (including overflow payer summary pages when 12+ payers exist)
  const pagePlans: Array<{
    isFirstPage: boolean;
    payers?: {
      items: ProxyInvoicePayerSummary[];
      isContinued: boolean;
      showPrepaidNote: boolean;
    };
    slices: ProxyInvoiceEntrySlice[];
  }> = [];

  const hasAdjustmentNote =
    invoice.prepaidNetBase !== 0 || invoice.totalPaidBase > 0;
  const firstPagePayers =
    page1Payers.length > 0
      ? {
          items: page1Payers,
          isContinued: false,
          showPrepaidNote: !hasOverflowPayers && hasAdjustmentNote,
        }
      : undefined;

  const pushOverflowPayerPages = () => {
    for (let i = 0; i < overflowPayers.length; i += MAX_PAYERS_CONT) {
      const chunk = overflowPayers.slice(i, i + MAX_PAYERS_CONT);
      const isLastChunk = i + MAX_PAYERS_CONT >= overflowPayers.length;
      pagePlans.push({
        isFirstPage: false,
        payers: {
          items: chunk,
          isContinued: true,
          showPrepaidNote: isLastChunk && hasAdjustmentNote,
        },
        slices: [],
      });
    }
  };

  if (invoice.entries.length === 0) {
    pagePlans.push({ isFirstPage: true, payers: firstPagePayers, slices: [] });
    pushOverflowPayerPages();
  } else {
    const startEntriesOnLaterPage = hasOverflowPayers || rawPage1Budget < 200;
    pagePlans.push({ isFirstPage: true, payers: firstPagePayers, slices: [] });
    pushOverflowPayerPages();
    if (startEntriesOnLaterPage) {
      pagePlans.push({ isFirstPage: false, slices: [] });
    }

    let currentBudget = startEntriesOnLaterPage ? contBudget : rawPage1Budget;
    let currentUsed = 0;

    const openNextPage = () => {
      pagePlans.push({ isFirstPage: false, slices: [] });
      currentBudget = contBudget;
      currentUsed = 0;
    };

    const currentSlices = () => pagePlans[pagePlans.length - 1]!.slices;

    for (const entry of invoice.entries) {
      const fullSlice: ProxyInvoiceEntrySlice = {
        entry,
        items: entry.items,
        itemStartIndex: 0,
        isContinued: false,
        hasMore: false,
      };
      const fullH = measureSliceHeight(fullSlice);

      if (currentUsed + fullH <= currentBudget) {
        currentSlices().push(fullSlice);
        currentUsed += fullH;
        continue;
      }

      if (entry.items.length === 0) {
        if (currentSlices().length > 0) {
          openNextPage();
        }
        currentSlices().push(fullSlice);
        currentUsed += fullH;
        continue;
      }

      // Avoid splitting a compact expense across pages when it fits whole on a fresh page
      if (currentSlices().length > 0 && fullH <= contBudget) {
        openNextPage();
        currentSlices().push(fullSlice);
        currentUsed += fullH;
        continue;
      }

      // Split long receipt items cleanly across pages
      let cursor = 0;
      while (cursor < entry.items.length) {
        const isContinued = cursor > 0;
        const remainingItems = entry.items.slice(cursor);
        const restSlice: ProxyInvoiceEntrySlice = {
          entry,
          items: remainingItems,
          itemStartIndex: cursor,
          isContinued,
          hasMore: false,
        };
        const restH = measureSliceHeight(restSlice);
        if (currentUsed + restH <= currentBudget) {
          currentSlices().push(restSlice);
          currentUsed += restH;
          cursor = entry.items.length;
          break;
        }

        const overhead = (isContinued ? 44 : 52) + 6 + 22 + 14;
        const availForItems = currentBudget - currentUsed - overhead;
        const fitCount = Math.floor(availForItems / ITEM_ROW_H);

        if (fitCount < 3 && currentSlices().length > 0) {
          openNextPage();
          continue;
        }

        const maxTake = Math.max(1, remainingItems.length - 1);
        const take = Math.max(1, Math.min(Math.max(1, fitCount), maxTake));
        const partialSlice: ProxyInvoiceEntrySlice = {
          entry,
          items: entry.items.slice(cursor, cursor + take),
          itemStartIndex: cursor,
          isContinued,
          hasMore: true,
        };
        currentSlices().push(partialSlice);
        cursor += take;
        openNextPage();
      }
    }
  }

  const totalPages = pagePlans.length;
  const outputPages: ShareImagePage[] = [];

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const plan = pagePlans[pageIdx]!;
    const isLastPage = pageIdx === totalPages - 1;
    const showEntriesCard =
      plan.slices.length > 0 || (plan.isFirstPage && invoice.entries.length === 0);
    const sliceHeights = plan.slices.map(measureSliceHeight);
    const includeSummaryBar = isLastPage && invoice.entries.length > 0;
    const entriesBodyH = showEntriesCard
      ? plan.slices.length > 0
        ? sliceHeights.reduce((sum, h) => sum + h, 0) +
          cardInnerPad +
          (includeSummaryBar ? entriesSummaryFooterH : 0)
        : 72
      : 0;

    const height = PAGE_H;

    const canvas = document.createElement('canvas');
    canvas.width = UNIFIED_SHARE_WIDTH;
    canvas.height = UNIFIED_SHARE_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法初始化繪圖畫布');
    ctx.scale(scale, scale);

    // 1. Replay-style full-canvas aurora gradient (cover full 1200x1600 canvas cleanly)
    const bgGrad = ctx.createLinearGradient(0, 0, width * 0.85, height);
    bgGrad.addColorStop(0, palette.bgStops[0]);
    bgGrad.addColorStop(0.5, palette.bgStops[1]);
    bgGrad.addColorStop(1, palette.bgStops[2]);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height + 2);

    // 2. Ambient aurora orbs (matching Replay & Settlement cards)
    const orbConfigs = [
      { x: width * 0.16, y: 130, r: 350, color: palette.orbs[0], alpha: palette.orbAlpha[0] },
      { x: width * 0.86, y: height * 0.78, r: 380, color: palette.orbs[1], alpha: palette.orbAlpha[1] },
      { x: width * 0.54, y: height * 0.44, r: 300, color: palette.orbs[2], alpha: palette.orbAlpha[2] },
    ];
    for (const orb of orbConfigs) {
      ctx.save();
      ctx.globalAlpha = orb.alpha;
      const rad = ctx.createRadialGradient(orb.x, orb.y, 0, orb.x, orb.y, orb.r);
      rad.addColorStop(0, orb.color);
      rad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, width, height + 2);
      ctx.restore();
    }

    // 3. Subtle Replay-style blended watermark typography
    ctx.save();
    ctx.globalCompositeOperation = dark ? 'overlay' : 'multiply';
    ctx.fillStyle = palette.watermark;
    ctx.font = `900 124px ${fontFamily}`;
    ctx.textBaseline = 'top';
    ctx.fillText(isProxy ? 'INVOICE' : 'TRANSFER', 16, 130);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('DETAILS', width - 16, height - 30);
    ctx.restore();

    let y = pad;

    if (plan.isFirstPage) {
      // 4. Unified Replay Frosted Glass Hero Header Card
      drawRoundedRect(ctx, pad, y, cardW, heroHeaderH, 28);
      ctx.fillStyle = palette.glass;
      ctx.fill();
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Right-aligned frosted pills: optional page badge + item count pill
      let rightCursor = pad + cardW - 26;
      if (totalPages > 1) {
        const pageBadgeText = `第 ${pageIdx + 1} / ${totalPages} 頁`;
        ctx.font = `700 13px ${fontFamily}`;
        const pageBadgeW = Math.max(
          86,
          ctx.measureText(pageBadgeText).width + 24
        );
        drawRoundedRect(ctx, rightCursor - pageBadgeW, y + 22, pageBadgeW, 28, 14);
        ctx.fillStyle = palette.glassPill;
        ctx.fill();
        ctx.fillStyle = palette.accent;
        ctx.textAlign = 'center';
        ctx.fillText(pageBadgeText, rightCursor - pageBadgeW / 2, y + 41);
        rightCursor -= pageBadgeW + 8;
      }

      const countBadgeText = `共 ${invoice.totalItemCount} 項`;
      ctx.font = `700 13px ${fontFamily}`;
      const countBadgeW = Math.max(
        76,
        ctx.measureText(countBadgeText).width + 24
      );
      drawRoundedRect(ctx, rightCursor - countBadgeW, y + 22, countBadgeW, 28, 14);
      ctx.fillStyle = palette.glassPill;
      ctx.fill();
      ctx.fillStyle = palette.ink;
      ctx.textAlign = 'center';
      ctx.fillText(countBadgeText, rightCursor - countBadgeW / 2, y + 41);

      // Top-left Replay-style sparkle pill
      const badgeLabel = isProxy
        ? `✦  KAIROS · 代購請款單 · ${dateLabel}`
        : `✦  KAIROS · 結算明細單 · ${dateLabel}`;
      ctx.font = `700 13px ${fontFamily}`;
      const maxBadgeW = rightCursor - countBadgeW - 12 - (pad + 26);
      const badgeW = Math.min(maxBadgeW, ctx.measureText(badgeLabel).width + 26);
      drawRoundedRect(ctx, pad + 26, y + 22, badgeW, 28, 14);
      ctx.fillStyle = palette.glassPill;
      ctx.fill();
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'left';
      ctx.fillText(
        truncateText(ctx, badgeLabel, badgeW - 22),
        pad + 39,
        y + 41
      );

      // Title + Trip subtitle
      ctx.fillStyle = palette.ink;
      ctx.font = `800 28px ${fontFamily}`;
      ctx.fillText(
        truncateText(
          ctx,
          isProxy
            ? `給 ${invoice.proxyUser.display_name} 的代購清單`
            : `給 ${invoice.proxyUser.display_name} 的消費明細`,
          cardW - 52
        ),
        pad + 26,
        y + 92
      );
      ctx.fillStyle = palette.muted;
      ctx.font = `600 14px ${fontFamily}`;
      const subParts = [`${tripName}`];
      if (invoice.totalPaidBase > 0 || invoice.prepaidNetBase !== 0) {
        subParts.push(`消費分攤 ${formatTwd(invoice.totalOwedBase)}`);
        if (invoice.totalPaidBase > 0) {
          subParts.push(`本人代墊 ${formatTwd(invoice.totalPaidBase)}`);
        }
        if (invoice.prepaidNetBase > 0) {
          subParts.push(`已預付 ${formatTwd(invoice.prepaidNetBase)}`);
        } else if (invoice.prepaidNetBase < 0) {
          subParts.push(`已預收 ${formatTwd(Math.abs(invoice.prepaidNetBase))}`);
        }
      } else {
        subParts.push(`共 ${invoice.entries.length} 筆消費`);
        subParts.push(`${invoice.totalItemCount} 項商品`);
      }
      const heroSub = subParts.join(' · ');
      ctx.fillText(truncateText(ctx, heroSub, cardW - 52), pad + 26, y + 118);

      // Divider hairline inside hero card
      ctx.strokeStyle = palette.divider;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(pad + 26, y + 136);
      ctx.lineTo(pad + cardW - 26, y + 136);
      ctx.stroke();

      // Hero Total Amount Row
      ctx.fillStyle = palette.muted;
      ctx.font = `600 15px ${fontFamily}`;
      const heroAmountLabel =
        invoice.netCreditBase > 0
          ? '折抵本人代墊後應收總額'
          : invoice.totalPaidBase > 0 || invoice.prepaidNetBase !== 0
            ? '結算互抵後應付總額'
            : isProxy
              ? '代購應付總金額'
              : '應付消費總金額';
      ctx.fillText(heroAmountLabel, pad + 26, y + 188);

      ctx.fillStyle = palette.ink;
      ctx.font = `900 40px ${fontFamily}`;
      ctx.textAlign = 'right';
      ctx.fillText(
        invoice.netCreditBase > 0
          ? `+${formatTwd(invoice.netCreditBase)}`
          : formatTwd(invoice.netDueBase),
        pad + cardW - 26,
        y + 194
      );
      ctx.textAlign = 'left';

      y += heroHeaderH;

      // Payer Summary Frosted Glass Card on Page 1
      if (plan.payers && plan.payers.items.length > 0) {
        const cardH = measurePayerCardH(
          plan.payers.items.length,
          plan.payers.showPrepaidNote
        );
        y += 20;
        drawRoundedRect(ctx, pad, y, cardW, cardH, 24);
        ctx.fillStyle = palette.glass;
        ctx.fill();
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.fillStyle = palette.accent;
        ctx.font = `700 14px ${fontFamily}`;
        ctx.fillText('各代墊人小計 · 請款對象', pad + 24, y + 32);

        let py = y + 54;
        plan.payers.items.forEach((p, idx) => {
          if (idx > 0) {
            ctx.strokeStyle = palette.divider;
            ctx.beginPath();
            ctx.moveTo(pad + 24, py);
            ctx.lineTo(pad + cardW - 24, py);
            ctx.stroke();
          }
          ctx.textAlign = 'left';
          ctx.fillStyle = palette.ink;
          ctx.font = `600 16px ${fontFamily}`;
          ctx.fillText(
            truncateText(ctx, `轉給 ${p.payerName}`, cardW - 200),
            pad + 24,
            py + 27
          );

          ctx.textAlign = 'right';
          ctx.fillStyle = palette.ink;
          ctx.font = `800 17px ${fontFamily}`;
          ctx.fillText(formatTwd(p.amountBaseMinor), pad + cardW - 24, py + 27);
          py += 42;
        });

        if (plan.payers.showPrepaidNote && hasAdjustmentNote) {
          ctx.textAlign = 'left';
          ctx.fillStyle = palette.muted;
          ctx.font = `500 13px ${fontFamily}`;
          const adjNotes: string[] = [];
          if (invoice.totalPaidBase > 0) {
            adjNotes.push(`本人已代墊 ${formatTwd(invoice.totalPaidBase)}`);
          }
          if (invoice.prepaidNetBase > 0) {
            adjNotes.push(`已預付 ${formatTwd(invoice.prepaidNetBase)}`);
          } else if (invoice.prepaidNetBase < 0) {
            adjNotes.push(`已預收 ${formatTwd(Math.abs(invoice.prepaidNetBase))}`);
          }
          ctx.fillText(
            truncateText(
              ctx,
              `＊${adjNotes.join('、')}，互抵後結算金額如上方總計。`,
              cardW - 48
            ),
            pad + 24,
            py + 22
          );
        }

        y += cardH;
      }

      if (showEntriesCard) {
        y += 20;
        ctx.textAlign = 'left';
        ctx.fillStyle = palette.accent;
        ctx.font = `700 15px ${fontFamily}`;
        ctx.fillText(
          `商品與消費明細 · 共 ${invoice.totalItemCount} 項`,
          pad + 6,
          y + 22
        );
        y += entriesHeaderH;
      }
    } else {
      // Compact Replay Frosted Glass Continuation Header for Pages 2..N
      drawRoundedRect(ctx, pad, y, cardW, contHeaderH, 24);
      ctx.fillStyle = palette.glass;
      ctx.fill();
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const pageBadgeText = `第 ${pageIdx + 1} / ${totalPages} 頁`;
      ctx.font = `700 13px ${fontFamily}`;
      const pageBadgeW = Math.max(
        86,
        ctx.measureText(pageBadgeText).width + 24
      );
      drawRoundedRect(
        ctx,
        pad + cardW - 24 - pageBadgeW,
        y + 30,
        pageBadgeW,
        28,
        14
      );
      ctx.fillStyle = palette.glassPill;
      ctx.fill();
      ctx.fillStyle = palette.accent;
      ctx.textAlign = 'center';
      ctx.fillText(
        pageBadgeText,
        pad + cardW - 24 - pageBadgeW / 2,
        y + 49
      );

      ctx.textAlign = 'left';
      ctx.fillStyle = palette.accent;
      ctx.font = `700 12.5px ${fontFamily}`;
      ctx.fillText(
        isProxy
          ? `✦  KAIROS · 代購請款單 · ${dateLabel}`
          : `✦  KAIROS · 結算明細單 · ${dateLabel}`,
        pad + 24,
        y + 32
      );

      ctx.fillStyle = palette.ink;
      ctx.font = `800 20px ${fontFamily}`;
      const contNetText =
        invoice.netCreditBase > 0
          ? `淨應收 +${formatTwd(invoice.netCreditBase)}`
          : `總應付 ${formatTwd(invoice.netDueBase)}`;
      ctx.fillText(
        truncateText(
          ctx,
          `${invoice.proxyUser.display_name} · ${contNetText}`,
          cardW - pageBadgeW - 64
        ),
        pad + 24,
        y + 64
      );

      y += contHeaderH + 18;

      // Overflow Payer Summary Frosted Glass Card on Continuation Pages (when 12+ payers exist)
      if (plan.payers && plan.payers.items.length > 0) {
        const cardH = measurePayerCardH(
          plan.payers.items.length,
          plan.payers.showPrepaidNote
        );
        drawRoundedRect(ctx, pad, y, cardW, cardH, 24);
        ctx.fillStyle = palette.glass;
        ctx.fill();
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.fillStyle = palette.accent;
        ctx.font = `700 14px ${fontFamily}`;
        ctx.fillText('各代墊人小計 · 續上頁', pad + 24, y + 32);

        let py = y + 54;
        plan.payers.items.forEach((p, idx) => {
          if (idx > 0) {
            ctx.strokeStyle = palette.divider;
            ctx.beginPath();
            ctx.moveTo(pad + 24, py);
            ctx.lineTo(pad + cardW - 24, py);
            ctx.stroke();
          }
          ctx.textAlign = 'left';
          ctx.fillStyle = palette.ink;
          ctx.font = `600 16px ${fontFamily}`;
          ctx.fillText(
            truncateText(ctx, `轉給 ${p.payerName}`, cardW - 200),
            pad + 24,
            py + 27
          );

          ctx.textAlign = 'right';
          ctx.fillStyle = palette.ink;
          ctx.font = `800 17px ${fontFamily}`;
          ctx.fillText(formatTwd(p.amountBaseMinor), pad + cardW - 24, py + 27);
          py += 42;
        });

        if (plan.payers.showPrepaidNote && hasAdjustmentNote) {
          ctx.textAlign = 'left';
          ctx.fillStyle = palette.muted;
          ctx.font = `500 13px ${fontFamily}`;
          const adjNotes: string[] = [];
          if (invoice.totalPaidBase > 0) {
            adjNotes.push(`本人已代墊 ${formatTwd(invoice.totalPaidBase)}`);
          }
          if (invoice.prepaidNetBase > 0) {
            adjNotes.push(`已預付 ${formatTwd(invoice.prepaidNetBase)}`);
          } else if (invoice.prepaidNetBase < 0) {
            adjNotes.push(`已預收 ${formatTwd(Math.abs(invoice.prepaidNetBase))}`);
          }
          ctx.fillText(
            truncateText(
              ctx,
              `＊${adjNotes.join('、')}，互抵後結算金額如上方總計。`,
              cardW - 48
            ),
            pad + 24,
            py + 22
          );
        }

        y += cardH;
      }
    }

    // 5. Breakdown Frosted Glass Card
    if (showEntriesCard) {
      drawRoundedRect(ctx, pad, y, cardW, entriesBodyH, 24);
      ctx.fillStyle = palette.glass;
      ctx.fill();
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      if (invoice.entries.length === 0) {
        ctx.textAlign = 'left';
        ctx.fillStyle = palette.muted;
        ctx.font = `500 15px ${fontFamily}`;
        ctx.fillText('目前沒有代購消費紀錄', pad + 24, y + 42);
      } else {
        let rowY = y + 10;
        plan.slices.forEach((slice, idx) => {
          const { entry } = slice;
          const h = sliceHeights[idx]!;
          if (idx > 0) {
            ctx.strokeStyle = palette.divider;
            ctx.beginPath();
            ctx.moveTo(pad + 22, rowY);
            ctx.lineTo(pad + cardW - 22, rowY);
            ctx.stroke();
          }

          const entryItemCount = entry.items.length > 0 ? entry.items.length : 1;
          ctx.textAlign = 'left';
          ctx.fillStyle = palette.ink;
          ctx.font = `700 16px ${fontFamily}`;

          if (slice.isContinued) {
            ctx.fillText(
              truncateText(ctx, `${entry.title} · 續上頁`, cardW - 150),
              pad + 24,
              rowY + 23
            );
            ctx.textAlign = 'right';
            ctx.fillStyle = palette.muted;
            ctx.font = `600 12.5px ${fontFamily}`;
            ctx.fillText(
              `第 ${slice.itemStartIndex + 1}–${slice.itemStartIndex + slice.items.length} 項`,
              pad + cardW - 24,
              rowY + 23
            );
          } else {
            ctx.fillText(
              truncateText(
                ctx,
                `${entry.title} · ${entryItemCount} 項`,
                cardW - 180
              ),
              pad + 24,
              rowY + 24
            );

            ctx.textAlign = 'right';
            ctx.fillStyle = palette.accent;
            ctx.font = `800 17px ${fontFamily}`;
            ctx.fillText(
              formatTwd(entry.owedBaseMinor),
              pad + cardW - 24,
              rowY + 24
            );

            ctx.textAlign = 'left';
            ctx.fillStyle = palette.muted;
            ctx.font = `500 12.5px ${fontFamily}`;
            ctx.fillText(
              truncateText(
                ctx,
                `${entry.spentAt} · ${entry.paidByName} 代墊`,
                cardW - 48
              ),
              pad + 24,
              rowY + 43
            );
          }

          let innerY = rowY + (slice.isContinued ? 38 : 54);

          if (slice.items.length > 0) {
            slice.items.forEach((item, itemIdx) => {
              const globalNum = slice.itemStartIndex + itemIdx + 1;
              if (itemIdx % 2 === 0) {
                drawRoundedRect(
                  ctx,
                  pad + 22,
                  innerY,
                  cardW - 44,
                  ITEM_ROW_H - 2,
                  8
                );
                ctx.fillStyle = palette.glassInner;
                ctx.fill();
              }

              ctx.textAlign = 'left';
              ctx.fillStyle = palette.ink;
              ctx.font = `500 13px ${fontFamily}`;
              ctx.fillText(
                truncateText(ctx, `${globalNum}. ${item.label}`, cardW - 220),
                pad + 32,
                innerY + 16
              );

              ctx.textAlign = 'right';
              ctx.fillStyle = palette.muted;
              ctx.font = `600 13px ${fontFamily}`;
              ctx.fillText(item.foreignText, pad + cardW - 32, innerY + 16);

              innerY += ITEM_ROW_H;
            });
            innerY += 4;
          } else if (!slice.isContinued) {
            ctx.textAlign = 'left';
            ctx.fillStyle = palette.muted;
            ctx.font = `500 13px ${fontFamily}`;
            ctx.fillText(
              `外幣份額：${formatForeign(entry.owedForeignMinor, entry.currency)}`,
              pad + 24,
              innerY + 14
            );
            innerY += 22;
          }

          if (slice.hasMore) {
            const remaining =
              entry.items.length - (slice.itemStartIndex + slice.items.length);
            ctx.textAlign = 'left';
            ctx.fillStyle = palette.accent;
            ctx.font = `600 12px ${fontFamily}`;
            ctx.fillText(
              `續下頁，還有 ${remaining} 項商品…`,
              pad + 24,
              innerY + 14
            );
          } else if (entry.metaNote) {
            ctx.textAlign = 'left';
            ctx.fillStyle = palette.muted;
            ctx.font = `500 12px ${fontFamily}`;
            ctx.fillText(
              truncateText(ctx, entry.metaNote, cardW - 48),
              pad + 24,
              innerY + 13
            );
          }

          rowY += h;
        });

        // Bottom Summary Total Bar on the last page
        if (includeSummaryBar) {
          const footerBarY = y + entriesBodyH - entriesSummaryFooterH;
          ctx.strokeStyle = palette.divider;
          ctx.beginPath();
          ctx.moveTo(pad + 20, footerBarY);
          ctx.lineTo(pad + cardW - 20, footerBarY);
          ctx.stroke();

          ctx.textAlign = 'left';
          ctx.fillStyle = palette.ink;
          ctx.font = `700 15px ${fontFamily}`;
          ctx.fillText(
            `合計：共 ${invoice.entries.length} 筆 · ${invoice.totalItemCount} 項商品`,
            pad + 24,
            footerBarY + 32
          );

          ctx.textAlign = 'right';
          ctx.fillStyle = palette.accent;
          ctx.font = `800 19px ${fontFamily}`;
          ctx.fillText(
            invoice.netCreditBase > 0
              ? `淨應收 +${formatTwd(invoice.netCreditBase)}`
              : `總應付 ${formatTwd(invoice.netDueBase)}`,
            pad + cardW - 24,
            footerBarY + 32
          );
        }
      }

      y += entriesBodyH;
    }

    // Crisp Replay Footer anchored cleanly at bottom of the uniform 3:4 canvas
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.muted;
    ctx.font = `500 13px ${fontFamily}`;
    const footerText =
      totalPages > 1
        ? `Kairos 旅遊助手 · 匯率、手續費與退稅均已依實折算 · 第 ${pageIdx + 1} / ${totalPages} 頁`
        : 'Kairos 旅遊助手 · 匯率、手續費與退稅均已依實折算為台幣';
    ctx.fillText(footerText, width / 2, Math.max(y + 34, height - 28));

    const rendered = await canvasToCompactJpeg(canvas);
    outputPages.push({
      blob: rendered.blob,
      dataUrl: rendered.dataUrl,
      filename: buildPageFilename(filenameBase, pageIdx, totalPages),
      label: totalPages > 1 ? `第 ${pageIdx + 1} / ${totalPages} 頁` : undefined,
    });
  }

  return outputPages;
}

/**
 * Compatibility wrapper returning the first crisp rendered page.
 */
export async function generateProxyInvoiceCardPng(
  opts: ProxyInvoiceImageOptions
): Promise<{ blob: Blob; dataUrl: string }> {
  const pages = await generateProxyInvoiceImages(opts);
  const first = pages[0];
  if (!first) throw new Error('產生消費明細圖卡失敗');
  return { blob: first.blob, dataUrl: first.dataUrl };
}
