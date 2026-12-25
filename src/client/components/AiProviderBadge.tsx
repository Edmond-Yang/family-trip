import React, { type CSSProperties } from 'react';
import { Sparkles } from 'lucide-react';
import type { AiProvider, TripAiStatus } from '../types';

const PROVIDER_LABELS: Record<AiProvider, string> = {
  gemini: 'AI · Gemini',
  openai: 'AI · OpenAI',
  anthropic: 'AI · Claude',
};

const PROVIDER_STYLES: Record<AiProvider, CSSProperties> = {
  gemini: {
    background: 'var(--brand-soft)',
    color: 'var(--brand-text, var(--brand))',
    borderColor: 'var(--border)',
  },
  openai: {
    background: 'var(--pos-soft)',
    color: 'var(--pos-text, var(--pos))',
    borderColor: 'var(--border)',
  },
  anthropic: {
    background: 'var(--warn-soft)',
    color: 'var(--warn-text, var(--warn))',
    borderColor: 'var(--border)',
  },
};

export interface AiProviderBadgeProps {
  aiStatus?: TripAiStatus;
  className?: string;
}

export const AiProviderBadge: React.FC<AiProviderBadgeProps> = ({
  aiStatus,
  className = '',
}) => {
  if (!aiStatus) return null;
  if (!aiStatus.available) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${className}`}
        style={{
          background: 'var(--subtle)',
          color: 'var(--muted)',
          borderColor: 'var(--border)',
        }}
      >
        <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>AI 未啟用</span>
      </span>
    );
  }

  const label = PROVIDER_LABELS[aiStatus.provider] ?? 'AI · Gemini';
  const style = PROVIDER_STYLES[aiStatus.provider] ?? PROVIDER_STYLES.gemini;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${className}`}
      style={style}
    >
      <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>
        {label}
        {aiStatus.source === 'grant' && aiStatus.lenderName
          ? ` · ${aiStatus.lenderName} 暫借`
          : ''}
      </span>
    </span>
  );
};
