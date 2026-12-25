import { describe, expect, it } from 'vitest';
import {
  findPageIndexForItem,
  getPackedPagesSignature,
  packBoundedPagesByHeight,
} from './bounded-page-pack';

describe('packBoundedPagesByHeight', () => {
  it('returns empty result when itemHeights is empty', () => {
    const res = packBoundedPagesByHeight({
      itemHeights: [],
      gapPx: 6,
      availableHeight: 400,
      pagerReservePx: 46,
      maxItemsPerPage: 12,
    });
    expect(res.pages).toEqual([]);
    expect(res.maxPageContentHeight).toBe(0);
    expect(res.idealDeckHeight).toBe(0);
    expect(res.singleItemOverflow).toBe(false);
  });

  it('packs all items onto 1 page without pager reserve when they fit inside availableHeight', () => {
    // 5 items * 66px + 4 * 6px = 354px <= 380px
    const res = packBoundedPagesByHeight({
      itemHeights: [66, 66, 66, 66, 66],
      gapPx: 6,
      availableHeight: 380,
      pagerReservePx: 46,
      maxItemsPerPage: 20,
    });
    expect(res.pages).toHaveLength(1);
    expect(res.pages[0]).toEqual({ start: 0, end: 5, contentHeight: 354 });
    expect(res.idealDeckHeight).toBe(358);
    expect(res.singleItemOverflow).toBe(false);
  });

  it('eliminates worst-page penalty for mixed-height itemized rows (short 1-member vs tall 6-member rows)', () => {
    // 4 short items (60px) on Page 1 fit 5 items (324px <= 360px), while Page 2 has 3 tall multi-member rows (110px -> 342px <= 360px).
    // Uniform global slicing would have forced Page 1 down to 3 items (192px -> 168px dead void)!
    const heights = [60, 60, 60, 60, 60, 110, 110, 110, 60, 60, 60, 44];
    const res = packBoundedPagesByHeight({
      itemHeights: heights,
      gapPx: 6,
      availableHeight: 406, // pageBudget = 360
      pagerReservePx: 46,
      maxItemsPerPage: 20,
    });

    expect(res.pages).toHaveLength(3);
    expect(res.pages[0]).toEqual({ start: 0, end: 5, contentHeight: 324 });
    expect(res.pages[1]).toEqual({ start: 5, end: 8, contentHeight: 342 });
    expect(res.pages[2]).toEqual({ start: 8, end: 12, contentHeight: 242 });
    expect(res.maxPageContentHeight).toBe(342);
    expect(res.idealDeckHeight).toBe(342 + 46 + 4);
    expect(res.singleItemOverflow).toBe(false);
  });

  it('balances 2-page sparse orphan splits to eliminate dead void and tighten sheet height', () => {
    // 4 tall itemized rows (104px each) with pageBudget = 360:
    // Greedy would pack [3, 1] (324px vs 104px -> 220px void on Page 2).
    // Balanced 2-page split produces [2, 2] (214px vs 214px -> 0px void on BOTH pages, saving 110px of sheet height!).
    const res = packBoundedPagesByHeight({
      itemHeights: [104, 104, 104, 104],
      gapPx: 6,
      availableHeight: 406,
      pagerReservePx: 46,
      maxItemsPerPage: 20,
    });
    expect(res.pages).toHaveLength(2);
    expect(res.pages[0]).toEqual({ start: 0, end: 2, contentHeight: 214 });
    expect(res.pages[1]).toEqual({ start: 2, end: 4, contentHeight: 214 });
    expect(res.maxPageContentHeight).toBe(214);
    expect(res.idealDeckHeight).toBe(214 + 46 + 4);
  });

  it('balances asymmetric 2-page heights (short-then-tall) cleanly', () => {
    // [92, 92, 132, 132] with pageBudget = 360:
    // Greedy would pack [3, 1] (328px, 132px). Balanced picks [2, 2] (190px, 270px -> saves 58px max height).
    const res = packBoundedPagesByHeight({
      itemHeights: [92, 92, 132, 132],
      gapPx: 6,
      availableHeight: 406,
      pagerReservePx: 46,
      maxItemsPerPage: 20,
    });
    expect(res.pages).toHaveLength(2);
    expect(res.pages[0]).toEqual({ start: 0, end: 2, contentHeight: 190 });
    expect(res.pages[1]).toEqual({ start: 2, end: 4, contentHeight: 270 });
    expect(res.maxPageContentHeight).toBe(270);
  });

  it('packs 32 itemized receipt rows tightly with zero clipping and computes tight idealDeckHeight', () => {
    // Simulates real 32-item Muji receipt with mixed Japanese subtitles (60px / 74px)
    const heights = Array.from({ length: 32 }, (_, idx) =>
      idx % 3 === 0 ? 60 : 74
    );
    const availableHeight = 428;
    const pagerReservePx = 46;
    const pageBudget = availableHeight - pagerReservePx; // 382

    const res = packBoundedPagesByHeight({
      itemHeights: heights,
      gapPx: 6,
      availableHeight,
      pagerReservePx,
      maxItemsPerPage: 20,
    });

    // Every page must stay strictly <= pageBudget
    for (const p of res.pages) {
      expect(p.contentHeight).toBeLessThanOrEqual(pageBudget);
    }
    // Total covered items === 32, contiguous
    expect(res.pages[0]!.start).toBe(0);
    expect(res.pages[res.pages.length - 1]!.end).toBe(32);
    for (let i = 1; i < res.pages.length; i += 1) {
      expect(res.pages[i]!.start).toBe(res.pages[i - 1]!.end);
    }
    // Every full non-last page leaves strictly less than 1 row of slack
    for (let i = 0; i < res.pages.length - 1; i += 1) {
      const nextItemH = heights[res.pages[i]!.end]!;
      expect(pageBudget - res.pages[i]!.contentHeight).toBeLessThan(
        nextItemH + 6
      );
    }
    expect(res.idealDeckHeight).toBeLessThanOrEqual(availableHeight + 4);
    expect(res.singleItemOverflow).toBe(false);
  });

  it('flags singleItemOverflow safely on tiny viewports / Elder Font Mode instead of looping', () => {
    const res = packBoundedPagesByHeight({
      itemHeights: [220, 180],
      gapPx: 6,
      availableHeight: 240, // pageBudget = 184 < 220
      pagerReservePx: 56,
      maxItemsPerPage: 10,
    });
    expect(res.pages).toHaveLength(2);
    expect(res.pages[0]).toEqual({ start: 0, end: 1, contentHeight: 220 });
    expect(res.pages[1]).toEqual({ start: 1, end: 2, contentHeight: 180 });
    expect(res.singleItemOverflow).toBe(true);
  });

  it('respects maxItemsPerPage ceiling on desktop even when more rows would fit vertically', () => {
    const res = packBoundedPagesByHeight({
      itemHeights: [50, 50, 50, 50, 50, 50],
      gapPx: 6,
      availableHeight: 600,
      pagerReservePx: 46,
      maxItemsPerPage: 4,
    });
    expect(res.pages).toHaveLength(2);
    // 2-page balancer splits 6 items evenly into [3, 3]
    expect(res.pages[0]).toEqual({ start: 0, end: 3, contentHeight: 162 });
    expect(res.pages[1]).toEqual({ start: 3, end: 6, contentHeight: 162 });
  });

  it('maps item indices back to packed pages accurately via findPageIndexForItem', () => {
    const res = packBoundedPagesByHeight({
      itemHeights: [60, 60, 60, 60, 60, 110, 110, 110, 60],
      gapPx: 6,
      availableHeight: 406,
      pagerReservePx: 46,
      maxItemsPerPage: 20,
    });
    expect(getPackedPagesSignature(res.pages)).toBe('0:5,5:8,8:9');
    expect(findPageIndexForItem(res.pages, 0)).toBe(0);
    expect(findPageIndexForItem(res.pages, 4)).toBe(0);
    expect(findPageIndexForItem(res.pages, 5)).toBe(1);
    expect(findPageIndexForItem(res.pages, 7)).toBe(1);
    expect(findPageIndexForItem(res.pages, 8)).toBe(2);
    expect(findPageIndexForItem(res.pages, 99)).toBe(2);
  });
});
