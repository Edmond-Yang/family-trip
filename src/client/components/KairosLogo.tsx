import React, { useId } from 'react';

interface KairosLogoProps {
  theme: 'light' | 'dark';
  className?: string;
  title?: string;
}

const FULL_LOOP_PATH =
  'M 142.08 90.56 A 27.6 27.6 0 1 0 97.92 90.56 L 142.08 149.44 A 27.6 27.6 0 1 1 97.92 149.44 Z';

const GOLD_OVER_PATH =
  'M 101 53.98 A 27.6 27.6 0 0 1 142.08 90.56 L 97.92 149.44 A 27.6 27.6 0 0 0 139 186.02';

export function KairosLogo({
  theme,
  className = 'h-[34px] w-[34px] rounded-[9.5px]',
  title = 'Kairos 旅遊助手',
}: KairosLogoProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const isDark = theme === 'dark';

  return (
    <span
      className={`relative inline-flex shrink-0 overflow-hidden shadow-xs select-none ${className}`}
      style={{
        boxShadow: isDark
          ? 'inset 0 0 0 1px rgba(255, 255, 255, 0.13), 0 2px 6px rgba(0, 0, 0, 0.28)'
          : 'inset 0 0 0 1px rgba(24, 34, 53, 0.10), 0 2px 5px rgba(15, 23, 42, 0.07)',
      }}
      role="img"
      aria-label={title}
    >
      <svg
        viewBox="0 0 240 240"
        className="block h-full w-full"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient
            id={`k_bg_${uid}`}
            x1="24"
            y1="16"
            x2="216"
            y2="224"
            gradientUnits="userSpaceOnUse"
          >
            {isDark ? (
              <>
                <stop offset="0%" stopColor="#1B2333" />
                <stop offset="52%" stopColor="#0F141F" />
                <stop offset="100%" stopColor="#080B11" />
              </>
            ) : (
              <>
                <stop offset="0%" stopColor="#FAFBFD" />
                <stop offset="55%" stopColor="#ECEFF5" />
                <stop offset="100%" stopColor="#DDE3ED" />
              </>
            )}
          </linearGradient>

          <radialGradient
            id={`k_sheen_${uid}`}
            cx="70"
            cy="48"
            r="152"
            gradientUnits="userSpaceOnUse"
          >
            <stop
              offset="0%"
              stopColor="#FFFFFF"
              stopOpacity={isDark ? 0.1 : 0.65}
            />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity={0} />
          </radialGradient>

          <linearGradient
            id={`k_silver_${uid}`}
            x1="82"
            y1="40"
            x2="158"
            y2="200"
            gradientUnits="userSpaceOnUse"
          >
            {isDark ? (
              <>
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="26%" stopColor="#E2E8F0" />
                <stop offset="52%" stopColor="#94A3B8" />
                <stop offset="78%" stopColor="#CBD5E1" />
                <stop offset="100%" stopColor="#F1F5F9" />
              </>
            ) : (
              <>
                <stop offset="0%" stopColor="#E5EAF2" />
                <stop offset="24%" stopColor="#B4C0D0" />
                <stop offset="52%" stopColor="#5D6B7E" />
                <stop offset="78%" stopColor="#8492A6" />
                <stop offset="100%" stopColor="#CBD3DF" />
              </>
            )}
          </linearGradient>

          <linearGradient
            id={`k_gold_${uid}`}
            x1="154"
            y1="44"
            x2="86"
            y2="196"
            gradientUnits="userSpaceOnUse"
          >
            {isDark ? (
              <>
                <stop offset="0%" stopColor="#FFF6D6" />
                <stop offset="24%" stopColor="#F3D689" />
                <stop offset="52%" stopColor="#D4A849" />
                <stop offset="80%" stopColor="#B3842B" />
                <stop offset="100%" stopColor="#E8C97A" />
              </>
            ) : (
              <>
                <stop offset="0%" stopColor="#F8DF9D" />
                <stop offset="24%" stopColor="#E2B75B" />
                <stop offset="52%" stopColor="#C29130" />
                <stop offset="82%" stopColor="#9A6C17" />
                <stop offset="100%" stopColor="#D4AC53" />
              </>
            )}
          </linearGradient>

          <linearGradient
            id={`k_topFade_${uid}`}
            x1="136"
            y1="0"
            x2="108"
            y2="0"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#000000" />
          </linearGradient>

          <linearGradient
            id={`k_botFade_${uid}`}
            x1="104"
            y1="0"
            x2="132"
            y2="0"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#000000" />
          </linearGradient>

          <mask
            id={`k_goldBlend_${uid}`}
            maskUnits="userSpaceOnUse"
            maskContentUnits="userSpaceOnUse"
            x="0"
            y="0"
            width="240"
            height="240"
          >
            <rect
              x="0"
              y="0"
              width="240"
              height="82"
              fill={`url(#k_topFade_${uid})`}
            />
            <rect
              x="0"
              y="158"
              width="240"
              height="82"
              fill={`url(#k_botFade_${uid})`}
            />
            <rect x="0" y="79" width="240" height="82" fill="#FFFFFF" />
          </mask>

          <clipPath id={`k_mobiusClip_${uid}`}>
            <path
              clipRule="evenodd"
              d="M 0 0 H 240 V 240 H 0 Z M 147.12 112.84 L 119.28 91.96 L 92.88 127.16 L 120.72 148.04 Z"
            />
          </clipPath>

          {!isDark && (
            <filter
              id={`k_softLift_${uid}`}
              filterUnits="userSpaceOnUse"
              x="0"
              y="0"
              width="240"
              height="240"
            >
              <feDropShadow
                dx="0"
                dy="2.5"
                stdDeviation="3.5"
                floodColor="#0F172A"
                floodOpacity="0.16"
              />
            </filter>
          )}
        </defs>

        <rect x="0" y="0" width="240" height="240" fill={`url(#k_bg_${uid})`} />
        <rect
          x="0"
          y="0"
          width="240"
          height="240"
          fill={`url(#k_sheen_${uid})`}
        />

        <g filter={!isDark ? `url(#k_softLift_${uid})` : undefined}>
          <g clipPath={`url(#k_mobiusClip_${uid})`}>
            {!isDark && (
              <path
                d={FULL_LOOP_PATH}
                fill="none"
                stroke="#64748B"
                strokeOpacity="0.28"
                strokeWidth="25.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            <path
              d={FULL_LOOP_PATH}
              fill="none"
              stroke={`url(#k_silver_${uid})`}
              strokeWidth="24.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
          <g mask={`url(#k_goldBlend_${uid})`}>
            <path
              d={GOLD_OVER_PATH}
              fill="none"
              stroke={`url(#k_gold_${uid})`}
              strokeWidth="24.5"
              strokeLinecap="butt"
              strokeLinejoin="round"
            />
          </g>
        </g>
      </svg>
    </span>
  );
}
