export interface ShareImagePage {
  blob: Blob;
  dataUrl: string;
  filename: string;
  label?: string;
}

/**
 * Unified 3:4 portrait export canvas dimensions shared across all standard
 * share cards (settlement, my expenses, proxy/member invoice) so both single
 * and multi-page exports always share identical width and height.
 * (Trip Replay keeps its own compact format.)
 */
export const UNIFIED_SHARE_WIDTH = 1200;
export const UNIFIED_SHARE_HEIGHT = 1600;

/**
 * Exports a rendered HTMLCanvasElement to a crisp high-resolution JPEG suitable
 * for iOS Share Sheet (Web Share API) and LINE/messenger image sharing while
 * preserving Retina text sharpness.
 */
export async function canvasToCompactJpeg(
  source: HTMLCanvasElement,
  opts?: { maxWidth?: number; maxHeight?: number; quality?: number }
): Promise<{ blob: Blob; dataUrl: string }> {
  const maxWidth = opts?.maxWidth ?? 1200;
  const maxHeight = opts?.maxHeight ?? 2200;
  const quality = opts?.quality ?? 0.93;

  let targetW = source.width;
  let targetH = source.height;
  const scale = Math.min(1, maxWidth / targetW, maxHeight / targetH);
  if (scale < 1) {
    targetW = Math.max(1, Math.round(targetW * scale));
    targetH = Math.max(1, Math.round(targetH * scale));
  }

  let outputCanvas = source;
  if (targetW !== source.width || targetH !== source.height) {
    const resized = document.createElement('canvas');
    resized.width = targetW;
    resized.height = targetH;
    const rCtx = resized.getContext('2d');
    if (rCtx) {
      rCtx.imageSmoothingEnabled = true;
      rCtx.imageSmoothingQuality = 'high';
      rCtx.drawImage(source, 0, 0, targetW, targetH);
      outputCanvas = resized;
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    outputCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('圖片輸出失敗'))),
      'image/jpeg',
      quality
    );
  });

  const dataUrl = outputCanvas.toDataURL('image/jpeg', quality);
  return { blob, dataUrl };
}

/**
 * Formats a JPEG filename with `-1`, `-2`, ... suffix when multiple pages exist.
 */
export function buildPageFilename(
  baseFilename: string,
  pageIndex: number,
  totalPages: number
): string {
  const clean = baseFilename.trim() || 'kairos-share.jpg';
  const stem = clean.replace(/\.(jpe?g|png|webp)$/i, '');
  if (totalPages <= 1) {
    return `${stem}.jpg`;
  }
  return `${stem}-${pageIndex + 1}.jpg`;
}

/**
 * Downloads all generated image pages sequentially with slight staggering so
 * Safari and Chrome do not drop concurrent programmatic downloads.
 */
export function downloadImagePages(pages: ShareImagePage[]): void {
  if (pages.length === 0 || typeof document === 'undefined') return;

  pages.forEach((page, idx) => {
    const trigger = () => {
      const url = URL.createObjectURL(page.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = page.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    };

    if (idx === 0) {
      trigger();
    } else {
      window.setTimeout(trigger, idx * 220);
    }
  });
}

/**
 * Shares all image pages together via Web Share API, falling back gracefully
 * if the browser rejects `title` alongside files or multi-file share.
 */
export async function shareImagePages(
  pages: ShareImagePage[],
  title?: string
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (pages.length === 0) return 'cancelled';

  const files = pages.map(
    (p) =>
      new File([p.blob], p.filename, {
        type: p.blob.type || 'image/jpeg',
      })
  );

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    const canShareAll =
      typeof navigator.canShare !== 'function' ||
      navigator.canShare({ files });

    if (canShareAll) {
      try {
        if (title) {
          await navigator.share({ files, title });
        } else {
          await navigator.share({ files });
        }
        return 'shared';
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return 'cancelled';
        }
        if (title) {
          try {
            await navigator.share({ files });
            return 'shared';
          } catch (retryErr) {
            if (
              retryErr instanceof DOMException &&
              retryErr.name === 'AbortError'
            ) {
              return 'cancelled';
            }
          }
        }
      }
    }

    if (
      files.length === 1 &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [files[0]!] })
    ) {
      try {
        await navigator.share({ files: [files[0]!] });
        return 'shared';
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return 'cancelled';
        }
      }
    }
  }

  downloadImagePages(pages);
  return 'downloaded';
}
