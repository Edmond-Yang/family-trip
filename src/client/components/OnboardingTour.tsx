import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react';

export interface TourStep {
  id: string;
  target: string;
  title: string;
  description: string;
}

export const DEFAULT_TOUR_STEPS: TourStep[] = [
  {
    id: 'hero',
    target: '[data-tour="hero-card"]',
    title: '全團消費總覽與花費回顧',
    description:
      '這裡即時顯示全團累計金額、目前匯率與你的代墊差額；點右上角「花費回顧」可切換整趟總覽與分天明細。',
  },
  {
    id: 'actions',
    target: '[data-tour="quick-actions"]',
    title: '三種最快速的記帳方式',
    description:
      '拍收據可一次連選最多 4 張並讓 AI 自動拆品項；「一句話快記」支援直接打字或用語音唸出消費；「新增消費」支援平分、按項目、份數與指定金額。',
  },
  {
    id: 'list',
    target: '[data-tour="expense-list"]',
    title: '左右滑動釘選與刪除細項',
    description:
      '點擊任一筆可看收據縮圖、外幣原價與每人應付金額；向右滑可釘選置頂，向左滑可拉出刪除按鈕。未填完的項目會自動置頂在待補齊。',
  },
  {
    id: 'ai',
    target: '[data-tour="nav-ai"]',
    title: 'AI 隨行助手與語音翻譯',
    description:
      '可拍照翻譯整份菜單或介紹藥妝商品、直接語音發問；切到「翻譯字卡」能雙向語音翻譯、一鍵免費朗讀給店員聽，也能用 AI 禮貌產生自訂字卡。',
  },
  {
    id: 'settle',
    target: '[data-tour="nav-settle"]',
    title: '最簡結算與一鍵分享圖卡',
    description:
      '自動算出最少轉帳次數，只有收款本人能標記已收到；點「輸出結算圖片」即可直接傳到 LINE 家族群組，私帳完全不會外洩。',
  },
  {
    id: 'settings',
    target: '[data-tour="nav-family"]',
    title: '設定、多帳本與安全管理',
    description:
      '可發放 1 至 2 分鐘限時邀請給家人、建立並切換多本帳本、一鍵抓取即時匯率，以及由擁有者設定各功能專屬的 AI 模型。',
  },
];

interface Props {
  open: boolean;
  steps?: TourStep[];
  onClose: () => void;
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
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

export function OnboardingTour({
  open,
  steps = DEFAULT_TOUR_STEPS,
  onClose,
}: Props) {
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);

  const currentStep = steps[stepIdx];

  const measure = useCallback(() => {
    if (!open || !currentStep) return;
    const el = findVisibleTarget(currentStep.target);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = 6;
    setRect({
      top: Math.max(4, r.top - pad),
      left: Math.max(4, r.left - pad),
      width: Math.min(window.innerWidth - 8, r.width + pad * 2),
      height: Math.min(window.innerHeight - 8, r.height + pad * 2),
    });
  }, [open, currentStep]);

  useEffect(() => {
    if (!open) {
      setStepIdx(0);
      return;
    }
    if (!currentStep) return;
    const el = findVisibleTarget(currentStep.target);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    const t1 = window.setTimeout(measure, 120);
    const t2 = window.setTimeout(measure, 360);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, currentStep, measure]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') {
        if (stepIdx < steps.length - 1) setStepIdx((i) => i + 1);
        else onClose();
      }
      if (e.key === 'ArrowLeft' && stepIdx > 0) {
        setStepIdx((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, stepIdx, steps.length, onClose]);

  if (!open || !currentStep) return null;

  const isLast = stepIdx === steps.length - 1;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
  const cardWidth = Math.min(352, vw - 24);

  let cardStyle: React.CSSProperties;
  if (!rect) {
    cardStyle = {
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      width: `${cardWidth}px`,
    };
  } else {
    const spaceBelow = vh - (rect.top + rect.height);
    const spaceAbove = rect.top;
    const placeBelow = spaceBelow >= 215 || spaceBelow >= spaceAbove;
    const desiredLeft = rect.left + rect.width / 2 - cardWidth / 2;
    const clampedLeft = Math.max(12, Math.min(vw - cardWidth - 12, desiredLeft));

    if (placeBelow) {
      const top = Math.min(vh - 220, rect.top + rect.height + 14);
      cardStyle = { top: `${top}px`, left: `${clampedLeft}px`, width: `${cardWidth}px` };
    } else {
      const bottom = Math.min(vh - 220, vh - rect.top + 14);
      cardStyle = { bottom: `${bottom}px`, left: `${clampedLeft}px`, width: `${cardWidth}px` };
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70]"
      role="dialog"
      aria-modal="true"
      aria-label="新手功能導覽"
    >
      {/* Clickable dim fallback when element is off-screen */}
      {!rect && (
        <div
          className="fixed inset-0 bg-black/65"
          onClick={onClose}
        />
      )}

      {/* Illuminated Spotlight Cutout Ring */}
      {rect && (
        <>
          <div
            className="fixed inset-0"
            onClick={onClose}
          />
          <div
            className="pointer-events-none fixed rounded-3xl transition-all duration-300 ease-out"
            style={{
              top: `${rect.top}px`,
              left: `${rect.left}px`,
              width: `${rect.width}px`,
              height: `${rect.height}px`,
              boxShadow:
                '0 0 0 9999px rgba(8, 12, 22, 0.68), 0 0 0 3px var(--brand)',
            }}
          />
        </>
      )}

      {/* Floating Guide Tooltip Card */}
      <div
        className="fixed z-[75] rounded-3xl p-5 shadow-2xl space-y-3.5 transition-all duration-300"
        style={{
          ...cardStyle,
          background: 'var(--card)',
          color: 'var(--ink)',
          border: '1px solid var(--brand)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold"
            style={{
              background: 'var(--brand-soft)',
              color: 'var(--brand)',
            }}
          >
            <Sparkles className="h-3 w-3" />
            新手導覽 · {stepIdx + 1} / {steps.length}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="略過導覽"
            className="rounded-full p-1"
            style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-1.5">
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

        {/* Step Dots + Controls */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1">
            {steps.map((s, idx) => (
              <span
                key={s.id}
                className="h-1.5 rounded-full transition-all"
                style={{
                  width: idx === stepIdx ? '18px' : '6px',
                  background:
                    idx === stepIdx ? 'var(--brand)' : 'var(--subtle)',
                }}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {stepIdx > 0 ? (
              <button
                type="button"
                onClick={() => setStepIdx((i) => i - 1)}
                className="inline-flex items-center gap-0.5 rounded-xl px-3 py-2 text-xs font-semibold"
                style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                上一步
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-3 py-2 text-xs font-medium"
                style={{ color: 'var(--muted)' }}
              >
                略過
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) onClose();
                else setStepIdx((i) => i + 1);
              }}
              className="inline-flex items-center gap-0.5 rounded-xl px-4 py-2 text-xs font-semibold text-white"
              style={{ background: 'var(--brand)' }}
            >
              <span>{isLast ? '開始使用' : '下一步'}</span>
              {!isLast && <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
