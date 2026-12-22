export interface ClientEnvInfo {
  inAppBrowser: 'LINE' | 'Facebook' | 'Instagram' | 'Other' | null;
  isIos: boolean;
  isStandalonePwa: boolean;
  isSecureContext: boolean;
  supportsWebAuthn: boolean;
}

export function detectClientEnv(): ClientEnvInfo {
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
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const navWithStandalone = navigator as Navigator & { standalone?: boolean };
  const isStandalonePwa =
    window.matchMedia('(display-mode: standalone)').matches ||
    navWithStandalone.standalone === true;

  return {
    inAppBrowser,
    isIos,
    isStandalonePwa,
    isSecureContext: window.isSecureContext,
    supportsWebAuthn: typeof window.PublicKeyCredential !== 'undefined',
  };
}
