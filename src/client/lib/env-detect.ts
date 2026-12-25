export type DevicePlatform = 'apple' | 'android' | 'windows' | 'other';

/**
 * Authoritative desktop vs touch/tablet/mobile layout query:
 * - True ONLY on computer viewports (>= 1024px) with a fine hover-capable pointer (mouse/trackpad).
 * - False on all phones, portrait/landscape touch tablets (iPadOS / Android tablets), and < 1024px windows,
 *   so tablets share the touch-first mobile floating Liquid Glass bar experience.
 */
export const DESKTOP_LAYOUT_MEDIA_QUERY =
  '(min-width: 1024px) and (hover: hover) and (pointer: fine)';

export function isDesktopLayoutViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(DESKTOP_LAYOUT_MEDIA_QUERY).matches;
}

export interface ClientEnvInfo {
  inAppBrowser: 'LINE' | 'Facebook' | 'Instagram' | 'Other' | null;
  isIos: boolean;
  platform: DevicePlatform;
  /** 純裝置機型名稱（例：`iPhone 16/17 Pro Max`、`Mac M4`、`Windows 11`），不含瀏覽器或 PWA 後綴 */
  deviceLabel: string;
  /** Passkey 通行密鑰鑰匙圈平台名稱（`Apple iCloud` / `Google 密碼管理` / `Windows Hello`） */
  platformLabel: string;
  isStandalonePwa: boolean;
  isSecureContext: boolean;
  supportsWebAuthn: boolean;
}

export function detectPasskeyPlatformLabel(
  platform: DevicePlatform,
  uaHint = ''
): string {
  if (platform === 'apple') return 'Apple iCloud';
  if (platform === 'android') return 'Google 密碼管理';
  if (platform === 'windows') return 'Windows Hello';
  if (/CrOS|Chrome|CriOS/i.test(uaHint)) return 'Google 密碼管理';
  return '通行密鑰平台';
}

const ANDROID_MODEL_PREFIX_MAP: ReadonlyArray<readonly [string, string]> = [
  ['SM-S938', 'Galaxy S25 Ultra'],
  ['SM-S936', 'Galaxy S25+'],
  ['SM-S931', 'Galaxy S25'],
  ['SM-S928', 'Galaxy S24 Ultra'],
  ['SM-S926', 'Galaxy S24+'],
  ['SM-S921', 'Galaxy S24'],
  ['SM-S918', 'Galaxy S23 Ultra'],
  ['SM-S916', 'Galaxy S23+'],
  ['SM-S911', 'Galaxy S23'],
  ['SM-S908', 'Galaxy S22 Ultra'],
  ['SM-F956', 'Galaxy Z Fold6'],
  ['SM-F741', 'Galaxy Z Flip6'],
  ['SM-F946', 'Galaxy Z Fold5'],
  ['SM-F731', 'Galaxy Z Flip5'],
  ['SM-A566', 'Galaxy A56'],
  ['SM-A556', 'Galaxy A55'],
  ['SM-A546', 'Galaxy A54'],
  ['SM-X920', 'Galaxy Tab S10 Ultra'],
  ['SM-X820', 'Galaxy Tab S10+'],
  ['XQ-EC', 'Xperia 1 VI'],
  ['XQ-DQ', 'Xperia 1 V'],
  ['XQ-ES', 'Xperia 10 VI'],
  ['ASUS_AI2501', 'ROG Phone 9'],
  ['ASUS_AI2401_H', 'Zenfone 11 Ultra'],
  ['ASUS_AI2401', 'ROG Phone 8'],
  ['ASUS_AI2302', 'Zenfone 10'],
];

function friendlyAndroidModel(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned || cleaned.toUpperCase() === 'K') return 'Android';
  const upper = cleaned.toUpperCase();
  for (const [prefix, friendly] of ANDROID_MODEL_PREFIX_MAP) {
    if (upper.startsWith(prefix)) {
      return friendly;
    }
  }
  return cleaned;
}

function parseIosMajorVersion(ua: string): string | null {
  const m = ua.match(/(?:iPhone\s+OS|CPU\s+OS)\s+(\d+)_/i);
  const major = m?.[1];
  if (!major) return null;
  const num = Number(major);
  return Number.isFinite(num) && num >= 14 && num <= 40 ? `iOS ${num}` : null;
}

let cachedMacChipLabel: string | null = null;

function inferMacChipLabel(): string {
  if (cachedMacChipLabel !== null) return cachedMacChipLabel;
  let result = 'Mac';
  if (typeof document !== 'undefined') {
    let gl: WebGLRenderingContext | null = null;
    try {
      const canvas = document.createElement('canvas');
      gl =
        canvas.getContext('webgl') ||
        (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const renderer = dbg
          ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
          : String(gl.getParameter(gl.RENDERER) || '');
        const mChip = renderer.match(
          /Apple\s+(M\d+(?:\s+(?:Pro|Max|Ultra))?)/i
        );
        if (mChip?.[1]) result = `Mac ${mChip[1]}`;
        else if (/Apple\s+GPU/i.test(renderer)) result = 'Mac Apple Silicon';
        else if (/Intel/i.test(renderer)) result = 'Mac Intel';
      }
    } catch {
      // ignore WebGL restrictions
    } finally {
      try {
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // ignore context cleanup errors
      }
    }
  }
  cachedMacChipLabel = result;
  return result;
}

function inferAppleDeviceModel(ua: string): string {
  const isIpad =
    /iPad/i.test(ua) ||
    ((navigator.platform === 'MacIntel' || /Macintosh/i.test(ua)) &&
      navigator.maxTouchPoints > 1);
  if (isIpad) {
    const maxDim = Math.max(window.screen.width, window.screen.height);
    if (maxDim >= 1366) return 'iPad Pro 13"';
    if (maxDim >= 1194) return 'iPad Pro 11"';
    if (maxDim >= 1180) return 'iPad Air 11"';
    if (maxDim >= 1133) return 'iPad mini';
    if (maxDim >= 1024) return 'iPad';
    return 'iPad';
  }
  if (/iPhone/i.test(ua)) {
    const w = Math.min(window.screen.width, window.screen.height);
    const h = Math.max(window.screen.width, window.screen.height);
    const dpr = Math.round(window.devicePixelRatio || 2);
    if (w === 440 && h === 956) return 'iPhone 16/17 Pro Max';
    if (w === 420 && h === 912) return 'iPhone 17 Air';
    if (w === 402 && h === 874) return 'iPhone 16/17 Pro';
    if (w === 430 && h === 932) return 'iPhone 15/16 Plus·Pro Max';
    if (w === 393 && h === 852) return 'iPhone 15/16';
    if (w === 428 && h === 926) return 'iPhone 14 Plus / 13 Pro Max';
    if (w === 390 && h === 844) return 'iPhone 14 / 13';
    if (w === 414 && h === 896) {
      return dpr >= 3 ? 'iPhone 11 Pro Max' : 'iPhone 11 / XR';
    }
    if (w === 375 && h === 812 && dpr >= 3) return 'iPhone mini / X';
    if (w === 375 && h === 667) return 'iPhone SE';
    const iosVer = parseIosMajorVersion(ua);
    return iosVer ? `iPhone ${iosVer}` : 'iPhone';
  }
  if (/Macintosh|Mac OS X/i.test(ua)) {
    return inferMacChipLabel();
  }
  return 'Apple 裝置';
}

function inferAndroidModelFromUa(ua: string): string {
  // Typical Android UA: "Android 14; Pixel 9 Pro Build/..." or "Android 15; SM-S928B Build/..."
  const m = ua.match(/Android\s[\d.]+;\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
  const raw = m?.[1]?.trim();
  if (raw && raw.toUpperCase() !== 'K' && raw.length >= 2 && raw.length <= 40) {
    return friendlyAndroidModel(raw);
  }
  return 'Android';
}

export function detectClientEnv(): ClientEnvInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      inAppBrowser: null,
      isIos: false,
      platform: 'other',
      deviceLabel: 'Web 裝置',
      platformLabel: '通行密鑰平台',
      isStandalonePwa: false,
      isSecureContext: false,
      supportsWebAuthn: false,
    };
  }
  const ua = navigator.userAgent || '';
  let inAppBrowser: ClientEnvInfo['inAppBrowser'] = null;

  if (/\bLine\//i.test(ua)) {
    inAppBrowser = 'LINE';
  } else if (/FBAN|FBAV|FB_IAB/i.test(ua)) {
    inAppBrowser = 'Facebook';
  } else if (/Instagram/i.test(ua)) {
    inAppBrowser = 'Instagram';
  } else if (/\bwv\b/i.test(ua)) {
    inAppBrowser = 'Other';
  }

  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    ((navigator.platform === 'MacIntel' || /Macintosh/i.test(ua)) &&
      navigator.maxTouchPoints > 1);

  const platform: DevicePlatform =
    isIos || /Macintosh|Mac OS X/i.test(ua)
      ? 'apple'
      : /Android/i.test(ua)
        ? 'android'
        : /Windows/i.test(ua)
          ? 'windows'
          : 'other';

  const navWithStandalone = navigator as Navigator & { standalone?: boolean };
  const isStandalonePwa =
    window.matchMedia('(display-mode: standalone)').matches ||
    navWithStandalone.standalone === true;

  const baseModel =
    platform === 'apple'
      ? inferAppleDeviceModel(ua)
      : platform === 'android'
        ? inferAndroidModelFromUa(ua)
        : platform === 'windows'
          ? 'Windows PC'
          : /CrOS/i.test(ua)
            ? 'Chromebook'
            : /Linux/i.test(ua)
              ? 'Linux PC'
              : 'Web 裝置';

  const deviceLabel = baseModel.slice(0, 64);
  const platformLabel = detectPasskeyPlatformLabel(platform, ua);

  return {
    inAppBrowser,
    isIos,
    platform,
    deviceLabel,
    platformLabel,
    isStandalonePwa,
    isSecureContext: window.isSecureContext,
    supportsWebAuthn: typeof window.PublicKeyCredential !== 'undefined',
  };
}

/**
 * High-accuracy async device model label (without browser or PWA suffix) using
 * Chromium User-Agent Client Hints (`model`, `platform`, `platformVersion`, `architecture`)
 * combined with Apple screen/GPU heuristics and friendly Android model names.
 */
export async function detectDetailedDeviceLabel(): Promise<string> {
  const base = detectClientEnv();
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return base.deviceLabel;
  }
  const nav = navigator as Navigator & {
    userAgentData?: {
      brands?: Array<{ brand: string; version: string }>;
      getHighEntropyValues?: (hints: string[]) => Promise<{
        model?: string;
        platform?: string;
        platformVersion?: string;
        architecture?: string;
      }>;
    };
  };

  try {
    if (nav.userAgentData?.getHighEntropyValues) {
      const hints = await nav.userAgentData.getHighEntropyValues([
        'model',
        'platform',
        'platformVersion',
        'architecture',
      ]);
      const model = hints.model?.trim();
      const plat = (hints.platform || '').trim().toLowerCase();

      if (model && model.length >= 2) {
        const displayModel =
          plat === 'android' || base.platform === 'android'
            ? friendlyAndroidModel(model)
            : model;
        return displayModel.slice(0, 64);
      }

      if (plat === 'windows') {
        const major = Number((hints.platformVersion || '').split('.')[0] || 0);
        const winLabel =
          major >= 13 ? 'Windows 11' : major >= 1 ? 'Windows 10' : 'Windows PC';
        return winLabel.slice(0, 64);
      }

      if (plat === 'macos') {
        const arch = (hints.architecture || '').toLowerCase();
        const detectedChip = inferMacChipLabel();
        const macLabel =
          arch === 'arm'
            ? detectedChip === 'Mac'
              ? 'Mac Apple Silicon'
              : detectedChip
            : arch === 'x86'
              ? 'Mac Intel'
              : detectedChip;
        return macLabel.slice(0, 64);
      }

      if (plat === 'chrome os' || plat === 'chromeos') {
        return 'Chromebook';
      }

      if (plat === 'android') {
        const osMajor = (hints.platformVersion || '').split('.')[0];
        const androidBase =
          osMajor && Number(osMajor) >= 8 ? `Android ${osMajor}` : 'Android';
        return androidBase.slice(0, 64);
      }
    }
  } catch {
    // Fall back to synchronous heuristic label
  }

  return base.deviceLabel;
}
