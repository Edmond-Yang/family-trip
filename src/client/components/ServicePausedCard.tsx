import React from 'react';
import {
  KeyRound,
  Lock,
  Smartphone,
  UserX,
  Wrench,
} from 'lucide-react';

export type PausedServiceKind =
  | 'maintenance'
  | 'registration_paused'
  | 'trip_join_paused'
  | 'device_bind_paused'
  | 'ai_unavailable';

interface ServicePausedCardProps {
  kind: PausedServiceKind;
  title?: string;
  description?: string;
  compact?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
}

const PRESETS: Record<
  PausedServiceKind,
  {
    title: string;
    description: string;
    iconBg: string;
    iconColor: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  maintenance: {
    title: '系統暫停營運維修中',
    description:
      '管理員已暫時關閉服務進行系統維護與安全檢修，帳本資料皆安全保存，請稍後再重新整理。',
    iconBg: 'var(--warn-soft)',
    iconColor: 'var(--warn)',
    Icon: Wrench,
  },
  registration_paused: {
    title: '已暫停新帳號註冊',
    description:
      '系統管理員目前關閉了新成員註冊通道。若你已有帳號，請直接使用 Passkey 登入。',
    iconBg: 'var(--subtle)',
    iconColor: 'var(--muted)',
    Icon: UserX,
  },
  trip_join_paused: {
    title: '此帳本已停止加入新成員',
    description:
      '帳本管理員已鎖定成員名單並暫停新的邀請加入。如需加入，請聯絡帳本管理員重新開放。',
    iconBg: 'var(--subtle)',
    iconColor: 'var(--muted)',
    Icon: Lock,
  },
  device_bind_paused: {
    title: '已暫停新增與綁定裝置',
    description:
      '系統管理員目前已鎖定裝置綁定功能，暫時無法新增備用裝置或換機重綁 Passkey。',
    iconBg: 'var(--subtle)',
    iconColor: 'var(--muted)',
    Icon: Smartphone,
  },
  ai_unavailable: {
    title: 'AI 服務尚未啟用',
    description: '尚未設定 AI 金鑰，請綁定個人金鑰或向親友借用。',
    iconBg: 'var(--brand-soft)',
    iconColor: 'var(--brand-text)',
    Icon: KeyRound,
  },
};

export const ServicePausedCard: React.FC<ServicePausedCardProps> = ({
  kind,
  title,
  description,
  compact = false,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondaryAction,
}) => {
  const preset = PRESETS[kind];
  const Icon = preset.Icon;

  return (
    <div
      className={`rounded-3xl ${compact ? 'p-4' : 'p-6 text-center'} transition-all`}
      style={{
        background: 'var(--card)',
        border: '1px solid var(--border)',
        color: 'var(--ink)',
      }}
    >
      <div
        className={
          compact
            ? 'flex items-start gap-3'
            : 'flex flex-col items-center gap-3'
        }
      >
        <div
          className={`flex shrink-0 items-center justify-center rounded-2xl ${
            compact ? 'h-10 w-10' : 'h-12 w-12'
          }`}
          style={{
            background: preset.iconBg,
            color: preset.iconColor,
          }}
        >
          <Icon className={compact ? 'h-5 w-5' : 'h-6 w-6'} />
        </div>
        <div className="min-w-0 flex-1">
          <h3
            className={`font-bold ${compact ? 'text-[14px]' : 'text-[17px]'}`}
            style={{ color: 'var(--ink)' }}
          >
            {title ?? preset.title}
          </h3>
          <p
            className={`mt-1 leading-relaxed ${
              compact ? 'text-xs' : 'text-[13px]'
            }`}
            style={{ color: 'var(--muted)' }}
          >
            {description ?? preset.description}
          </p>
          {(actionLabel || secondaryLabel) && (
            <div
              className={`mt-4 flex flex-wrap gap-2 ${
                compact ? '' : 'justify-center'
              }`}
            >
              {actionLabel && onAction && (
                <button
                  type="button"
                  onClick={onAction}
                  className="btn-soft-brand inline-flex min-h-[44px] items-center justify-center rounded-2xl px-4 py-2.5 text-xs font-semibold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer"
                >
                  {actionLabel}
                </button>
              )}
              {secondaryLabel && onSecondaryAction && (
                <button
                  type="button"
                  onClick={onSecondaryAction}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-2xl px-4 py-2.5 text-xs font-semibold transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer"
                  style={{
                    background: 'var(--subtle)',
                    color: 'var(--ink)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {secondaryLabel}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
