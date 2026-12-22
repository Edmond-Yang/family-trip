export interface CompressedImageResult {
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

/**
 * Compresses receipt/menu photos client-side before upload to minimize
 * roaming bandwidth and accelerate Gemini multimodal parsing.
 */
export async function compressImageFile(
  file: File,
  maxEdge = 1280,
  quality = 0.78
): Promise<CompressedImageResult> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('瀏覽器無法建立影像壓縮畫布');
    }
    ctx.drawImage(bitmap, 0, 0, width, height);

    const tryEncode = (mimeType: string, q: number): Promise<Blob | null> =>
      new Promise((resolve) => {
        canvas.toBlob((b) => resolve(b), mimeType, q);
      });

    // Prefer WebP (~30-40% smaller for receipts/menus), fall back to JPEG
    let blob = await tryEncode('image/webp', Math.min(quality, 0.8));
    if (!blob || blob.type !== 'image/webp') {
      blob = await tryEncode('image/jpeg', quality);
    }
    if (!blob) {
      throw new Error('圖片壓縮失敗');
    }

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('讀取壓縮結果失敗'));
      reader.readAsDataURL(blob);
    });

    return {
      dataUrl,
      originalBytes: file.size,
      compressedBytes: blob.size,
      width,
      height,
    };
  } finally {
    bitmap.close();
  }
}
