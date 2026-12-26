import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeftRight,
  ArrowRight,
  Bell,
  BookOpen,
  Calculator,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Languages,
  Layers,
  PenLine,
  Pin,
  Receipt,
  Scale,
  Search,
  Settings,
  Share,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ACCENT_THEMES } from '../lib/accent-theme';
import {
  APPLE_EASE,
  APPLE_SPRING,
  TAP_SPRING,
} from '../lib/motion';
import { useDesktopLayout } from '../lib/useDesktopLayout';

export interface TourStep {
  id: string;
  target: string;
  title: string;
  description: string;
  tips: string[];
  demo?: ReactNode;
}

function DemoFrame({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      className="rounded-2xl p-3 space-y-2"
      style={{
        background: 'var(--subtle)',
        border: '1px solid var(--border)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className="text-[11px] font-bold tracking-wide"
          style={{ color: 'var(--muted)' }}
        >
          {label}
        </span>
        <span
          className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
          style={{
            background: 'var(--brand-soft)',
            color: 'var(--brand-text)',
          }}
        >
          範例
        </span>
      </div>
      {children}
    </div>
  );
}

export const DEFAULT_TOUR_STEPS: TourStep[] = [
  {
    id: 'capture',
    target: '[data-tour="quick-actions"]',
    title: '記帳、快拍與自動拆品項',
    description:
      '拍收據或語音快記會自動翻譯並把 2～6 件商品拆成獨立單件方便分帳，再搭配即時計算機試算匯率與退稅。',
    tips: [
      '拍收據支援最多 4 張連拍背景辨識，並自動驗算金額平帳',
      '語音或打字一句話即可拆出多項品名、指定分攤人或多筆草稿',
    ],
    demo: (
      <DemoFrame label="快速工具列">
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-2 text-xs font-semibold">
            <div
              className="flex flex-col items-center gap-1 rounded-xl py-2"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <Camera
                className="h-4 w-4"
                style={{ color: 'var(--brand-text)' }}
              />
              <span>拍收據</span>
            </div>
            <div
              className="flex flex-col items-center gap-1 rounded-xl py-2"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <PenLine
                className="h-4 w-4"
                style={{ color: 'var(--brand-text)' }}
              />
              <span>快記</span>
            </div>
            <div
              className="flex flex-col items-center gap-1 rounded-xl py-2"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <Calculator
                className="h-4 w-4"
                style={{ color: 'var(--brand-text)' }}
              />
              <span>計算機</span>
            </div>
          </div>
          <div
            className="flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs tabular-nums"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <span className="font-semibold" style={{ color: 'var(--muted)' }}>
              ¥2,400 × 3 ÷ 2
            </span>
            <span
              className="font-bold"
              style={{ color: 'var(--brand-text)' }}
            >
              = NT$774
            </span>
          </div>
        </div>
      </DemoFrame>
    ),
  },
  {
    id: 'expenses-search',
    target: '[data-tour="expense-list"]',
    title: '三視角明細、品項解說與搜尋',
    description:
      '一鍵切換「全部明細・我的消費・我的墊付」；點進明細再點任一品項，即可看 AI 外觀用途解說與 Google 商品實圖。',
    tips: [
      '消費列右滑釘選、左滑編輯或刪除；我的消費可一鍵匯出圖卡',
      '搜尋支援多標籤疊加，搜不到字面關鍵字時還能一鍵請 AI 查帳',
    ],
    demo: (
      <DemoFrame label="三視角切換與單品解說">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-1.5">
            <div
              className="inline-flex items-center gap-0.5 rounded-xl p-0.5 text-[11px] font-semibold"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <span
                className="rounded-lg px-2 py-1"
                style={{ color: 'var(--muted)' }}
              >
                全部明細
              </span>
              <span
                className="rounded-lg px-2 py-1 shadow-2xs"
                style={{
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text)',
                }}
              >
                我的消費
              </span>
              <span
                className="rounded-lg px-2 py-1"
                style={{ color: 'var(--muted)' }}
              >
                我的墊付
              </span>
            </div>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold"
              style={{
                background: 'var(--brand-soft)',
                color: 'var(--brand-text)',
              }}
            >
              <Sparkles className="h-3 w-3" />
              點品項看解說
            </span>
          </div>
          <div
            className="flex flex-wrap items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <Search
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--muted)' }}
            />
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5"
              style={{
                background: 'var(--brand-soft)',
                color: 'var(--brand-text)',
              }}
            >
              代購 · 阿姨 ×
            </span>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5"
              style={{
                background: 'var(--brand-soft)',
                color: 'var(--brand-text)',
              }}
            >
              唐吉訶德 ×
            </span>
          </div>
        </div>
      </DemoFrame>
    ),
  },
  {
    id: 'liquid-nav',
    target: '[data-tour="nav-expenses"]',
    title: '液態玻璃導覽列',
    description:
      '下方懸浮液態玻璃導覽列支援點選平滑橫移，也能直接按住橢圓透鏡左右自由滑動切換分頁。',
    tips: [
      '長按或橫向拖曳橢圓透鏡，即可流暢橫移切換四大分頁',
      '重複點按目前所在分頁圖示，可一鍵平滑回到頁面最頂端',
    ],
    demo: (
      <DemoFrame label="點選或左右拖曳透鏡">
        <div
          className="rounded-full p-1.5 space-y-1.5"
          style={{
            background: 'var(--card)',
            border: '1px solid var(--border)',
          }}
        >
          <div className="grid grid-cols-4 items-center gap-1 text-[11px] font-semibold">
            <div
              className="flex flex-col items-center justify-center gap-0.5 rounded-full py-1.5 shadow-xs"
              style={{
                background: 'var(--brand-soft)',
                color: 'var(--brand-text)',
                border: '1px solid var(--glass-border)',
              }}
            >
              <Receipt className="h-3.5 w-3.5" />
              <span>帳目</span>
            </div>
            <div
              className="flex flex-col items-center justify-center gap-0.5 py-1.5"
              style={{ color: 'var(--muted)' }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>助手</span>
            </div>
            <div
              className="flex flex-col items-center justify-center gap-0.5 py-1.5"
              style={{ color: 'var(--muted)' }}
            >
              <Scale className="h-3.5 w-3.5" />
              <span>結算</span>
            </div>
            <div
              className="flex flex-col items-center justify-center gap-0.5 py-1.5"
              style={{ color: 'var(--muted)' }}
            >
              <Settings className="h-3.5 w-3.5" />
              <span>設定</span>
            </div>
          </div>
        </div>
        <div
          className="flex items-center justify-center gap-1.5 text-[11px] font-medium"
          style={{ color: 'var(--brand-text)' }}
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
          <span>按住橢圓透鏡左右滑動即可流暢切換</span>
        </div>
      </DemoFrame>
    ),
  },
  {
    id: 'ai-assistant',
    target: '[data-tour="nav-ai"]',
    title: 'AI 查帳、改帳預覽與翻譯',
    description:
      '「助手」除了拍菜單翻譯與雙向語音字卡外，還能用白話查帳或修改消費，並顯示修改前後（Before / After）差異供你確認。',
    tips: [
      '白話查帳或改帳皆不偷改資料庫，核對修改前後預覽按確認才生效',
      '雙向口譯與禮貌字卡支援語音輸入、發音朗讀與全螢幕出示',
    ],
    demo: (
      <DemoFrame label="智慧查帳與雙向字卡">
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5 text-[11px] font-semibold">
            <div
              className="flex items-center gap-1.5 rounded-xl px-2.5 py-2"
              style={{
                background: 'var(--brand-soft)',
                color: 'var(--brand-text)',
                border: '1px solid var(--border)',
              }}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">買過哪些藥妝品項？</span>
            </div>
            <div
              className="flex items-center gap-1.5 rounded-xl px-2.5 py-2"
              style={{
                background: 'var(--card)',
                color: 'var(--ink)',
                border: '1px solid var(--border)',
              }}
            >
              <Camera
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: 'var(--brand-text)' }}
              />
              <span className="truncate">拍菜單整份翻譯</span>
            </div>
          </div>
          <div
            className="rounded-xl p-2.5 space-y-1"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="flex items-center gap-1.5 text-[11px] font-semibold"
              style={{ color: 'var(--brand-text)' }}
            >
              <Languages className="h-3.5 w-3.5" />
              <span>中文 → 日文 · 全螢幕出示</span>
            </div>
            <p className="text-xs font-bold">請問這個可以免稅嗎？</p>
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              すみません、こちらは免税できますか？
            </p>
          </div>
        </div>
      </DemoFrame>
    ),
  },
  {
    id: 'settle-share',
    target: '[data-tour="nav-settle"]',
    title: '預付公費、結算與 Replay 回顧',
    description:
      '「結算」支援先登記預付公費自動折抵，再算出最少轉帳路徑；「花費回顧」則濃縮旅程 Replay 故事卡與整趟總覽圖表。',
    tips: [
      '收款本人左滑或點按即可標記「✓ 已收款」或「✕ 已借款」',
      '結算明細、代購請款單與 Replay 皆可匯出高畫質分享圖卡',
    ],
    demo: (
      <DemoFrame label="結算與多頁高畫質分享">
        <div className="space-y-2">
          <div
            className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <span>小明</span>
              <ArrowRight
                className="h-3.5 w-3.5"
                style={{ color: 'var(--muted)' }}
              />
              <span>我</span>
              <span className="ml-1 font-extrabold tabular-nums">NT$1,280</span>
            </div>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
              style={{ background: 'var(--pos-fill)' }}
            >
              <Check className="h-3 w-3" />
              已收款
            </span>
          </div>
          <div
            className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px] font-semibold"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              <Layers
                className="h-3.5 w-3.5"
                style={{ color: 'var(--brand-text)' }}
              />
              <span>長明細自動分頁 · 第 1 / 3 張</span>
            </span>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5"
              style={{
                background: 'var(--brand-soft)',
                color: 'var(--brand-text)',
              }}
            >
              <Share className="h-3 w-3" />
              分享全部
            </span>
          </div>
        </div>
      </DemoFrame>
    ),
  },
  {
    id: 'settings-theme',
    target: '[data-tour="nav-family"]',
    title: '帳本管理、AI 金鑰與個人設定',
    description: `「設定」可產生一次性 QR 邀請（新成員加入即刻推播通知）；個人設定提供 ${ACCENT_THEMES.length} 種主題色、個人 AI 金鑰租借與 Passkey 管理。`,
    tips: [
      '支援綁定個人 AI 金鑰或向同行親友申請限時額度借用',
      '隨時可由右上角頭像選單調整外觀或再次打開快速導覽',
    ],
    demo: (
      <DemoFrame label="個人化主題色與安全設定">
        <div className="space-y-2">
          <div
            className="rounded-xl px-3 py-2 space-y-1.5"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>{ACCENT_THEMES.length} 種非紅個人化主題色</span>
              <span
                className="text-[11px]"
                style={{ color: 'var(--brand-text)' }}
              >
                即時切換
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {ACCENT_THEMES.map((theme) => (
                <span
                  key={theme.id}
                  className="h-4 w-4 rounded-full"
                  style={{ background: theme.swatch }}
                  aria-hidden="true"
                />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px] font-semibold">
            <div
              className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <Bell
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: 'var(--brand-text)' }}
              />
              <span className="truncate">裝置推播通知</span>
            </div>
            <div
              className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <KeyRound
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: 'var(--brand-text)' }}
              />
              <span className="truncate">Passkey 管理</span>
            </div>
          </div>
        </div>
      </DemoFrame>
    ),
  },
];

interface Props {
  open?: boolean;
  steps?: TourStep[];
  onClose: () => void;
  onOpenFeatureGuide?: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function findVisibleTarget(selector: string): HTMLElement | null {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
  for (const el of nodes) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const style = window.getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') continue;
    if (parseFloat(style.opacity || '1') <= 0.05) continue;
    return el;
  }
  return null;
}

function findScrollableAncestor(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      node.scrollHeight > node.clientHeight + 2
    ) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function isInsideFixedOrSticky(el: HTMLElement): boolean {
  let node: HTMLElement | null = el;
  while (node && node !== document.body) {
    if (node.dataset.appShell === 'true') return false;
    const style = window.getComputedStyle(node);
    const pos = style.position;
    if (pos === 'fixed' || pos === 'sticky') return true;
    const overflowY = style.overflowY;
    if (
      node !== el &&
      (overflowY === 'auto' || overflowY === 'scroll') &&
      node.scrollHeight > node.clientHeight + 2
    ) {
      return false;
    }
    node = node.parentElement;
  }
  return false;
}

const STEP_SLIDE_VARIANTS = {
  enter: (custom: { dir: number; reduced: boolean }) =>
    custom.reduced
      ? { opacity: 0, x: 0 }
      : { opacity: 0, x: custom.dir >= 0 ? 28 : -28 },
  center: { opacity: 1, x: 0 },
  exit: (custom: { dir: number; reduced: boolean }) =>
    custom.reduced
      ? { opacity: 0, x: 0 }
      : { opacity: 0, x: custom.dir >= 0 ? -28 : 28 },
};

export function OnboardingTour({
  open = true,
  steps,
  onClose,
  onOpenFeatureGuide,
}: Props) {
  const reducedMotion = useReducedMotion();
  const isDesktopLayout = useDesktopLayout();
  const resolvedSteps: TourStep[] = steps
    ? steps
    : isDesktopLayout
      ? DEFAULT_TOUR_STEPS.map((s) => {
          if (s.id === 'expenses-search') {
            return {
              ...s,
              title: '三視角明細、品項解說與搜尋',
              description:
                '切換「全部明細・我的消費・我的墊付」，支援觸控板雙指左右滑動消費列；點進明細再點品項即可看 AI 解說與商品實圖。',
              tips: [
                '按 ⌘K／Ctrl+K 立即搜尋，搜不到字面詞可一鍵轉交 AI 查帳',
                '明細多頁細項支援觸控板雙指滑動、滑鼠滾輪或按住拖曳翻頁',
              ],
            };
          }
          if (s.id === 'liquid-nav') {
            return {
              ...s,
              description:
                '上方置中液態玻璃導覽列支援點選平滑橫移，也能直接按住橢圓透鏡左右自由拖曳切換分頁。',
            };
          }
          if (s.id === 'settle-share') {
            return {
              ...s,
              description:
                '「結算」支援預付公費自動折抵與最少轉帳計算，點按轉帳列即可確認收款或借款；「花費回顧」提供旅程 Replay 與總覽圖表。',
              tips: [
                '收款本人點按轉帳列即可標記「✓ 已收款」或「✕ 已借款」',
                '結算明細、代購請款單與 Replay 皆可儲存或分享高畫質圖卡',
              ],
            };
          }
          return s;
        })
      : DEFAULT_TOUR_STEPS;
  const [[stepIdx, direction], setStepState] = useState<[number, number]>([
    0, 1,
  ]);
  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const innerMeasureRef = useRef<HTMLDivElement | null>(null);
  const [measuredCardHeight, setMeasuredCardHeight] = useState(420);

  const currentStep = resolvedSteps[stepIdx];
  const isNavTarget = Boolean(
    currentStep?.target.includes('[data-tour="nav-')
  );

  const goToStep = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(resolvedSteps.length - 1, nextIdx));
      setStepState(([prev]) => [clamped, clamped >= prev ? 1 : -1]);
    },
    [resolvedSteps.length]
  );

  const measure = useCallback(() => {
    if (!currentStep) return;
    const el = findVisibleTarget(currentStep.target);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight;
    if (r.bottom <= 0 || r.top >= vh) {
      setRect(null);
      return;
    }
    const isNav = currentStep.target.includes('[data-tour="nav-');
    const pad = isNav ? 5 : 6;
    const clampedTop = Math.max(4, r.top - pad);
    const maxSpotlightH = isNav
      ? Math.min(vh - 8, r.height + pad * 2)
      : Math.min(Math.round(vh * 0.36), vh - clampedTop - 8, r.height + pad * 2);
    setRect({
      top: clampedTop,
      left: Math.max(4, r.left - pad),
      width: Math.min(window.innerWidth - 8, r.width + pad * 2),
      height: Math.max(36, maxSpotlightH),
    });
  }, [currentStep]);

  useLayoutEffect(() => {
    if (!open) return;
    const inner = innerMeasureRef.current;
    const node = cardRef.current;
    if (!inner && !node) return;
    const updateHeight = () => {
      const unclippedH = inner
        ? Math.ceil(inner.getBoundingClientRect().height)
        : node
          ? Math.max(
              Math.ceil(node.getBoundingClientRect().height),
              Math.ceil(node.scrollHeight)
            )
          : 0;
      if (unclippedH > 0) setMeasuredCardHeight(unclippedH);
    };
    updateHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateHeight);
    if (inner) ro.observe(inner);
    else if (node) ro.observe(node);
    return () => ro.disconnect();
  }, [open, stepIdx]);

  useEffect(() => {
    if (!open) {
      setStepState([0, 1]);
      return;
    }
    if (!currentStep) return;
    const el = findVisibleTarget(currentStep.target);
    let rafId: number | null = null;
    let settleTimerId: number | null = null;
    if (el) {
      const scrollParent = findScrollableAncestor(el);
      if (stepIdx === 0) {
        if (scrollParent && scrollParent.scrollTop > 0) {
          scrollParent.scrollTo({ top: 0, behavior: 'auto' });
        }
        if (window.scrollY > 0) {
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
      } else if (!isInsideFixedOrSticky(el)) {
        const r = el.getBoundingClientRect();
        const topHeaderSafe = 76;
        const bottomBarSafe = 96;
        const inView =
          r.top >= topHeaderSafe && r.bottom <= window.innerHeight - bottomBarSafe;
        if (!inView) {
          if (scrollParent) {
            const nextTop = Math.max(0, scrollParent.scrollTop + r.top - topHeaderSafe - 12);
            scrollParent.scrollTo({ top: nextTop, behavior: 'auto' });
          } else {
            const nextWinY = Math.max(0, window.scrollY + r.top - topHeaderSafe - 12);
            window.scrollTo({ top: nextWinY, behavior: 'auto' });
          }
        }
      }
      measure();
      rafId = window.requestAnimationFrame(measure);
      settleTimerId = window.setTimeout(measure, 240);
    } else {
      setRect(null);
    }
    const vv = window.visualViewport;
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    vv?.addEventListener('resize', measure);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (settleTimerId !== null) window.clearTimeout(settleTimerId);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      vv?.removeEventListener('resize', measure);
    };
  }, [open, currentStep, measure]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
      if (e.key === 'ArrowRight') {
        if (stepIdx < resolvedSteps.length - 1) goToStep(stepIdx + 1);
        else onClose();
      }
      if (e.key === 'ArrowLeft' && stepIdx > 0) {
        goToStep(stepIdx - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, stepIdx, resolvedSteps.length, goToStep, onClose]);

  if (!currentStep) return null;

  const isLast = stepIdx === resolvedSteps.length - 1;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
  const margin = 12;
  const tabBarEl =
    typeof document !== 'undefined'
      ? Array.from(document.querySelectorAll<HTMLElement>('.apple-tabbar')).find(
          (el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.top > vh * 0.5 && r.top < vh;
          }
        ) ?? null
      : null;
  const tabBarRect = tabBarEl?.getBoundingClientRect();
  const hasVisibleMobileTabBar = Boolean(
    tabBarRect &&
      tabBarRect.width > 0 &&
      tabBarRect.height > 0 &&
      tabBarRect.top > vh * 0.5 &&
      tabBarRect.top < vh
  );
  const bottomSafe = hasVisibleMobileTabBar && tabBarRect
    ? Math.max(margin, Math.round(vh - tabBarRect.top + 12))
    : margin;
  const isBottomNavTarget = Boolean(isNavTarget && rect && rect.top > vh * 0.5);
  const gap = isBottomNavTarget ? 18 : 14;
  const topSafe = Math.max(margin, 16);
  const usableH = Math.max(220, vh - topSafe - bottomSafe);
  const cardWidth = Math.min(vw >= 640 ? 420 : 376, vw - margin * 2);
  const clampedCardH = Math.min(measuredCardHeight, usableH);

  // Explicit numeric top/left keeps tooltip positioning steady with zero transform flips
  // and places beside left/right column targets on iPad & Desktop whenever vertical room is tight.
  let cardTop: number;
  let cardLeft: number;
  let cardMaxH: number;
  if (!rect) {
    cardTop = Math.max(topSafe, Math.round((usableH - clampedCardH) / 2) + topSafe);
    cardLeft = Math.max(margin, Math.round((vw - cardWidth) / 2));
    cardMaxH = usableH;
  } else {
    const spaceBelow = vh - (rect.top + rect.height) - bottomSafe - gap;
    const spaceAbove = rect.top - topSafe - gap;
    const spaceRight = vw - (rect.left + rect.width) - margin - gap;
    const spaceLeft = rect.left - margin - gap;
    const desiredCenteredLeft = Math.round(
      Math.max(
        margin,
        Math.min(vw - cardWidth - margin, rect.left + rect.width / 2 - cardWidth / 2)
      )
    );
    const clampVerticalBeside = () => {
      const idealTop = rect.top + rect.height / 2 - clampedCardH / 2;
      const maxTop = Math.max(topSafe, vh - clampedCardH - bottomSafe);
      return Math.round(Math.max(topSafe, Math.min(maxTop, idealTop)));
    };

    if (isBottomNavTarget) {
      const availableAbove = Math.max(220, rect.top - gap - topSafe);
      const effectiveH = Math.min(clampedCardH, availableAbove);
      cardTop = Math.round(Math.max(topSafe, rect.top - gap - effectiveH));
      cardLeft = desiredCenteredLeft;
      cardMaxH = availableAbove >= clampedCardH ? availableAbove : usableH;
    } else if (spaceBelow >= clampedCardH) {
      cardTop = Math.round(Math.max(topSafe, rect.top + rect.height + gap));
      cardLeft = desiredCenteredLeft;
      cardMaxH = Math.max(clampedCardH, vh - cardTop - bottomSafe);
    } else if (spaceRight >= cardWidth) {
      cardLeft = Math.round(
        Math.min(vw - cardWidth - margin, rect.left + rect.width + gap)
      );
      cardTop = clampVerticalBeside();
      cardMaxH = usableH;
    } else if (spaceLeft >= cardWidth) {
      cardLeft = Math.round(Math.max(margin, rect.left - gap - cardWidth));
      cardTop = clampVerticalBeside();
      cardMaxH = usableH;
    } else if (spaceAbove >= clampedCardH) {
      cardTop = Math.round(Math.max(topSafe, rect.top - gap - clampedCardH));
      cardLeft = desiredCenteredLeft;
      cardMaxH = Math.max(clampedCardH, rect.top - gap - cardTop);
    } else {
      // Short full-width viewport fallback: shift card within usable viewport height so it never scrolls internally unless screen itself < card height
      const preferBelow = spaceBelow >= spaceAbove;
      const maxTop = Math.max(topSafe, vh - clampedCardH - bottomSafe);
      cardTop = preferBelow
        ? Math.round(Math.max(topSafe, Math.min(maxTop, rect.top + rect.height + gap)))
        : Math.round(Math.max(topSafe, Math.min(maxTop, rect.top - gap - clampedCardH)));
      cardLeft = desiredCenteredLeft;
      cardMaxH = Math.max(220, vh - cardTop - bottomSafe);
    }
  }

  return (
    <motion.div
      data-no-scroll-lock="true"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reducedMotion ? 0.01 : 0.2, ease: APPLE_EASE }}
      className="fixed inset-0 z-[70] touch-none overscroll-none"
      onWheel={(e) => e.preventDefault()}
      role="dialog"
      aria-modal="true"
      aria-label="新手功能導覽"
    >
      {/* Clickable dim fallback when element is off-screen */}
      {!rect && (
        <div
          className="apple-sheet-scrim fixed inset-0"
          onClick={onClose}
        />
      )}

      {/* Illuminated Spotlight Cutout Ring (Transparent center reveals live menu bar & target) */}
      {rect && (
        <>
          <div className="fixed inset-0" onClick={onClose} />
          <div
            className={`pointer-events-none fixed transition-all duration-250 ease-out motion-reduce:transition-none ${
              isNavTarget ? 'rounded-full' : 'rounded-3xl'
            }`}
            style={{
              top: `${rect.top}px`,
              left: `${rect.left}px`,
              width: `${rect.width}px`,
              height: `${rect.height}px`,
              boxShadow:
                '0 0 0 9999px rgba(8, 12, 22, 0.72), 0 0 0 2px rgba(255, 255, 255, 0.94), 0 0 22px 2px rgba(255, 255, 255, 0.28)',
            }}
          />
        </>
      )}

      {/* Floating Guide Tooltip Card */}
      <motion.div
        ref={cardRef}
        initial={
          reducedMotion
            ? { opacity: 0, top: cardTop, left: cardLeft }
            : { opacity: 0, scale: 0.96, top: cardTop, left: cardLeft }
        }
        animate={
          reducedMotion
            ? { opacity: 1, top: cardTop, left: cardLeft }
            : { opacity: 1, scale: 1, top: cardTop, left: cardLeft }
        }
        exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
        transition={reducedMotion ? { duration: 0.01 } : APPLE_SPRING}
        className="apple-popover fixed z-[75] flex flex-col overflow-hidden rounded-3xl"
        style={{
          width: `${cardWidth}px`,
          maxHeight: `${cardMaxH}px`,
          color: 'var(--ink)',
        }}
        onClick={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div
          ref={innerMeasureRef}
          className="p-4 [@media(max-height:720px)]:p-3.5 space-y-3 [@media(max-height:720px)]:space-y-2"
        >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold tabular-nums"
              style={{
                background: 'var(--brand-soft)',
                color: 'var(--brand-text)',
              }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              快速導覽 · {stepIdx + 1} / {resolvedSteps.length}
            </span>
            {onOpenFeatureGuide && (
              <motion.button
                type="button"
                whileTap={TAP_SPRING}
                onClick={onOpenFeatureGuide}
                className="inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition hover:opacity-85 cursor-pointer"
                style={{
                  background: 'var(--subtle)',
                  color: 'var(--ink)',
                  border: '1px solid var(--border)',
                }}
              >
                <BookOpen className="h-3 w-3 shrink-0" />
                <span>功能一覽</span>
              </motion.button>
            )}
          </div>
          <motion.button
            type="button"
            whileTap={TAP_SPRING}
            onClick={onClose}
            aria-label="略過導覽"
            className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
            style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
          >
            <X className="h-4 w-4" />
          </motion.button>
        </div>

        {/* Strictly Horizontal Step Slide */}
        <div className="overflow-hidden">
          <AnimatePresence
            mode="popLayout"
            initial={false}
            custom={{ dir: direction, reduced: Boolean(reducedMotion) }}
          >
            <motion.div
              key={currentStep.id}
              custom={{ dir: direction, reduced: Boolean(reducedMotion) }}
              variants={STEP_SLIDE_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{
                duration: reducedMotion ? 0.01 : 0.2,
                ease: APPLE_EASE,
              }}
              className="space-y-2.5"
            >
              <div className="space-y-1">
                <h3 className="text-base font-bold leading-snug">
                  {currentStep.title}
                </h3>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--muted)' }}
                >
                  {currentStep.description}
                </p>
              </div>

              {currentStep.demo}

              {currentStep.tips.length > 0 && (
                <ul
                  className="space-y-1 text-xs leading-relaxed"
                  style={{ color: 'var(--ink)' }}
                >
                  {currentStep.tips.map((tip) => (
                    <li key={tip} className="flex items-start gap-2">
                      <span
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ background: 'var(--brand-fill)' }}
                      />
                      <span>{tip}</span>
                    </li>
                  ))}
                </ul>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Interactive Step Dots + Sleek Controls with 44px Hit Targets */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center">
            {resolvedSteps.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                aria-label={`跳至第 ${idx + 1} 步：${s.title}`}
                aria-current={idx === stepIdx ? 'step' : undefined}
                onClick={() => goToStep(idx)}
                className="relative flex h-7 min-w-[20px] items-center justify-center px-1 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-0.5"
              >
                <span
                  className="block h-1.5 rounded-full transition-all duration-200 motion-reduce:transition-none"
                  style={{
                    width: idx === stepIdx ? '18px' : '6px',
                    background:
                      idx === stepIdx ? 'var(--brand-fill)' : 'var(--grabber)',
                  }}
                />
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {stepIdx > 0 ? (
              <motion.button
                type="button"
                whileTap={TAP_SPRING}
                onClick={() => goToStep(stepIdx - 1)}
                className="relative inline-flex h-9 items-center gap-1 rounded-2xl px-3 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <ChevronLeft className="h-4 w-4" />
                上一步
              </motion.button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="relative inline-flex h-9 items-center rounded-2xl px-3 text-xs font-medium cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                style={{ color: 'var(--muted)' }}
              >
                略過
              </button>
            )}
            <motion.button
              type="button"
              whileTap={TAP_SPRING}
              onClick={() => {
                if (isLast) onClose();
                else goToStep(stepIdx + 1);
              }}
              className="btn-soft-brand relative inline-flex h-9 items-center gap-1 rounded-2xl px-3.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
            >
              <span>{isLast ? '開始使用' : '下一步'}</span>
              {!isLast && <ChevronRight className="h-4 w-4" />}
            </motion.button>
          </div>
        </div>
        </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
