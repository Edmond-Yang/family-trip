let installed = false;
let locked = false;
let mobileOverscrollLocked = false;
let sheetSurfaceOpen = false;
let savedScrollY = 0;
let pendingUnlockFrame: number | null = null;

const MODAL_SELECTOR =
  '.fixed.inset-0.z-50:not([data-no-scroll-lock="true"]), .fixed.inset-0.z-\\[60\\]:not([data-no-scroll-lock="true"]), .fixed.inset-0.z-\\[70\\]:not([data-no-scroll-lock="true"]), .fixed.inset-0.z-\\[80\\]:not([data-no-scroll-lock="true"])';

function hasOpenModal(): boolean {
  return document.querySelector(MODAL_SELECTOR) !== null;
}

function hasOpenBottomSheet(): boolean {
  return document.querySelector('.apple-bottom-sheet') !== null;
}

function isMobileFixedAppShell(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document.querySelector(
      '[data-app-shell="true"][data-nav-layout="compact"]'
    ) !== null
  );
}

function syncSheetSurfaceClass(open: boolean) {
  if (sheetSurfaceOpen === open) return;
  sheetSurfaceOpen = open;
  document.documentElement.classList.toggle('sheet-surface-open', open);
}

function hasElementNodeMutation(mutations: MutationRecord[]): boolean {
  for (let i = 0; i < mutations.length; i += 1) {
    const record = mutations[i]!;
    if (record.type !== 'childList') continue;
    const added = record.addedNodes;
    for (let j = 0; j < added.length; j += 1) {
      if (added[j]!.nodeType === Node.ELEMENT_NODE) return true;
    }
    const removed = record.removedNodes;
    for (let j = 0; j < removed.length; j += 1) {
      if (removed[j]!.nodeType === Node.ELEMENT_NODE) return true;
    }
  }
  return false;
}

function lockBodyScroll() {
  if (locked) return;
  const html = document.documentElement;
  const body = document.body;

  // On mobile (< md) inside the fixed app shell, document scroll is already locked by
  // appShellRef (`fixed inset-0 overflow-hidden`). Only lock root overscrollBehavior
  // (preventing iOS pull-to-refresh / viewport bounce) WITHOUT `body { position: fixed; overflow: hidden }`
  // so WebKit never clips portaled bottom sheets or their floor skirts at 100dvh.
  if (isMobileFixedAppShell()) {
    if (!mobileOverscrollLocked) {
      mobileOverscrollLocked = true;
      html.style.overscrollBehavior = 'none';
      body.style.overscrollBehavior = 'none';
    }
    return;
  }

  locked = true;
  savedScrollY =
    window.scrollY ||
    window.pageYOffset ||
    document.documentElement.scrollTop ||
    0;

  html.style.overflow = 'hidden';
  html.style.overscrollBehavior = 'none';
  body.style.overscrollBehavior = 'none';
  body.style.position = 'fixed';
  body.style.top = `-${savedScrollY}px`;
  body.style.left = '0';
  body.style.right = '0';
  body.style.width = '100%';
  body.style.minHeight = '100%';
}

function unlockBodyScroll() {
  const html = document.documentElement;
  const body = document.body;

  if (mobileOverscrollLocked && !locked) {
    mobileOverscrollLocked = false;
    html.style.overscrollBehavior = '';
    body.style.overscrollBehavior = '';
    return;
  }

  if (!locked) return;
  locked = false;
  mobileOverscrollLocked = false;

  html.style.overflow = '';
  html.style.overscrollBehavior = '';
  body.style.overscrollBehavior = '';
  body.style.overflow = '';
  body.style.position = '';
  body.style.top = '';
  body.style.left = '';
  body.style.right = '';
  body.style.width = '';
  body.style.minHeight = '';

  window.scrollTo(0, savedScrollY);
}

function syncScrollLock() {
  const modalOpen = hasOpenModal();
  const bottomSheetOpen = hasOpenBottomSheet();

  if (modalOpen || bottomSheetOpen) {
    if (pendingUnlockFrame !== null) {
      window.cancelAnimationFrame(pendingUnlockFrame);
      pendingUnlockFrame = null;
    }
    syncSheetSurfaceClass(bottomSheetOpen);
    if (modalOpen) {
      lockBodyScroll();
    }
    return;
  }

  if (!locked && !mobileOverscrollLocked && !sheetSurfaceOpen) {
    if (pendingUnlockFrame !== null) {
      window.cancelAnimationFrame(pendingUnlockFrame);
      pendingUnlockFrame = null;
    }
    return;
  }

  // Wait 1 extra animation frame (~16ms) before unlocking so rapid modal-to-modal
  // handoffs never briefly unlock/re-lock or flash the root background color.
  if (pendingUnlockFrame === null) {
    pendingUnlockFrame = window.requestAnimationFrame(() => {
      pendingUnlockFrame = null;
      const stillModal = hasOpenModal();
      const stillSheet = hasOpenBottomSheet();
      syncSheetSurfaceClass(stillSheet);
      if (!stillModal) {
        unlockBodyScroll();
      }
    });
  }
}

/**
 * Globally locks background page scroll (including iOS Safari / PWA rubber-band
 * touch scroll-through) whenever any modal overlay is mounted.
 */
export function installGlobalModalScrollLock() {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  installed = true;

  let scheduled = false;
  const scheduleSync = () => {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(() => {
      scheduled = false;
      syncScrollLock();
    });
  };

  const observer = new MutationObserver((mutations) => {
    if (scheduled) return;
    if (!hasElementNodeMutation(mutations)) return;
    scheduleSync();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  syncScrollLock();
}
