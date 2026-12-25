export interface PackedPageSlice {
  start: number;
  end: number; // exclusive
  contentHeight: number;
}

export interface PackBoundedPagesOptions {
  /** Measured (or estimated) height in px for each item in order. */
  itemHeights: number[];
  /** Vertical gap in px between consecutive rows on the same page. */
  gapPx: number;
  /** Maximum deck height in px available when everything fits on 1 page (no pager). */
  availableHeight: number;
  /** Reserved height in px for the stacked UIPageControl pager when totalPages > 1. */
  pagerReservePx: number;
  /** Maximum items permitted on any single page. */
  maxItemsPerPage: number;
  /**
   * When true (default) and pagination lands on exactly 2 pages, balance the split point
   * across the 2 pages (without adding a 3rd page) to minimize max page height and eliminate
   * sparse 1-item tail voids.
   */
  balanceTwoPageOrphan?: boolean;
}

export interface PackBoundedPagesResult {
  pages: PackedPageSlice[];
  maxPageContentHeight: number;
  idealDeckHeight: number;
  singleItemOverflow: boolean;
}

function normalizeHeight(h: number): number {
  if (!Number.isFinite(h) || h <= 0) return 68;
  return Math.max(24, Math.ceil(h));
}

function rangeHeight(
  prefix: number[],
  start: number,
  end: number,
  gapPx: number
): number {
  const count = end - start;
  if (count <= 0) return 0;
  return prefix[end]! - prefix[start]! + Math.max(0, count - 1) * gapPx;
}

/**
 * Packs variable-height items sequentially into zero-vertical-scroll pages so every page
 * holds the maximum items that genuinely fit inside `availableHeight`, eliminating both
 * bottom clipping and global worst-page dead voids.
 */
export function packBoundedPagesByHeight({
  itemHeights,
  gapPx,
  availableHeight,
  pagerReservePx,
  maxItemsPerPage,
  balanceTwoPageOrphan = true,
}: PackBoundedPagesOptions): PackBoundedPagesResult {
  const n = itemHeights.length;
  if (n === 0) {
    return {
      pages: [],
      maxPageContentHeight: 0,
      idealDeckHeight: 0,
      singleItemOverflow: false,
    };
  }

  const safeGap = Math.max(0, Math.round(gapPx));
  const safeAvail = Math.max(40, Math.floor(availableHeight));
  const safePager = Math.max(0, Math.ceil(pagerReservePx));
  const safeMax = Math.max(1, Math.floor(maxItemsPerPage));

  const prefix: number[] = new Array(n + 1);
  prefix[0] = 0;
  for (let i = 0; i < n; i += 1) {
    prefix[i + 1] = prefix[i]! + normalizeHeight(itemHeights[i]!);
  }

  const totalSinglePageH = rangeHeight(prefix, 0, n, safeGap);
  if (n <= safeMax && totalSinglePageH <= safeAvail) {
    return {
      pages: [{ start: 0, end: n, contentHeight: totalSinglePageH }],
      maxPageContentHeight: totalSinglePageH,
      idealDeckHeight: totalSinglePageH + 4,
      singleItemOverflow: false,
    };
  }

  const pageBudget = Math.max(40, safeAvail - safePager);
  const pages: PackedPageSlice[] = [];
  let singleItemOverflow = false;
  let i = 0;

  while (i < n) {
    const start = i;
    let pageH = 0;
    let count = 0;
    while (i < n && count < safeMax) {
      const h = prefix[i + 1]! - prefix[i]!;
      const nextH = count === 0 ? h : pageH + safeGap + h;
      if (count > 0 && nextH > pageBudget) break;
      pageH = nextH;
      count += 1;
      i += 1;
    }
    if (count === 1 && pageH > pageBudget) {
      singleItemOverflow = true;
    }
    pages.push({ start, end: i, contentHeight: pageH });
  }

  // If the entire deck is exactly 2 pages, choose the split point that minimizes
  // the taller page's height (and removes lonely 1-item tail voids).
  if (balanceTwoPageOrphan && pages.length === 2 && !singleItemOverflow) {
    let bestSplit = pages[0]!.end;
    let bestMaxH = Math.max(pages[0]!.contentHeight, pages[1]!.contentHeight);
    let bestDiff = Math.abs(pages[0]!.contentHeight - pages[1]!.contentHeight);
    let bestLeftHeavier = pages[0]!.contentHeight >= pages[1]!.contentHeight;

    for (let split = 1; split < n; split += 1) {
      const leftCount = split;
      const rightCount = n - split;
      if (leftCount > safeMax || rightCount > safeMax) continue;
      const hL = rangeHeight(prefix, 0, split, safeGap);
      const hR = rangeHeight(prefix, split, n, safeGap);
      if (hL > pageBudget || hR > pageBudget) continue;

      const candMax = Math.max(hL, hR);
      const candDiff = Math.abs(hL - hR);
      const candLeftHeavier = hL >= hR;

      const isBetter =
        candMax < bestMaxH ||
        (candMax === bestMaxH &&
          (candDiff < bestDiff ||
            (candDiff === bestDiff && candLeftHeavier && !bestLeftHeavier)));

      if (isBetter) {
        bestSplit = split;
        bestMaxH = candMax;
        bestDiff = candDiff;
        bestLeftHeavier = candLeftHeavier;
      }
    }

    pages[0] = {
      start: 0,
      end: bestSplit,
      contentHeight: rangeHeight(prefix, 0, bestSplit, safeGap),
    };
    pages[1] = {
      start: bestSplit,
      end: n,
      contentHeight: rangeHeight(prefix, bestSplit, n, safeGap),
    };
  }

  let maxPageContentHeight = 0;
  for (let p = 0; p < pages.length; p += 1) {
    if (pages[p]!.contentHeight > maxPageContentHeight) {
      maxPageContentHeight = pages[p]!.contentHeight;
    }
  }

  const idealDeckHeight =
    pages.length > 1
      ? maxPageContentHeight + safePager + 4
      : maxPageContentHeight + 4;

  return {
    pages,
    maxPageContentHeight,
    idealDeckHeight,
    singleItemOverflow,
  };
}

export function getPackedPagesSignature(pages: PackedPageSlice[]): string {
  return pages.map((p) => `${p.start}:${p.end}`).join(',');
}

export function findPageIndexForItem(
  pages: PackedPageSlice[],
  itemIndex: number
): number {
  if (pages.length === 0) return 0;
  if (itemIndex <= 0) return 0;
  for (let p = 0; p < pages.length; p += 1) {
    const slice = pages[p]!;
    if (itemIndex >= slice.start && itemIndex < slice.end) {
      return p;
    }
  }
  return pages.length - 1;
}
