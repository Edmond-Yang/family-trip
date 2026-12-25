import { useEffect, useState, type CSSProperties } from 'react';

export interface AiThinkingIndicatorProps {
  /** Progressive status messages shown while waiting for AI (clamps on final step) */
  steps: string[];
  /** Compact inline mode for inside buttons */
  compact?: boolean;
  /** Halves vertical outer padding of the glow stage for tighter modals */
  compactStage?: boolean;
  /** Horizontal alignment of the indicator pill */
  align?: 'center' | 'left';
  /** Interval in ms between status step transitions (default 1700ms) */
  intervalMs?: number;
}

const DOT_DELAYS = ['0ms', '160ms', '320ms'];

/**
 * Apple Intelligence / New Siri-style orbiting + drifting rainbow capsule
 * with clean monochrome text and 3 subtle bouncing dots.
 * Outer halo drift is strictly pixel-bounded inside generous positive padding
 * so the Gaussian blur stays vivid yet fades out before touching container edges.
 */
export function AiThinkingIndicator({
  steps,
  compact = false,
  compactStage = false,
  align = 'center',
  intervalMs = 1700,
}: AiThinkingIndicatorProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const stepsKey = steps.join('|');

  useEffect(() => {
    setStepIdx(0);
    if (steps.length <= 1) return;
    const timer = window.setInterval(() => {
      setStepIdx((prev) => {
        const next = Math.min(prev + 1, steps.length - 1);
        if (next >= steps.length - 1) {
          window.clearInterval(timer);
        }
        return next;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [stepsKey, steps.length, intervalMs]);

  const rawLabel = steps[stepIdx] ?? steps[0] ?? '處理中';
  const currentLabel = rawLabel.replace(/[…\.]+$/g, '');

  if (compact) {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1"
      >
        <span className="font-semibold tracking-tight">{currentLabel}</span>
        <span className="ai-bounce-dots" aria-hidden="true">
          {DOT_DELAYS.map((delay, i) => (
            <span
              key={i}
              className="ai-bounce-dot"
              style={{ animationDelay: delay }}
            />
          ))}
        </span>
      </span>
    );
  }

  const compactStageStyle: CSSProperties | undefined = compactStage
    ? align === 'left'
      ? { padding: '16px 24px 16px 18px', margin: '-2px 0 -2px -2px' }
      : { padding: '16px 24px', margin: '-2px 0' }
    : undefined;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex overflow-visible ${
        align === 'left' ? 'justify-start' : 'justify-center'
      }`}
    >
      <div
        className={`ai-glow-stage overflow-visible ${
          align === 'left' ? 'ai-glow-stage-left' : ''
        }`}
        style={compactStageStyle}
      >
        <div
          className="ai-glow-pill rounded-full overflow-visible"
          style={{ isolation: 'isolate', zIndex: 0 }}
        >
          {/* Outer ambient rainbow halo: organic left-right drift + 360° 4-side orbit */}
          <span
            className="ai-glow-halo rounded-full overflow-visible"
            style={{ zIndex: 0 }}
            aria-hidden="true"
          >
            <span className="ai-glow-halo-a" />
            <span className="ai-glow-halo-b" />
            <span className="ai-glow-halo-c" />
          </span>

          {/* Crisp 2px capsule border with dual orbiting + drifting rainbow beams */}
          <div
            className="ai-glow-ring overflow-hidden rounded-full"
            style={{ zIndex: 1 }}
          >
            <span className="ai-glow-beam-1" aria-hidden="true" />
            <span className="ai-glow-beam-2" aria-hidden="true" />
            <div
              className="ai-glow-pill-inner rounded-full"
              style={{ background: 'var(--card)' }}
            >
              <span
                key={stepIdx}
                className="ai-shimmer-text ai-step-fade text-xs font-semibold tracking-tight whitespace-nowrap"
              >
                {currentLabel}
              </span>
              <span className="ai-bounce-dots" aria-hidden="true">
                {DOT_DELAYS.map((delay, i) => (
                  <span
                    key={i}
                    className="ai-bounce-dot"
                    style={{ animationDelay: delay }}
                  />
                ))}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
