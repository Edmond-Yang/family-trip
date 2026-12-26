import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initAccentTheme } from './lib/accent-theme';
import { installGlobalModalScrollLock } from './lib/modal-scroll-lock';
import './index.css';

initAccentTheme();
installGlobalModalScrollLock();

// Warm PWA Service Worker early on startup so OS Web Push is ready on the very first tap without reopening
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const registerSw = () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => undefined);
  };
  if (document.readyState === 'complete') {
    registerSw();
  } else {
    window.addEventListener('load', registerSw, { once: true });
  }
}

const RELOAD_GUARD_KEY = 'ft_chunk_reload_ts';

function tryAutoReloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
    if (Date.now() - last > 15_000) {
      sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
      window.location.reload();
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

// Vite official guard: recover automatically when a cached HTML points to an older rebuilt chunk
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  tryAutoReloadOnce();
});

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error?.message || '畫面載入時發生預期外的狀況',
    };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    const msg = error?.message || '';
    if (
      /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i.test(
        msg
      )
    ) {
      tryAutoReloadOnce();
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="flex min-h-[100dvh] items-center justify-center p-6"
          style={{ background: 'var(--bg)', color: 'var(--ink)' }}
        >
          <div
            className="w-full max-w-sm rounded-3xl p-6 text-center space-y-4 shadow-lg"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <h1 className="text-base font-bold">畫面已自動保護</h1>
            <p
              className="text-xs leading-relaxed"
              style={{ color: 'var(--muted)' }}
            >
              版本剛更新或網路短暫波動，請點下方重新整理即可恢復正常。
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-soft-brand h-11 w-full rounded-2xl text-sm font-semibold transition cursor-pointer"
            >
              重新載入畫面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>
);
