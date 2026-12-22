export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/mp4',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('無法讀取錄音資料'));
    reader.readAsDataURL(blob);
  });
}

export function resolveSpeechLang(
  detectedSourceLang: string | undefined,
  targetLang: 'ja' | 'ko'
): 'ja-JP' | 'ko-KR' | 'zh-TW' {
  if (detectedSourceLang === 'ja' || detectedSourceLang === 'ko') {
    return 'zh-TW';
  }
  return targetLang === 'ko' ? 'ko-KR' : 'ja-JP';
}

export function speakText(
  text: string,
  langCode: 'ja-JP' | 'ko-KR' | 'zh-TW'
): boolean {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    !text.trim()
  ) {
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.trim());
    utterance.lang = langCode;
    utterance.rate = 0.94;
    const voices = window.speechSynthesis.getVoices();
    const prefix = langCode.slice(0, 2).toLowerCase();
    const match =
      voices.find((v) => v.lang.toLowerCase() === langCode.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
    if (match) {
      utterance.voice = match;
    }
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}
