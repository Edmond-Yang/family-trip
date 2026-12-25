import { formatTwd, type SettlementResponse } from '../types';
import {
  UNIFIED_SHARE_HEIGHT,
  UNIFIED_SHARE_WIDTH,
  buildPageFilename,
  canvasToCompactJpeg,
  type ShareImagePage,
} from './share-image-utils';

export interface SettlementImageInput {
  tripName: string;
  dateLabel: string;
  settlement: SettlementResponse;
  memberNameMap: Map<string, string>;
  dark?: boolean;
  filenameBase?: string;
}

interface SettlementPagePlan {
  isFirstPage: boolean;
  transfers?: {
    items: SettlementResponse['transfers'];
    isContinued: boolean;
    isEmptyPlaceholder?: boolean;
  };
  balances?: {
    items: SettlementResponse['balances'];
    isContinued: boolean;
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

/**
 * Generates one or more crisp uniform 3:4 portrait Replay-style JPEG settlement
 * cards (exact 1200x1600px), paginating long transfer/balance lists cleanly so
 * every page remains sharp and identical in size on mobile.
 */
export async function generateSettlementCardImages(
  input: SettlementImageInput
): Promise<ShareImagePage[]> {
  const {
    tripName,
    dateLabel,
    settlement,
    memberNameMap,
    dark = false,
    filenameBase = 'kairos-settlement.jpg',
  } = input;
  const resolveMarkStatus = (t: SettlementResponse['transfers'][number]) => {
    const mk = settlement.marks.find(
      (m) =>
        m.from_user_id === t.fromUserId &&
        m.to_user_id === t.toUserId &&
        m.amount_base_minor === t.amountBaseMinor
    );
    if (!mk) return 0; // pending first
    return mk.status === 'owed' ? 1 : 2; // owed group, then paid group at bottom
  };
  const transfers = [...settlement.transfers].sort(
    (a, b) => resolveMarkStatus(a) - resolveMarkStatus(b)
  );
  const balances = settlement.balances;

  const width = 800;
  const pad = 44;
  const contentW = width - pad * 2;
  const scale = UNIFIED_SHARE_WIDTH / width;
  const PAGE_H = Math.floor(UNIFIED_SHARE_HEIGHT / scale);
  const MAX_LOGICAL_H = PAGE_H;

  const headerH = 200;
  const contHeaderH = 92;
  const sectionGap = 24;
  const footerH = 68;

  const transfersCardHeight = (rowCount: number) =>
    74 + Math.max(1, rowCount) * 68 + 16;
  const balancesCardHeight = (memberCount: number) =>
    68 + Math.max(1, Math.ceil(memberCount / 2)) * 66 + 16;

  // Plan pages
  const pagePlans: SettlementPagePlan[] = [{ isFirstPage: true }];
  let currentUsed = pad + headerH + footerH;

  const openNextPage = () => {
    pagePlans.push({ isFirstPage: false });
    currentUsed = pad + contHeaderH + footerH;
  };
  const currentPage = () => pagePlans[pagePlans.length - 1]!;

  // 1. Place transfers across pages
  if (transfers.length === 0) {
    currentPage().transfers = {
      items: [],
      isContinued: false,
      isEmptyPlaceholder: true,
    };
    currentUsed += sectionGap + transfersCardHeight(0);
  } else {
    let tCursor = 0;
    while (tCursor < transfers.length) {
      const avail = MAX_LOGICAL_H - currentUsed - sectionGap - 74 - 16;
      const maxRows = Math.floor(avail / 68);
      if (maxRows < 1) {
        openNextPage();
        continue;
      }
      const take = Math.min(maxRows, transfers.length - tCursor);
      currentPage().transfers = {
        items: transfers.slice(tCursor, tCursor + take),
        isContinued: tCursor > 0,
      };
      currentUsed += sectionGap + transfersCardHeight(take);
      tCursor += take;
      if (tCursor < transfers.length) {
        openNextPage();
      }
    }
  }

  // 2. Place member balances across pages (2 per row)
  if (balances.length > 0) {
    let bCursor = 0;
    while (bCursor < balances.length) {
      const avail = MAX_LOGICAL_H - currentUsed - sectionGap - 68 - 16;
      const maxGridRows = Math.floor(avail / 66);
      if (maxGridRows < 1) {
        openNextPage();
        continue;
      }
      const take = Math.min(maxGridRows * 2, balances.length - bCursor);
      currentPage().balances = {
        items: balances.slice(bCursor, bCursor + take),
        isContinued: bCursor > 0,
      };
      currentUsed += sectionGap + balancesCardHeight(take);
      bCursor += take;
      if (bCursor < balances.length) {
        openNextPage();
      }
    }
  }

  const pal = dark
    ? {
        bgStops: ['#0b1026', '#17153b', '#0f172a'] as const,
        orbs: ['#6366f1', '#ec4899', '#38bdf8'] as const,
        orbAlpha: [0.42, 0.36, 0.24] as const,
        glass: 'rgba(255,255,255,0.10)',
        glassInner: 'rgba(255,255,255,0.08)',
        border: 'rgba(255,255,255,0.20)',
        ink: '#ffffff',
        muted: 'rgba(255,255,255,0.72)',
        accent: '#a5b4fc',
        watermark: 'rgba(255,255,255,0.22)',
        pos: '#6ee7b7',
        posSoft: 'rgba(16,185,129,0.22)',
        warn: '#fcd34d',
        warnSoft: 'rgba(251,191,36,0.20)',
        danger: '#fda4af',
      }
    : {
        bgStops: ['#eef2ff', '#e0e7ff', '#f0f9ff'] as const,
        orbs: ['#818cf8', '#f472b6', '#38bdf8'] as const,
        orbAlpha: [0.28, 0.22, 0.18] as const,
        glass: 'rgba(255,255,255,0.72)',
        glassInner: 'rgba(255,255,255,0.62)',
        border: 'rgba(15,23,42,0.08)',
        ink: '#0f172a',
        muted: 'rgba(15,23,42,0.62)',
        accent: '#4338ca',
        watermark: 'rgba(15,23,42,0.06)',
        pos: '#047857',
        posSoft: 'rgba(4,120,87,0.12)',
        warn: '#b45309',
        warnSoft: 'rgba(180,83,9,0.12)',
        danger: '#be123c',
      };

  const fontStack =
    '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang TC", "Noto Sans TC", sans-serif';

  const totalPages = pagePlans.length;
  const outputPages: ShareImagePage[] = [];

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const plan = pagePlans[pageIdx]!;
    const activeHeaderH = plan.isFirstPage ? headerH : contHeaderH;
    const tH = plan.transfers
      ? transfersCardHeight(plan.transfers.items.length)
      : 0;
    const bH = plan.balances
      ? balancesCardHeight(plan.balances.items.length)
      : 0;
    const height = PAGE_H;

    const canvas = document.createElement('canvas');
    canvas.width = UNIFIED_SHARE_WIDTH;
    canvas.height = UNIFIED_SHARE_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('無法建立圖片畫布');
    ctx.scale(scale, scale);

    // 1. Replay-style full-canvas aurora gradient
    const bgGrad = ctx.createLinearGradient(0, 0, width * 0.85, height);
    bgGrad.addColorStop(0, pal.bgStops[0]);
    bgGrad.addColorStop(0.5, pal.bgStops[1]);
    bgGrad.addColorStop(1, pal.bgStops[2]);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height + 2);

    // 2. Ambient aurora orbs
    const orbConfigs = [
      { x: width * 0.16, y: 120, r: 340, color: pal.orbs[0], alpha: pal.orbAlpha[0] },
      { x: width * 0.88, y: height * 0.78, r: 380, color: pal.orbs[1], alpha: pal.orbAlpha[1] },
      { x: width * 0.55, y: height * 0.42, r: 300, color: pal.orbs[2], alpha: pal.orbAlpha[2] },
    ];
    for (const orb of orbConfigs) {
      ctx.save();
      ctx.globalAlpha = orb.alpha;
      const rad = ctx.createRadialGradient(orb.x, orb.y, 0, orb.x, orb.y, orb.r);
      rad.addColorStop(0, orb.color);
      rad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    // 3. Subtle Replay-style watermark typography
    ctx.save();
    ctx.globalCompositeOperation = dark ? 'overlay' : 'multiply';
    ctx.fillStyle = pal.watermark;
    ctx.font = `900 120px ${fontStack}`;
    ctx.textBaseline = 'top';
    ctx.fillText('SETTLEMENT', 16, 130);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('BALANCE', width - 16, height - 30);
    ctx.restore();

    let y = pad;

    // 4. Frosted Glass Header Card
    drawRoundedRect(ctx, pad, y, contentW, activeHeaderH, 28);
    ctx.fillStyle = pal.glass;
    ctx.fill();
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (plan.isFirstPage) {
      let pagePillW = 0;
      if (totalPages > 1) {
        const pageBadge = `第 ${pageIdx + 1} / ${totalPages} 頁`;
        ctx.font = `700 14px ${fontStack}`;
        pagePillW = Math.max(92, ctx.measureText(pageBadge).width + 24);
        drawRoundedRect(
          ctx,
          pad + contentW - 28 - pagePillW,
          y + 24,
          pagePillW,
          28,
          14
        );
        ctx.fillStyle = pal.glassInner;
        ctx.fill();
        ctx.fillStyle = pal.accent;
        ctx.textAlign = 'center';
        ctx.fillText(pageBadge, pad + contentW - 28 - pagePillW / 2, y + 43);
        ctx.textAlign = 'left';
      }

      const badgeText = `✦  KAIROS 結算總覽 · ${dateLabel}`;
      ctx.font = `700 14px ${fontStack}`;
      const maxBadgeW = contentW - 64 - (pagePillW > 0 ? pagePillW + 12 : 0);
      const badgeW = Math.min(maxBadgeW, ctx.measureText(badgeText).width + 26);
      drawRoundedRect(ctx, pad + 28, y + 24, badgeW, 28, 14);
      ctx.fillStyle = pal.glassInner;
      ctx.fill();
      ctx.fillStyle = pal.accent;
      ctx.fillText(truncateText(ctx, badgeText, badgeW - 22), pad + 41, y + 43);

      ctx.fillStyle = pal.ink;
      ctx.font = `800 32px ${fontStack}`;
      ctx.fillText(truncateText(ctx, tripName, contentW - 56), pad + 28, y + 96);

      ctx.fillStyle = pal.muted;
      ctx.font = `600 16px ${fontStack}`;
      ctx.fillText('全團團體總花費', pad + 28, y + 154);

      ctx.fillStyle = pal.ink;
      ctx.font = `900 36px ${fontStack}`;
      ctx.textAlign = 'right';
      ctx.fillText(
        formatTwd(settlement.totalGroupSpendBase),
        pad + contentW - 28,
        y + 158
      );
      ctx.textAlign = 'left';
    } else {
      const pageBadge = `第 ${pageIdx + 1} / ${totalPages} 頁`;
      ctx.font = `700 14px ${fontStack}`;
      const pagePillW = Math.max(92, ctx.measureText(pageBadge).width + 24);
      drawRoundedRect(
        ctx,
        pad + contentW - 26 - pagePillW,
        y + 32,
        pagePillW,
        28,
        14
      );
      ctx.fillStyle = pal.glassInner;
      ctx.fill();
      ctx.fillStyle = pal.accent;
      ctx.textAlign = 'center';
      ctx.fillText(pageBadge, pad + contentW - 26 - pagePillW / 2, y + 51);
      ctx.textAlign = 'left';

      ctx.fillStyle = pal.accent;
      ctx.font = `700 13px ${fontStack}`;
      ctx.fillText(`✦  KAIROS 結算總覽 · ${dateLabel}`, pad + 26, y + 34);

      ctx.fillStyle = pal.ink;
      ctx.font = `800 22px ${fontStack}`;
      ctx.fillText(
        truncateText(
          ctx,
          `${tripName} · 團體總花費 ${formatTwd(settlement.totalGroupSpendBase)}`,
          contentW - pagePillW - 70
        ),
        pad + 26,
        y + 68
      );
    }

    y += activeHeaderH;

    // 5. Transfers Frosted Glass Card
    if (plan.transfers) {
      y += sectionGap;
      drawRoundedRect(ctx, pad, y, contentW, tH, 26);
      ctx.fillStyle = pal.glass;
      ctx.fill();
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = pal.accent;
      ctx.font = `700 17px ${fontStack}`;
      ctx.fillText(
        plan.transfers.isContinued
          ? `建議轉帳清單 · 續上頁`
          : `建議轉帳清單 · 共 ${transfers.length} 筆`,
        pad + 26,
        y + 42
      );

      let rowY = y + 66;
      if (plan.transfers.isEmptyPlaceholder || plan.transfers.items.length === 0) {
        ctx.fillStyle = pal.muted;
        ctx.font = `600 19px ${fontStack}`;
        ctx.fillText('全團帳目已平衡，無需轉帳。', pad + 26, rowY + 34);
      } else {
        for (const t of plan.transfers.items) {
          const fromName = memberNameMap.get(t.fromUserId) ?? t.fromUserId;
          const toName = memberNameMap.get(t.toUserId) ?? t.toUserId;
          const matchedMark = settlement.marks.find(
            (m) =>
              m.from_user_id === t.fromUserId &&
              m.to_user_id === t.toUserId &&
              m.amount_base_minor === t.amountBaseMinor
          );
          const isPaid = Boolean(matchedMark && matchedMark.status !== 'owed');
          const isOwed = Boolean(matchedMark && matchedMark.status === 'owed');

          drawRoundedRect(ctx, pad + 20, rowY, contentW - 40, 56, 16);
          ctx.fillStyle = pal.glassInner;
          ctx.fill();

          const statusText = isPaid
            ? '已收款'
            : isOwed
              ? '✕ 已借款'
              : '待轉帳';
          const pillW = isOwed ? 94 : 84;
          const pillX = pad + contentW - 38 - pillW;
          drawRoundedRect(ctx, pillX, rowY + 13, pillW, 30, 15);
          ctx.fillStyle = isPaid
            ? pal.posSoft
            : isOwed
              ? pal.warnSoft
              : pal.glass;
          ctx.fill();
          ctx.fillStyle = isPaid ? pal.pos : isOwed ? pal.warn : pal.muted;
          ctx.font = `700 14px ${fontStack}`;
          ctx.textAlign = 'center';
          ctx.fillText(statusText, pillX + pillW / 2, rowY + 33);

          const amtText = formatTwd(t.amountBaseMinor);
          ctx.font = `800 22px ${fontStack}`;
          const amtW = ctx.measureText(amtText).width;
          ctx.fillStyle = pal.ink;
          ctx.textAlign = 'right';
          ctx.fillText(amtText, pillX - 18, rowY + 36);
          ctx.textAlign = 'left';

          ctx.fillStyle = pal.ink;
          ctx.font = `700 20px ${fontStack}`;
          const nameMaxW = Math.max(120, pillX - 18 - amtW - 18 - (pad + 38));
          ctx.fillText(
            truncateText(ctx, `${fromName}  →  ${toName}`, nameMaxW),
            pad + 38,
            rowY + 35
          );

          rowY += 68;
        }
      }

      y += tH;
    }

    // 6. Member Balances Frosted Glass Card
    if (plan.balances) {
      y += sectionGap;
      drawRoundedRect(ctx, pad, y, contentW, bH, 26);
      ctx.fillStyle = pal.glass;
      ctx.fill();
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = pal.accent;
      ctx.font = `700 17px ${fontStack}`;
      ctx.fillText(
        plan.balances.isContinued ? '各成員收支摘要 · 續上頁' : '各成員收支摘要',
        pad + 26,
        y + 42
      );

      const colGap = 16;
      const colW = (contentW - 40 - colGap) / 2;
      plan.balances.items.forEach((b, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const bx = pad + 20 + col * (colW + colGap);
        const by = y + 62 + row * 66;

        drawRoundedRect(ctx, bx, by, colW, 54, 14);
        ctx.fillStyle = pal.glassInner;
        ctx.fill();

        const netLabel =
          b.netBalanceBase > 0
            ? `應收 ${formatTwd(b.netBalanceBase)}`
            : b.netBalanceBase < 0
              ? `應付 ${formatTwd(Math.abs(b.netBalanceBase))}`
              : '已平衡';
        ctx.font = `800 17px ${fontStack}`;
        const netW = ctx.measureText(netLabel).width;
        ctx.fillStyle =
          b.netBalanceBase > 0
            ? pal.pos
            : b.netBalanceBase < 0
              ? pal.danger
              : pal.muted;
        ctx.textAlign = 'right';
        ctx.fillText(netLabel, bx + colW - 16, by + 33);
        ctx.textAlign = 'left';

        ctx.fillStyle = pal.ink;
        ctx.font = `700 18px ${fontStack}`;
        ctx.fillText(
          truncateText(ctx, b.displayName, Math.max(60, colW - netW - 44)),
          bx + 16,
          by + 33
        );
      });

      y += bH;
    }

    // Footer note
    ctx.fillStyle = pal.muted;
    ctx.font = `500 14px ${fontStack}`;
    ctx.textAlign = 'center';
    const footerLabel =
      totalPages > 1
        ? `本圖卡僅統計團體分帳項目 · 個人私帳已自動排除 · 第 ${pageIdx + 1} / ${totalPages} 頁`
        : '本圖卡僅統計團體分帳項目 · 個人私帳已自動排除';
    ctx.fillText(footerLabel, width / 2, height - 26);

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
 * Compatibility wrapper returning the first crisp rendered settlement page.
 */
export async function generateSettlementCardPng(
  input: SettlementImageInput
): Promise<{ blob: Blob; dataUrl: string }> {
  const pages = await generateSettlementCardImages(input);
  const first = pages[0];
  if (!first) throw new Error('產生結算圖卡失敗');
  return { blob: first.blob, dataUrl: first.dataUrl };
}
