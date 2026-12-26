import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Calculator,
  Camera,
  KeyRound,
  Keyboard,
  Languages,
  Layers,
  Lock,
  PenLine,
  QrCode,
  Receipt,
  Scale,
  Search,
  Sparkles,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import { APPLE_EASE, TAP_SPRING } from '../lib/motion';
import { useSheetSwipeDismiss } from '../lib/useSheetSwipeDismiss';

export type FeatureGuideJumpTarget =
  | 'tab:expenses'
  | 'tab:ai'
  | 'tab:settle'
  | 'tab:family'
  | 'modal:receipt'
  | 'modal:quick'
  | 'modal:calc'
  | 'modal:personal_ai'
  | 'tour';

type GuideCategoryId =
  | 'all'
  | 'capture'
  | 'ledger'
  | 'ai'
  | 'settle'
  | 'security'
  | 'gestures';

interface GuideItem {
  id: string;
  category: Exclude<GuideCategoryId, 'all'>;
  icon: LucideIcon;
  title: string;
  where: string;
  description: string;
  keywords: string;
  jumpTarget?: FeatureGuideJumpTarget;
  jumpLabel?: string;
}

const GUIDE_CATEGORIES: ReadonlyArray<{
  id: GuideCategoryId;
  label: string;
}> = [
  { id: 'all', label: '全部' },
  { id: 'capture', label: '記帳與快拍' },
  { id: 'ledger', label: '明細與查帳' },
  { id: 'ai', label: 'AI 助手與翻譯' },
  { id: 'settle', label: '結算與回顧' },
  { id: 'security', label: '帳本與安全' },
  { id: 'gestures', label: '電腦與手勢' },
];

const FEATURE_GUIDE_ITEMS: ReadonlyArray<GuideItem> = [
  {
    id: 'multi-receipt',
    category: 'capture',
    icon: Camera,
    title: '多張收據連拍與自動拆單件',
    where: '帳目 → 拍收據',
    description:
      '最多一次連拍 4 張收據並支援背景辨識，AI 會自動翻譯成自然台灣繁中、驗算稅金折扣平帳，並把 2～6 件商品拆成獨立單件方便逐項分帳。',
    keywords: '拍照 收據 發票 連拍 拆開 多數量 2件 3件 翻譯 平帳 免稅 稅金',
    jumpTarget: 'modal:receipt',
    jumpLabel: '拍收據',
  },
  {
    id: 'quick-voice-text',
    category: 'capture',
    icon: PenLine,
    title: '一句話／語音快記',
    where: '帳目 → 快記',
    description:
      '直接打字或語音說出「一蘭拉麵爸爸刷 9800 日幣，阿嬤沒吃；星巴克 1200 平分」，一次拆出多筆草稿、多項品名與分攤人。',
    keywords: '語音 講話 快記 一句話 多筆 拆品項 口述',
    jumpTarget: 'modal:quick',
    jumpLabel: '開啟快記',
  },
  {
    id: 'price-calc',
    category: 'capture',
    icon: Calculator,
    title: '即時匯率與退稅計算機',
    where: '帳目 → 計算機',
    description:
      '逛街時輸入四則算式即可零延遲換算台幣，並支援一鍵套用折扣、海外刷卡手續費、信用卡回饋與免稅退稅試算。',
    keywords: '計算機 匯率 換算 退稅 折扣 手續費 回饋 比價',
    jumpTarget: 'modal:calc',
    jumpLabel: '開啟計算機',
  },
  {
    id: 'five-splits-fx',
    category: 'capture',
    icon: Receipt,
    title: '五種分帳模式與實刷台幣反推匯率',
    where: '右上角 + 記一筆 ／ 編輯消費',
    description:
      '支援平均分攤、逐項明細、比例份數、指定金額與個人私帳；收到信用卡帳單後填入實刷台幣，系統會自動反推精準匯率重算。',
    keywords: '分帳 平分 逐項 比例 份數 指定金額 私帳 私人 實刷台幣 信用卡 匯率 編輯 AI分攤',
    jumpTarget: 'tab:expenses',
    jumpLabel: '前往帳目',
  },
  {
    id: 'three-views-share',
    category: 'ledger',
    icon: Layers,
    title: '全部明細・我的消費・我的墊付',
    where: '帳目 → 清單上方切換列',
    description:
      '一鍵檢視全團明細、只看自己有份分攤的「我的消費」（可展開細項並匯出高畫質圖卡），或核對自己先刷卡代墊的「我的墊付」。',
    keywords: '全部明細 我的消費 我的墊付 對帳 分享圖卡 匯出圖片',
    jumpTarget: 'tab:expenses',
    jumpLabel: '前往帳目',
  },
  {
    id: 'item-explain-photo',
    category: 'ledger',
    icon: Sparkles,
    title: '點擊單品看 AI 解說與商品實圖',
    where: '消費明細 → 點擊任一品項列',
    description:
      '忘記收據上的藥妝或伴手禮長什麼樣？點進消費明細後直接點該品項，即可看完整未截斷名稱、3 行外觀用途解說，或零 Token 開啟 Google 商品實圖。',
    keywords: '品項 長什麼樣 實圖 圖片 照片 Google 解說 用途 藥妝 忘記買什麼',
    jumpTarget: 'tab:expenses',
    jumpLabel: '前往帳目',
  },
  {
    id: 'multi-tag-ai-search',
    category: 'ledger',
    icon: Search,
    title: '多標籤搜尋與 AI 智慧查帳',
    where: '帳目 → 放大鏡搜尋 ／ 助手',
    description:
      '支援中文、原文、成員與分類多標籤疊加篩選；若字面搜不到（如收據記品牌名但你搜「胃藥」），可一鍵轉交 AI 在帳本裡語意查帳。',
    keywords: '搜尋 查帳 標籤 篩選 關鍵字 找不到 胃藥 買過什麼',
    jumpTarget: 'tab:expenses',
    jumpLabel: '前往搜尋',
  },
  {
    id: 'ai-edit-before-after',
    category: 'ai',
    icon: Sparkles,
    title: 'AI 對話修改消費（Before / After 確認）',
    where: '助手 → 對話',
    description:
      '在助手直接說「把 12/24 無印良品改成媽媽先付」或調整金額與分攤對象，AI 會先產生「修改前 → 修改後」對照預覽與每人分攤差額，按確認才寫入。',
    keywords: 'AI修改 改帳 編輯消費 before after 修改前 修改後 改付款人 助手改帳',
    jumpTarget: 'tab:ai',
    jumpLabel: '前往助手',
  },
  {
    id: 'menu-product-qa',
    category: 'ai',
    icon: Languages,
    title: '菜單拍照翻譯與商品檢疫查詢',
    where: '助手 → 對話',
    description:
      '拍菜單自動逐項翻譯、換算台幣並標註招牌／辣度／含牛／長輩友善；拍商品可查評價優缺點與能否合法帶回台灣及託運規定。',
    keywords: '菜單 點餐 翻譯 海關 檢疫 託運 帶回台灣 評價 附近餐廳 咖啡廳',
    jumpTarget: 'tab:ai',
    jumpLabel: '前往助手',
  },
  {
    id: 'voice-polite-card',
    category: 'ai',
    icon: Languages,
    title: '雙向語音口譯與全螢幕禮貌字卡',
    where: '助手 → 翻譯字卡',
    description:
      '支援中⇄日／韓／英雙向語音與文字翻譯、發音朗讀，並內建餐廳候位人數調整與免稅詢問等全螢幕大字卡，方便直接出示給店員看。',
    keywords: '口譯 雙向翻譯 語音翻譯 禮貌字卡 店員 全螢幕 朗讀 發音 候位',
    jumpTarget: 'tab:ai',
    jumpLabel: '前往助手',
  },
  {
    id: 'prepay-settle',
    category: 'settle',
    icon: Wallet,
    title: '預付／公費折抵與最少轉帳結算',
    where: '結算 → 結算轉帳',
    description:
      '出發前先收的公費或代墊機酒可登記於「預付／公費」自動沖銷，再算出全團最少轉帳路徑；收款本人可標記「✓ 已收款」或「✕ 已借款」。',
    keywords: '預付 公費 結算 轉帳 已收款 已借款 單一收款 代購請款單 CSV 匯出',
    jumpTarget: 'tab:settle',
    jumpLabel: '前往結算',
  },
  {
    id: 'trip-replay',
    category: 'settle',
    icon: Scale,
    title: '旅程 Replay 故事卡與整趟總覽',
    where: '結算 → 花費回顧',
    description:
      '以 Apple Music Replay 風格整理整趟旅程的消費亮點故事卡、類別佔比與每日趨勢，並可匯出多頁高畫質分享圖卡留念。',
    keywords: 'Replay 花費回顧 統計 圖表 故事卡 總覽 分享圖片',
    jumpTarget: 'tab:settle',
    jumpLabel: '前往回顧',
  },
  {
    id: 'qr-invite-proxy',
    category: 'security',
    icon: QrCode,
    title: '一次性 QR 邀請、即時推播與代購對象',
    where: '設定 → 成員與邀請',
    description:
      '產生一次性安全 QR 邀請親友掃碼加入，擁有者手機會即時收到推播通知；也能新增不需拿手機登入的「代購對象」獨立計算代買金額。',
    keywords: 'QR 邀請 加入帳本 推播 通知 成員 核准 代購 親友 換機',
    jumpTarget: 'tab:family',
    jumpLabel: '前往設定',
  },
  {
    id: 'ai-key-grant',
    category: 'security',
    icon: KeyRound,
    title: '個人 AI 金鑰綁定與親友額度借用',
    where: '右上角頭像 → 個人設定 → AI 金鑰',
    description:
      '支援加密綁定個人 Gemini／OpenAI／Anthropic 金鑰，或向同行已綁金鑰的家人一鍵申請限時、限次額度借用。',
    keywords: 'AI金鑰 API key 額度 借用 租借 Gemini OpenAI Claude 模型 用量',
    jumpTarget: 'modal:personal_ai',
    jumpLabel: 'AI 金鑰設定',
  },
  {
    id: 'passkey-e2e-security',
    category: 'security',
    icon: Lock,
    title: 'Passkey 生物辨識、復原碼與欄位加密',
    where: '右上角頭像 → 個人設定',
    description:
      '全程以 Face ID／Touch ID Passkey 無密碼登入，敏感操作具備 Step-Up 二次驗證；雲端資料庫品項、備註與收據照片皆經 AES-256-GCM 加密保護。',
    keywords: 'Passkey 生物辨識 資安 加密 隱私 復原碼 換手機 備份 主題色 文字加大',
    jumpTarget: 'tab:family',
    jumpLabel: '前往設定',
  },
  {
    id: 'desktop-gestures',
    category: 'gestures',
    icon: Keyboard,
    title: '手機滑動手勢與電腦快捷操作',
    where: '全站通用手勢與快捷鍵',
    description:
      '消費列右滑釘選、左滑編輯或刪除；按住導覽列橢圓透鏡可左右滑動切分頁，重複點按目前分頁可回到最頂端。電腦版支援觸控板雙指左右滑動與 ⌘K／Ctrl+K 立即搜尋。',
    keywords: '手勢 左滑 右滑 釘選 刪除 電腦 筆電 觸控板 滑鼠 拖曳 Cmd+K Ctrl+K 快捷鍵 導覽列 回頂端',
    jumpTarget: 'tour',
    jumpLabel: '快速導覽',
  },
];

function normalizeSearchText(raw: string): string {
  return raw
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/薬/g, '藥')
    .replace(/臺/g, '台');
}

interface Props {
  onClose: () => void;
  onDismissStart?: () => void;
  onJump: (target: FeatureGuideJumpTarget) => void;
}

export function FeatureGuideModal({ onClose, onDismissStart, onJump }: Props) {
  const titleId = useId();
  const searchInputId = useId();
  const reducedMotion = Boolean(useReducedMotion());
  const [isDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 640px)').matches;
  });
  const [waapiDismissed, setWaapiDismissed] = useState(false);
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<GuideCategoryId>('all');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pendingJumpRef = useRef<FeatureGuideJumpTarget | null>(null);

  const { sheetRef, backdropRef, dismiss, handleTouchProps } =
    useSheetSwipeDismiss({
      onClose: () => {
        onClose();
        const target = pendingJumpRef.current;
        pendingJumpRef.current = null;
        if (target) {
          onJump(target);
        }
      },
      onDismissStart: () => {
        setWaapiDismissed(true);
        if (!pendingJumpRef.current) {
          onDismissStart?.();
        }
      },
    });

  useEffect(() => {
    if (isDesktop) {
      const frame = window.requestAnimationFrame(() => {
        searchInputRef.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(frame);
    }
  }, [isDesktop]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        dismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [dismiss]);

  const filteredItems = useMemo(() => {
    const tokens = normalizeSearchText(query)
      .split(/\s+/)
      .filter(Boolean);
    return FEATURE_GUIDE_ITEMS.filter((item) => {
      if (activeCategory !== 'all' && item.category !== activeCategory) {
        return false;
      }
      if (tokens.length === 0) return true;
      const haystack = normalizeSearchText(
        `${item.title} ${item.where} ${item.description} ${item.keywords}`
      );
      return tokens.every((tk) => haystack.includes(tk));
    });
  }, [query, activeCategory]);

  function handleTriggerJump(target: FeatureGuideJumpTarget) {
    pendingJumpRef.current = target;
    dismiss();
  }

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[75] flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        ref={backdropRef}
        className="absolute inset-x-0 -inset-y-24"
        onClick={dismiss}
      >
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{
            opacity: 0,
            transition: {
              duration: waapiDismissed || reducedMotion ? 0.01 : 0.18,
              ease: APPLE_EASE,
            },
          }}
          transition={{ duration: reducedMotion ? 0.01 : 0.2, ease: APPLE_EASE }}
          className="h-full w-full apple-sheet-scrim"
        />
      </div>

      <div
        ref={sheetRef}
        className="relative z-10 flex w-full justify-center will-change-transform sm:max-w-xl"
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          initial={
            reducedMotion
              ? { opacity: 0 }
              : isDesktop
                ? { opacity: 0, scale: 0.96, y: 8 }
                : { y: '100%' }
          }
          animate={
            reducedMotion
              ? { opacity: 1 }
              : isDesktop
                ? { opacity: 1, scale: 1, y: 0 }
                : { y: 0 }
          }
          exit={
            waapiDismissed || reducedMotion
              ? { opacity: 0, transition: { duration: 0.01 } }
              : isDesktop
                ? {
                    opacity: 0,
                    scale: 0.96,
                    y: 8,
                    transition: { duration: 0.18, ease: APPLE_EASE },
                  }
                : {
                    y: '100%',
                    transition: { duration: 0.22, ease: APPLE_EASE },
                  }
          }
          transition={{
            duration: reducedMotion ? 0.01 : 0.26,
            ease: APPLE_EASE,
          }}
          className="apple-sheet-elevated apple-bottom-sheet flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[28px] border border-b-0 sm:rounded-3xl sm:border-b"
          style={{
            background: 'var(--sheet-surface)',
            color: 'var(--ink)',
            borderColor: 'var(--border)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Grabber & Header */}
          <div
            {...handleTouchProps}
            className="shrink-0 touch-none px-5 pt-2.5 pb-2 sm:pt-4"
          >
            <div
              className="flex justify-center pb-2.5 sm:hidden"
              aria-hidden="true"
            >
              <div className="apple-sheet-grabber" />
            </div>
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex min-w-0 items-start gap-2.5">
                <span
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <BookOpen className="h-4 w-4" />
                </span>
                <div className="min-w-0 space-y-0.5">
                  <h2 id={titleId} className="text-base font-bold tracking-tight">
                    功能一覽
                  </h2>
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    免連網、零 Token 即時搜尋 {FEATURE_GUIDE_ITEMS.length} 項實用功能
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="關閉功能一覽"
                onClick={dismiss}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Search & Category Filter Bar */}
          <div className="shrink-0 px-5 pb-2.5 space-y-2">
            <div
              className="flex min-h-[40px] items-center gap-2 rounded-2xl px-3.5"
              style={{
                background: 'var(--subtle)',
                border: '1px solid var(--border)',
              }}
            >
              <Search
                className="h-4 w-4 shrink-0"
                style={{ color: 'var(--muted)' }}
              />
              <label htmlFor={searchInputId} className="sr-only">
                搜尋功能或操作關鍵字
              </label>
              <input
                ref={searchInputRef}
                id={searchInputId}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜尋功能（例：拆單件、改帳、退稅、私帳、觸控板）"
                className="min-w-0 flex-1 bg-transparent py-2 text-sm focus:outline-none"
                style={{ color: 'var(--ink)' }}
              />
              {query.trim() && (
                <button
                  type="button"
                  aria-label="清除搜尋字詞"
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus({ preventScroll: true });
                  }}
                  className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{ background: 'var(--card)', color: 'var(--muted)' }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div
              className="-mx-5 flex items-center gap-1.5 overflow-x-auto overscroll-x-contain touch-pan-x px-5 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              onWheel={(e) => {
                if (
                  Math.abs(e.deltaY) > Math.abs(e.deltaX) &&
                  e.currentTarget.scrollWidth > e.currentTarget.clientWidth
                ) {
                  e.currentTarget.scrollLeft += e.deltaY;
                }
              }}
            >
              {GUIDE_CATEGORIES.map((cat) => {
                const active = activeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setActiveCategory(cat.id)}
                    className="h-7 shrink-0 rounded-full px-3 text-xs font-semibold whitespace-nowrap transition cursor-pointer"
                    style={
                      active
                        ? {
                            background: 'var(--brand-soft)',
                            color: 'var(--brand-text)',
                            border:
                              '1px solid color-mix(in srgb, var(--brand) 36%, var(--border))',
                          }
                        : {
                            background: 'var(--card)',
                            color: 'var(--muted)',
                            border: '1px solid var(--border)',
                          }
                    }
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Feature Cards */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-1.5 space-y-2">
            {filteredItems.length === 0 ? (
              <div
                className="rounded-2xl px-4 py-8 text-center space-y-2"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <p className="text-sm font-semibold">
                  找不到符合「{query.trim()}」的功能說明
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setActiveCategory('all');
                  }}
                  className="inline-flex h-8 items-center rounded-full px-3.5 text-xs font-semibold cursor-pointer"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand-text)',
                  }}
                >
                  顯示全部功能
                </button>
              </div>
            ) : (
              filteredItems.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl p-3.5 space-y-2"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span
                          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                          style={{
                            background: 'var(--brand-soft)',
                            color: 'var(--brand-text)',
                          }}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 space-y-0.5">
                          <h3 className="text-sm font-bold leading-snug">
                            {item.title}
                          </h3>
                          <p
                            className="text-[11px] font-semibold"
                            style={{ color: 'var(--brand-text)' }}
                          >
                            位置：{item.where}
                          </p>
                        </div>
                      </div>

                      {item.jumpTarget && item.jumpLabel && (
                        <motion.button
                          type="button"
                          whileTap={TAP_SPRING}
                          onClick={() => handleTriggerJump(item.jumpTarget!)}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold whitespace-nowrap transition hover:opacity-85 cursor-pointer"
                          style={{
                            background: 'var(--subtle)',
                            color: 'var(--ink)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <span>{item.jumpLabel}</span>
                          <ArrowUpRight className="h-3 w-3 shrink-0" />
                        </motion.button>
                      )}
                    </div>
                    <p
                      className="text-xs leading-relaxed"
                      style={{ color: 'var(--muted)' }}
                    >
                      {item.description}
                    </p>
                  </div>
                );
              })
            )}
          </div>

          {/* Compact Footer Linking to 6-Step Interactive Tour */}
          <div
            className="shrink-0 border-t px-5 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+0.85rem)] sm:pb-3.5 flex items-center justify-between gap-2"
            style={{ borderColor: 'var(--border)' }}
          >
            <span className="text-xs" style={{ color: 'var(--muted)' }}>
              想跟著畫面一步步看？
            </span>
            <motion.button
              type="button"
              whileTap={TAP_SPRING}
              onClick={() => handleTriggerJump('tour')}
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold cursor-pointer"
              style={{
                background: 'var(--brand-soft)',
                color: 'var(--brand-text)',
              }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>開啟快速導覽</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </motion.button>
          </div>
        </motion.div>
      </div>
    </div>,
    document.body
  );
}
