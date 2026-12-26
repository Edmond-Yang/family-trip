import { useEffect, useState } from 'react';
import { DESKTOP_LAYOUT_MEDIA_QUERY } from './env-detect';

/**
 * Reactive hook for computer viewports (>= 1024px with fine hover-capable pointer).
 * Returns false on phones, touch tablets (iPad / Android tablets), and narrow < 1024px windows.
 */
export function useDesktopLayout(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(DESKTOP_LAYOUT_MEDIA_QUERY).matches
      : false
  );

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    const mql = window.matchMedia(DESKTOP_LAYOUT_MEDIA_QUERY);
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}
