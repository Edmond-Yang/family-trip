import { useEffect, useState } from 'react';

interface Props {
  steps: string[];
  compact?: boolean;
}

/**
 * Apple Intelligence style indicator:
 * - Card mode: crisp animated rainbow border halo wrapping a clean capsule (never obscures text)
 *   + subtle liquid shimmer status label.
 * - Compact mode (inside buttons): minimal hairline ring spinner + label.
 */
export function AiThinkingIndicator({ steps, compact = false }: Props) {
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    setStepIdx(0);
    if (steps.length <= 1) return;
    const timer = window.setInterval(() => {
      setStepIdx((prev) => (prev + 1) % steps.length);
    }, 2200);
    return () => window.clearInterval(timer);
  }, [steps]);

  const activeText = steps[stepIdx] ?? steps[0] ?? 'AI 處理中';

  if (compact) {
    return (
      <span className="inline-flex items-center gap-2">
        <span
          className="h-3.5 w-3.5 shrink-0 rounded-full border-[1.75px] border-current border-t-transparent animate-spin"
          style={{ animationDuration: '750ms' }}
          aria-hidden="true"
        />
        <span>{activeText}</span>
      </span>
    );
  }

  return (
    <div className="py-1 px-0.5">
      <div
        className="ai-rainbow-frame inline-flex max-w-full items-center rounded-full px-4 py-2 text-xs"
        style={{
          background: 'var(--card)',
        }}
      >
        <span
          key={stepIdx}
          className="ai-shimmer-text ai-step-fade truncate font-semibold tracking-tight"
        >
          {activeText}
        </span>
      </div>
    </div>
  );
}
