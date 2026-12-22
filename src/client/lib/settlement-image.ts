import { formatTwd, type SettlementResponse } from '../types';

export interface SettlementImageInput {
  tripName: string;
  dateLabel: string;
  settlement: SettlementResponse;
  memberNameMap: Map<string, string>;
  dark?: boolean;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Generates a crisp 2x Retina PNG settlement card ready for sharing to LINE
 * family groups via Web Share API or direct image download.
 * Never includes private personal expenses.
 */
export async function generateSettlementCardPng(
  input: SettlementImageInput
): Promise<{ blob: Blob; dataUrl: string }> {
  const { tripName, dateLabel, settlement, memberNameMap, dark } = input;
  const transfers = settlement.transfers;
  const balances = settlement.balances;

  const width = 760;
  const pad = 44;
  const headerH = 196;
  const transfersH =
    72 + Math.max(1, transfers.length) * 68 + 16;
  const balancesRows = Math.ceil(balances.length / 2);
  const balancesH = 68 + Math.max(1, balancesRows) * 66 + 16;
  const footerH = 64;
  const height = pad + headerH + 24 + transfersH + 24 + balancesH + footerH;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('無法建立圖片畫布');
  ctx.scale(scale, scale);

  const palette = dark
    ? {
        bg: '#0b0f17',
        card: '#141a26',
        subtle: '#1d2637',
        border: 'rgba(255,255,255,0.10)',
        ink: '#f8fafc',
        muted: '#94a3b8',
        heroFrom: '#1e3a8a',
        heroTo: '#2563eb',
        pos: '#34d399',
        posSoft: 'rgba(5,150,105,0.22)',
        warn: '#fbbf24',
        warnSoft: 'rgba(251,191,36,0.18)',
        danger: '#f87171',
      }
    : {
        bg: '#eceef2',
        card: '#f7f8fa',
        subtle: '#e5e9f0',
        border: 'rgba(24,34,53,0.09)',
        ink: '#182235',
        muted: '#5b667a',
        heroFrom: '#2448b0',
        heroTo: '#3366db',
        pos: '#047857',
        posSoft: 'rgba(4,120,87,0.12)',
        warn: '#c86a14',
        warnSoft: 'rgba(200,106,20,0.12)',
        danger: '#c82c3a',
      };

  const fontStack =
    '-apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", sans-serif';

  // Canvas background
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  // Hero card
  let y = pad;
  const contentW = width - pad * 2;
  const grad = ctx.createLinearGradient(pad, y, pad + contentW, y + headerH);
  grad.addColorStop(0, palette.heroFrom);
  grad.addColorStop(1, palette.heroTo);
  drawRoundedRect(ctx, pad, y, contentW, headerH, 28);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.80)';
  ctx.font = `600 18px ${fontStack}`;
  ctx.fillText(`家族旅遊結算總覽 · ${dateLabel}`, pad + 32, y + 46);

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 32px ${fontStack}`;
  ctx.fillText(tripName, pad + 32, y + 94);

  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = `500 18px ${fontStack}`;
  ctx.fillText('全團團體總花費', pad + 32, y + 146);

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 34px ${fontStack}`;
  ctx.textAlign = 'right';
  ctx.fillText(
    formatTwd(settlement.totalGroupSpendBase),
    pad + contentW - 32,
    y + 150
  );
  ctx.textAlign = 'left';

  // Transfers Card
  y += headerH + 24;
  drawRoundedRect(ctx, pad, y, contentW, transfersH, 24);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = palette.muted;
  ctx.font = `600 18px ${fontStack}`;
  ctx.fillText(
    `建議轉帳清單 · 共 ${transfers.length} 筆`,
    pad + 28,
    y + 42
  );

  let rowY = y + 66;
  if (transfers.length === 0) {
    ctx.fillStyle = palette.muted;
    ctx.font = `500 20px ${fontStack}`;
    ctx.fillText('全團帳目已平衡，無需轉帳。', pad + 28, rowY + 34);
  } else {
    for (const t of transfers) {
      const fromName = memberNameMap.get(t.fromUserId) ?? t.fromUserId;
      const toName = memberNameMap.get(t.toUserId) ?? t.toUserId;
      const isPaid = settlement.marks.some(
        (m) =>
          m.from_user_id === t.fromUserId &&
          m.to_user_id === t.toUserId &&
          m.amount_base_minor === t.amountBaseMinor
      );

      drawRoundedRect(ctx, pad + 20, rowY, contentW - 40, 56, 16);
      ctx.fillStyle = palette.subtle;
      ctx.fill();

      ctx.fillStyle = palette.ink;
      ctx.font = `600 22px ${fontStack}`;
      ctx.fillText(`${fromName}  →  ${toName}`, pad + 38, rowY + 36);

      // Status pill
      const statusText = isPaid ? '已收款' : '待轉帳';
      const pillW = 84;
      const pillX = pad + contentW - 38 - pillW;
      drawRoundedRect(ctx, pillX, rowY + 13, pillW, 30, 15);
      ctx.fillStyle = isPaid ? palette.posSoft : palette.warnSoft;
      ctx.fill();
      ctx.fillStyle = isPaid ? palette.pos : palette.warn;
      ctx.font = `600 15px ${fontStack}`;
      ctx.textAlign = 'center';
      ctx.fillText(statusText, pillX + pillW / 2, rowY + 33);

      // Amount
      ctx.fillStyle = palette.ink;
      ctx.font = `700 22px ${fontStack}`;
      ctx.textAlign = 'right';
      ctx.fillText(formatTwd(t.amountBaseMinor), pillX - 18, rowY + 36);
      ctx.textAlign = 'left';

      rowY += 68;
    }
  }

  // Member Balances Card
  y += transfersH + 24;
  drawRoundedRect(ctx, pad, y, contentW, balancesH, 24);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = palette.muted;
  ctx.font = `600 18px ${fontStack}`;
  ctx.fillText('各成員收支摘要', pad + 28, y + 42);

  const colGap = 16;
  const colW = (contentW - 40 - colGap) / 2;
  balances.forEach((b, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const bx = pad + 20 + col * (colW + colGap);
    const by = y + 62 + row * 66;

    drawRoundedRect(ctx, bx, by, colW, 54, 14);
    ctx.fillStyle = palette.subtle;
    ctx.fill();

    ctx.fillStyle = palette.ink;
    ctx.font = `600 19px ${fontStack}`;
    ctx.fillText(b.displayName, bx + 16, by + 33);

    const netLabel =
      b.netBalanceBase > 0
        ? `應收 +${formatTwd(b.netBalanceBase)}`
        : b.netBalanceBase < 0
          ? `應付 ${formatTwd(Math.abs(b.netBalanceBase))}`
          : '已平衡';
    ctx.fillStyle =
      b.netBalanceBase > 0
        ? palette.pos
        : b.netBalanceBase < 0
          ? palette.danger
          : palette.muted;
    ctx.font = `700 17px ${fontStack}`;
    ctx.textAlign = 'right';
    ctx.fillText(netLabel, bx + colW - 16, by + 33);
    ctx.textAlign = 'left';
  });

  // Footer note
  ctx.fillStyle = palette.muted;
  ctx.font = `500 14px ${fontStack}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    '本圖卡僅統計團體分帳項目 · 個人私帳已自動排除',
    width / 2,
    height - 24
  );

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('圖片輸出失敗'))),
      'image/png'
    );
  });
  const dataUrl = canvas.toDataURL('image/png');
  return { blob, dataUrl };
}
