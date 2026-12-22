import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Camera,
  Images,
  Languages,
  Lock,
  MapPin,
  Maximize2,
  Mic,
  Plus,
  Receipt,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { BUILTIN_PHRASES } from '../data/phrases';
import { detectClientEnv } from '../lib/env-detect';
import {
  compressImageFile,
  type CompressedImageResult,
} from '../lib/image-compress';
import {
  blobToDataUrl,
  pickSupportedAudioMimeType,
  resolveSpeechLang,
  speakText,
} from '../lib/speech';
import type {
  CustomPhrase,
  ExpenseDraftPrefill,
  TargetLang,
  TripDetail,
} from '../types';
import { AiThinkingIndicator } from './AiThinkingIndicator';
import { MarkdownMessage } from './MarkdownMessage';
import { PhotoLightbox } from './PhotoLightbox';

const CHAT_IDLE_RESET_MS = 20 * 60 * 1000;

interface Props {
  trip: TripDetail;
  elderFont: boolean;
  initialSubMode?: 'chat' | 'translate';
  onTripUpdated: () => Promise<void>;
  onOpenDrafts: (drafts: ExpenseDraftPrefill[], sourceLabel?: string) => void;
  onNotify: (msg: string) => void;
  onInputFocusChange?: (focused: boolean) => void;
}

interface ChatMsg {
  role: 'user' | 'assistant';
  text: string;
  images?: string[];
}

const MENU_OR_PRODUCT_PROMPT =
  '請先辨識我附上的圖片內容：如果是餐廳菜單，請逐項完整翻譯，保留原文名稱、繁體中文翻譯與標示價格，並註明招牌必點、會辣、生食、含牛肉或適合長輩的餐點；如果是商品、藥妝或零食，請詳細介紹商品名稱、主要用途與特色、成分或過敏原注意事項，以及是否推薦購買。';

interface QuickPromptPreset {
  id: string;
  label: string;
  prompt: string;
  accent?: boolean;
  needsPhotoHint?: boolean;
}

export function TranslateTab({
  trip,
  elderFont,
  initialSubMode = 'chat',
  onTripUpdated,
  onOpenDrafts,
  onNotify,
  onInputFocusChange,
}: Props) {
  const [subMode, setSubMode] = useState<'chat' | 'translate'>(initialSubMode);
  const [lang, setLang] = useState<TargetLang>(
    trip.targetLanguage === 'ko' ? 'ko' : 'ja'
  );
  const [lightbox, setLightbox] = useState<{
    images: string[];
    index: number;
  } | null>(null);

  const destination = (trip.destination || '').trim();
  const destinationList = useMemo(
    () =>
      destination
        .split(/[、,，/]/)
        .map((s) => s.trim())
        .filter(Boolean),
    [destination]
  );
  const singleDestLabel =
    destinationList.length === 1 ? destinationList[0]! : null;
  const homeCountry = (trip.homeCountry || '').trim() || '台灣';
  const countryName = lang === 'ko' ? '韓國' : '日本';
  const locationContext =
    destinationList.length > 0
      ? `${countryName}「${destinationList.join('、')}」`
      : countryName;

  const initialGreeting = useMemo<ChatMsg>(
    () => ({
      role: 'assistant',
      text: `嗨，這趟前往${locationContext}，想問咖啡廳、餐廳、伴手禮、能不能帶回${homeCountry}，或直接拍照翻譯整個菜單、介紹商品都可以問我。`,
    }),
    [locationContext, homeCountry]
  );

  // 1. Multimodal AI Chat State (Private, Ephemeral, Never Persisted)
  const [messages, setMessages] = useState<ChatMsg[]>([initialGreeting]);
  const [chatInput, setChatInput] = useState('');
  const [attachedPhotos, setAttachedPhotos] = useState<CompressedImageResult[]>(
    []
  );
  const [chatBusy, setChatBusy] = useState(false);
  const [parsingReceipt, setParsingReceipt] = useState(false);
  const [chatRecording, setChatRecording] = useState(false);
  const [chatRecordSeconds, setChatRecordSeconds] = useState(0);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const chatRecorderRef = useRef<MediaRecorder | null>(null);
  const chatRecordChunksRef = useRef<Blob[]>([]);
  const chatRecordTimerRef = useRef<number | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const chatCameraInputRef = useRef<HTMLInputElement | null>(null);
  const chatGalleryInputRef = useRef<HTMLInputElement | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const isMobile =
    detectClientEnv().isIos ||
    (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent));

  useEffect(() => {
    if (!attachMenuOpen) return;
    function onPointerDown(e: PointerEvent) {
      if (
        attachMenuRef.current &&
        !attachMenuRef.current.contains(e.target as Node)
      ) {
        setAttachMenuOpen(false);
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [attachMenuOpen]);

  // Sync language & wipe ephemeral chat when switching trips
  useEffect(() => {
    setLang(trip.targetLanguage === 'ko' ? 'ko' : 'ja');
    setMessages([initialGreeting]);
    setAttachedPhotos([]);
    setChatInput('');
    lastActivityRef.current = Date.now();
  }, [trip.id, trip.targetLanguage, initialGreeting]);

  // Privacy guard: auto-clear private chat after 20 minutes of inactivity
  useEffect(() => {
    function maybeResetIfIdle() {
      if (
        messages.length > 1 &&
        !chatBusy &&
        Date.now() - lastActivityRef.current >= CHAT_IDLE_RESET_MS
      ) {
        setMessages([initialGreeting]);
        setAttachedPhotos([]);
        setChatInput('');
        lastActivityRef.current = Date.now();
      }
    }
    const timer = window.setInterval(maybeResetIfIdle, 60_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') maybeResetIfIdle();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [messages.length, chatBusy, initialGreeting]);

  useEffect(() => {
    return () => {
      if (chatRecordTimerRef.current !== null) {
        window.clearInterval(chatRecordTimerRef.current);
      }
      if (
        chatRecorderRef.current &&
        chatRecorderRef.current.state !== 'inactive'
      ) {
        chatRecorderRef.current.stop();
      }
    };
  }, []);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(132, el.scrollHeight)}px`;
  }, [chatInput, subMode]);

  const generalPrompts = useMemo<QuickPromptPreset[]>(
    () => [
      {
        id: 'menu_product',
        label: '翻譯菜單 / 介紹商品',
        prompt: `${MENU_OR_PRODUCT_PROMPT}如果是食品或商品，也請順便說明能否帶回${homeCountry}。`,
        accent: true,
        needsPhotoHint: true,
      },
      {
        id: 'cafe',
        label: singleDestLabel ? `${singleDestLabel}咖啡廳` : '在地咖啡廳',
        prompt: `我們目前在${locationContext}，請推薦附近氣氛舒服、適合 6 位家人歇腳聊天的在地特色咖啡廳或甜點店，附上招牌品項、大概價位與好不好找座位的建議。`,
      },
      {
        id: 'souvenir',
        label: singleDestLabel ? `${singleDestLabel}伴手禮` : '必買伴手禮',
        prompt: `我們目前在${locationContext}，請整理附近人氣必買伴手禮與藥妝清單，依長輩喜歡、零食點心、實用好物分類，附上大概價位、保存期限，並特別標出哪些可以順利帶回${homeCountry}、哪些有海關檢疫限制。`,
      },
      {
        id: 'bring_home',
        label: `可帶回${homeCountry}嗎`,
        prompt: `請幫我確認以下商品或食品是否可以合法帶回${homeCountry}，請明確說明肉品與生鮮檢疫限制、隨身行李或託運規定、以及免稅額度注意事項：`,
      },
      {
        id: 'restaurant',
        label: '長輩友善餐廳',
        prompt: `我們目前在${locationContext}，請推薦附近適合 6 位家人聚餐、對長輩友善的餐廳，希望座位寬敞、口味不會太重或太辣，請列出推薦菜色、大概價位與候位或訂位建議。`,
      },
      {
        id: 'tax_free',
        label: '免稅退稅攻略',
        prompt: `請簡明整理${countryName}目前最新的免稅與退稅門檻、結帳必備證件、消耗品與一般品包裝規定，以及機場退稅注意事項。`,
      },
    ],
    [countryName, singleDestLabel, homeCountry, locationContext]
  );

  const photoPrompts = useMemo<QuickPromptPreset[]>(
    () => [
      {
        id: 'photo_menu_product',
        label: '翻譯菜單 / 介紹商品',
        prompt: `${MENU_OR_PRODUCT_PROMPT}如果是食品或商品，也請說明能否順利帶回${homeCountry}。`,
        accent: true,
      },
      {
        id: 'photo_bring_home',
        label: `可帶回${homeCountry}嗎`,
        prompt: `請辨識圖片中的食品、藥妝或商品成分，告訴我能不能合法帶回${homeCountry}，以及是否需注意肉品檢疫、液體託運或免稅額度限制。`,
      },
      {
        id: 'photo_menu_pick',
        label: '招牌與長輩推薦',
        prompt:
          '請從這張菜單中挑出最值得點的招牌菜色，並特別標出清淡、不辣、軟嫩且適合長輩與 6 位家人分食的品項與建議點餐份量。',
      },
    ],
    [homeCountry]
  );

  function fillPromptIntoComposer(preset: QuickPromptPreset) {
    setChatInput(preset.prompt);
    setAttachMenuOpen(false);
    if (preset.needsPhotoHint && attachedPhotos.length === 0) {
      onNotify('已帶入完整提示詞，可先點左側＋號拍照或選相簿附圖後送出');
    }
    setTimeout(() => {
      const el = composerRef.current;
      if (el) {
        el.focus();
        el.selectionStart = el.value.length;
        el.selectionEnd = el.value.length;
      }
    }, 10);
  }

  function scrollChatToBottom() {
    window.requestAnimationFrame(() => {
      const box = chatScrollRef.current;
      if (box) {
        box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
      }
    });
  }
  function handleNewChat() {
    setMessages([initialGreeting]);
    setChatInput('');
    setAttachedPhotos([]);
    lastActivityRef.current = Date.now();
    onNotify('已清除舊對話並開啟全新私密對話');
  }

  async function handleAttachPhotos(e: React.ChangeEvent<HTMLInputElement>) {
    const inputEl = e.currentTarget;
    const rawFiles = Array.from(inputEl.files ?? []);
    const remaining = Math.max(0, 4 - attachedPhotos.length);
    const fileList = rawFiles.slice(0, remaining);
    if (fileList.length === 0) {
      inputEl.value = '';
      return;
    }
    try {
      const compressed = await Promise.all(
        fileList.map((file) => compressImageFile(file))
      );
      setAttachedPhotos((prev) => [...prev, ...compressed].slice(0, 4));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '圖片壓縮失敗');
    } finally {
      inputEl.value = '';
    }
  }

  async function handleSendChat(presetText?: string, audioDataUrl?: string) {
    if (chatBusy || parsingReceipt) return;
    const rawText = (presetText ?? chatInput).trim();
    const photosToSend = attachedPhotos;
    const hasVoice = Boolean(audioDataUrl);
    if (!rawText && photosToSend.length === 0 && !hasVoice) return;

    const text =
      rawText ||
      (hasVoice
        ? '語音提問'
        : MENU_OR_PRODUCT_PROMPT);
    const nextHistory: ChatMsg[] = [
      ...messages,
      {
        role: 'user',
        text,
        images:
          photosToSend.length > 0
            ? photosToSend.map((p) => p.dataUrl)
            : undefined,
      },
    ];
    setMessages(nextHistory);
    setChatInput('');
    setAttachedPhotos([]);
    setChatBusy(true);
    lastActivityRef.current = Date.now();
    scrollChatToBottom();

    try {
      const res = await fetch(`/api/trips/${trip.id}/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map(({ role, text: msgText }) => ({
            role,
            text: msgText,
          })),
          lang,
          ...(photosToSend.length > 0
            ? { images: photosToSend.map((p) => ({ dataUrl: p.dataUrl })) }
            : {}),
          ...(audioDataUrl ? { audioDataUrl } : {}),
        }),
      });
      const data = (await res.json()) as { reply?: string; error?: string };
      if (!res.ok || !data.reply) {
        throw new Error(data.error || 'AI 暫時無法回應');
      }
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: data.reply! },
      ]);
      scrollChatToBottom();
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof Error ? err.message : '連線失敗，請稍後再試',
        },
      ]);
    } finally {
      setChatBusy(false);
    }
  }

  async function handleToggleChatVoiceRecord() {
    if (chatBusy || parsingReceipt) return;

    if (chatRecording && chatRecorderRef.current) {
      chatRecorderRef.current.stop();
      return;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      onNotify('此瀏覽器不支援麥克風錄音，請使用 Safari 或 Chrome');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chatRecordChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chatRecordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        if (chatRecordTimerRef.current !== null) {
          window.clearInterval(chatRecordTimerRef.current);
          chatRecordTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        setChatRecording(false);
        setChatRecordSeconds(0);
        chatRecorderRef.current = null;

        if (chatRecordChunksRef.current.length === 0) return;
        const blob = new Blob(chatRecordChunksRef.current, {
          type: recorder.mimeType || mimeType || 'audio/mp4',
        });
        const audioDataUrl = await blobToDataUrl(blob);
        await handleSendChat(undefined, audioDataUrl);
      };

      chatRecorderRef.current = recorder;
      recorder.start();
      setChatRecording(true);
      setChatRecordSeconds(0);
      chatRecordTimerRef.current = window.setInterval(() => {
        setChatRecordSeconds((prev) => {
          if (prev >= 29) {
            recorder.stop();
            return 30;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      onNotify('無法開啟麥克風，請確認瀏覽器已允許麥克風權限');
    }
  }

  async function handleParseAttachedReceipt() {
    if (attachedPhotos.length === 0 || chatBusy || parsingReceipt) return;
    setParsingReceipt(true);
    try {
      const r2Keys: string[] = [];
      for (const p of attachedPhotos) {
        const upRes = await fetch(`/api/trips/${trip.id}/receipts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl: p.dataUrl }),
        });
        if (upRes.ok) {
          const upData = (await upRes.json()) as { r2Key?: string };
          if (upData.r2Key) r2Keys.push(upData.r2Key);
        }
      }

      const res = await fetch(`/api/trips/${trip.id}/ai/parse-image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'receipt',
          images: attachedPhotos.map((p) => ({ dataUrl: p.dataUrl })),
          hintText: chatInput.trim() || undefined,
        }),
      });
      interface ParsedReceiptPayload {
        merchant: string;
        title: string;
        category: string;
        status?: 'pending_split' | 'settled_split' | 'personal';
        currency: string;
        spentAt: string;
        isCash?: boolean;
        paidByUserId?: string | null;
        splitMode?: 'equal' | 'itemized';
        participantIds?: string[];
        subtotalMinor: number;
        taxMinor: number;
        discountMinor: number;
        taxRefundMinor: number;
        note?: string;
        items: Array<{
          id: string;
          label: string;
          translatedLabel: string | null;
          amountMinor: number;
          participantIds: string[];
        }>;
      }
      const data = (await res.json()) as {
        draft?: ParsedReceiptPayload;
        mathCheck?: { ok: boolean; mismatchMinor: number };
        drafts?: Array<{
          photoIndices?: number[];
          draft: ParsedReceiptPayload;
          mathCheck?: { ok: boolean; mismatchMinor: number };
        }>;
        error?: string;
      };
      const rawList =
        Array.isArray(data.drafts) && data.drafts.length > 0
          ? data.drafts
          : data.draft
            ? [{ photoIndices: attachedPhotos.map((_, i) => i), draft: data.draft, mathCheck: data.mathCheck }]
            : [];
      if (!res.ok || rawList.length === 0) {
        throw new Error(data.error || '收據辨識失敗');
      }
      setAttachedPhotos([]);
      setChatInput('');
      if (rawList.length === 1 && rawList[0]?.mathCheck && !rawList[0].mathCheck.ok) {
        onNotify(
          `收據金額有 ${rawList[0].mathCheck.mismatchMinor} 差額，已帶入草稿供確認`
        );
      }
      const prefillList: ExpenseDraftPrefill[] = rawList.map((entry) => {
        const matchedKeys =
          entry.photoIndices && entry.photoIndices.length > 0
            ? entry.photoIndices
                .map((idx) => r2Keys[idx])
                .filter((k): k is string => Boolean(k))
            : r2Keys;
        return {
          title: entry.draft.title,
          merchant: entry.draft.merchant,
          category: entry.draft.category,
          currency: entry.draft.currency,
          spentAt: entry.draft.spentAt,
          subtotalMinor: entry.draft.subtotalMinor,
          taxMinor: entry.draft.taxMinor,
          discountMinor: entry.draft.discountMinor,
          taxRefundMinor: entry.draft.taxRefundMinor,
          isCash: entry.draft.isCash,
          paidBy:
            entry.draft.paidByUserId !== undefined
              ? entry.draft.paidByUserId
              : undefined,
          splitMode:
            entry.draft.splitMode ??
            (entry.draft.items.length > 0 ? 'itemized' : 'equal'),
          participantIds: entry.draft.participantIds,
          items: entry.draft.items,
          note: entry.draft.note,
          receiptR2Keys: matchedKeys.length > 0 ? matchedKeys : r2Keys,
          status: entry.draft.status ?? 'pending_split',
        };
      });
      onOpenDrafts(
        prefillList,
        prefillList.length > 1 ? '已自動拆分多張收據' : undefined
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '收據辨識發生錯誤');
    } finally {
      setParsingReceipt(false);
    }
  }

  // 2. Bilingual Translation & Voice State
  const [sourceText, setSourceText] = useState('');
  const [transResult, setTransResult] = useState<{
    detectedSourceLang: string;
    translatedText: string;
    pronunciation: string;
    politenessNote: string;
  } | null>(null);
  const [transBusy, setTransBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const [staffCard, setStaffCard] = useState<{
    target: string;
    zh: string;
    speechLang: 'ja-JP' | 'ko-KR' | 'zh-TW';
  } | null>(null);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
    };
  }, []);

  async function handleToggleVoiceRecord() {
    if (transBusy) return;

    // Stop active recording -> triggers onstop upload
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      return;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      onNotify('此瀏覽器不支援麥克風錄音，請使用 Safari 或 Chrome');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recordChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        if (recordTimerRef.current !== null) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        setRecordSeconds(0);
        recorderRef.current = null;

        const chunks = recordChunksRef.current;
        if (chunks.length === 0) return;

        setTransBusy(true);
        try {
          const blob = new Blob(chunks, {
            type: recorder.mimeType || mimeType || 'audio/mp4',
          });
          const audioDataUrl = await blobToDataUrl(blob);
          const res = await fetch(`/api/trips/${trip.id}/ai/translate-audio`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioDataUrl, targetLang: lang }),
          });
          const data = (await res.json()) as {
            detectedSourceLang?: string;
            transcript?: string;
            translatedText?: string;
            pronunciation?: string;
            politenessNote?: string;
            error?: string;
          };
          if (!res.ok || !data.translatedText) {
            throw new Error(data.error || '語音翻譯失敗');
          }
          if (data.transcript) {
            setSourceText(data.transcript);
          }
          setTransResult({
            detectedSourceLang: data.detectedSourceLang ?? 'zh',
            translatedText: data.translatedText,
            pronunciation: data.pronunciation ?? '',
            politenessNote: data.politenessNote ?? '',
          });
        } catch (err) {
          onNotify(err instanceof Error ? err.message : '語音翻譯發生錯誤');
        } finally {
          setTransBusy(false);
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((prev) => {
          if (prev >= 29) {
            recorder.stop();
            return 30;
          }
          return prev + 1;
        });
      }, 1000);
    } catch {
      onNotify('無法開啟麥克風，請確認瀏覽器已允許麥克風權限');
    }
  }

  // Custom phrase form
  const [showAddPhrase, setShowAddPhrase] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newZh, setNewZh] = useState('');
  const [newTarget, setNewTarget] = useState('');
  const [newPhraseNote, setNewPhraseNote] = useState('');
  const [translatingPhrase, setTranslatingPhrase] = useState(false);
  const [savingPhrase, setSavingPhrase] = useState(false);

  async function handleAiTranslateCustomPhrase() {
    const source = (newZh.trim() || newTitle.trim()).trim();
    if (!source || translatingPhrase) return;
    setTranslatingPhrase(true);
    setNewPhraseNote('');
    try {
      const res = await fetch(`/api/trips/${trip.id}/ai/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: source,
          targetLang: lang,
          politeCard: true,
        }),
      });
      const data = (await res.json()) as {
        cardTitle?: string;
        translatedText?: string;
        politenessNote?: string;
        error?: string;
      };
      if (!res.ok || !data.translatedText) {
        throw new Error(data.error || 'AI 翻譯失敗');
      }
      setNewTarget(data.translatedText);
      setNewTitle(
        data.cardTitle?.trim() ||
          source.replace(/[，。！？、,.!?]/g, '').slice(0, 8)
      );
      if (data.politenessNote) {
        setNewPhraseNote(data.politenessNote);
      }
      if (!newZh.trim()) {
        setNewZh(source);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI 翻譯發生錯誤');
    } finally {
      setTranslatingPhrase(false);
    }
  }

  const visiblePhrases = useMemo(() => {
    const builtins = BUILTIN_PHRASES.filter((p) => p.lang === lang);
    const customs = (trip.customPhrases ?? []).filter((p) => p.lang === lang);
    return { builtins, customs };
  }, [lang, trip.customPhrases]);

  async function handleTranslate() {
    if (!sourceText.trim() || transBusy) return;
    setTransBusy(true);
    try {
      const res = await fetch(`/api/trips/${trip.id}/ai/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: sourceText.trim(), targetLang: lang }),
      });
      const data = (await res.json()) as {
        detectedSourceLang?: string;
        translatedText?: string;
        pronunciation?: string;
        politenessNote?: string;
        error?: string;
      };
      if (!res.ok || !data.translatedText) {
        throw new Error(data.error || '翻譯失敗');
      }
      setTransResult({
        detectedSourceLang: data.detectedSourceLang ?? 'zh',
        translatedText: data.translatedText,
        pronunciation: data.pronunciation ?? '',
        politenessNote: data.politenessNote ?? '',
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '翻譯發生錯誤');
    } finally {
      setTransBusy(false);
    }
  }

  async function handleSaveCustomPhrase() {
    if (!newTitle.trim() || !newTarget.trim()) return;
    setSavingPhrase(true);
    try {
      const nextPhrase: CustomPhrase = {
        id: crypto.randomUUID(),
        lang,
        title: newTitle.trim().slice(0, 24),
        zhText: newZh.trim().slice(0, 120),
        targetText: newTarget.trim().slice(0, 160),
      };
      const res = await fetch(`/api/trips/${trip.id}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customPhrases: [...(trip.customPhrases ?? []), nextPhrase],
        }),
      });
      if (res.ok) {
        setNewTitle('');
        setNewZh('');
        setNewTarget('');
        setNewPhraseNote('');
        setShowAddPhrase(false);
        await onTripUpdated();
      }
    } finally {
      setSavingPhrase(false);
    }
  }

  async function handleDeleteCustomPhrase(id: string) {
    const res = await fetch(`/api/trips/${trip.id}/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customPhrases: (trip.customPhrases ?? []).filter((p) => p.id !== id),
      }),
    });
    if (res.ok) await onTripUpdated();
  }

  const textMain = elderFont ? 'text-base' : 'text-sm';
  const langLabel = lang === 'ja' ? '日文' : '韓文';
  const isFreshChat = messages.length === 1 && !chatBusy;
  const hasPhotos = attachedPhotos.length > 0;

  return (
    <div className="flex flex-1 min-h-0 flex-col gap-4">
      {/* Clean 2-Way Sub-mode Switcher + JP/KR Pill */}
      <div className="flex shrink-0 items-center justify-between gap-2 md:justify-start md:gap-3">
        <div
          className="grid flex-1 md:flex-none md:w-80 grid-cols-2 gap-1 rounded-2xl p-1 text-xs font-semibold"
          style={{ background: 'var(--subtle)' }}
        >
          {[
            { id: 'chat', label: '推薦或詢問' },
            { id: 'translate', label: '翻譯字卡' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setSubMode(m.id as typeof subMode)}
              className="rounded-xl py-2 transition"
              style={
                subMode === m.id
                  ? { background: 'var(--card)', color: 'var(--ink)' }
                  : { color: 'var(--muted)' }
              }
            >
              {m.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setLang((l) => (l === 'ja' ? 'ko' : 'ja'))}
          className="shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold"
          style={{
            background: 'var(--card)',
            border: '1px solid var(--border)',
            color: 'var(--brand)',
          }}
        >
          {langLabel}
        </button>
      </div>

      {/* Mode 1: Full-Height Multimodal AI Chat (Fixed Safe Height Above Mobile Bottom Menu Bar) */}
      {subMode === 'chat' && (
        <div
          className="flex h-[calc(100dvh-15.5rem-env(safe-area-inset-bottom))] min-h-[340px] md:h-[calc(100dvh-11.5rem)] md:min-h-0 w-full max-w-4xl 2xl:max-w-5xl md:mx-auto flex-col md:rounded-3xl md:p-6"
          style={{
            background: 'var(--chat-surface)',
            border: 'var(--chat-border)',
          }}
        >
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5" style={{ color: 'var(--muted)' }}>
              <span className="inline-flex items-center gap-1">
                <Lock className="h-3 w-3" style={{ color: 'var(--brand)' }} />
                個人私密 · 不保留紀錄
              </span>
              {destinationList.length > 0 && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                >
                  <MapPin className="h-3 w-3" style={{ color: 'var(--brand)' }} />
                  {destinationList.length <= 2
                    ? destinationList.join(' · ')
                    : `${destinationList[0]} 等 ${destinationList.length} 區`}
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={chatBusy || parsingReceipt}
              onClick={handleNewChat}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-semibold transition"
              style={{
                background: 'var(--card)',
                border: '1px solid var(--border)',
                color: 'var(--ink)',
              }}
            >
              <SquarePen
                className="h-3.5 w-3.5"
                style={{ color: 'var(--brand)' }}
              />
              開新對話
            </button>
          </div>

          <div
            ref={chatScrollRef}
            className={`flex-1 min-h-0 overflow-y-auto pr-1 ${
              isFreshChat
                ? 'flex flex-col justify-center items-center py-4 md:py-10'
                : 'space-y-3.5 pb-4'
            }`}
          >
            {isFreshChat ? (
              <div className="w-full max-w-2xl text-center space-y-5">
                <div
                  className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl"
                  style={{
                    background: 'var(--brand-soft)',
                    color: 'var(--brand)',
                  }}
                >
                  <Sparkles className="h-6 w-6" />
                </div>
                <div className="space-y-2">
                  <p className="text-lg font-bold tracking-tight md:text-2xl">
                    這趟去{lang === 'ko' ? '韓國' : '日本'}，想問什麼或拍什麼？
                  </p>
                  <p
                    className={`${textMain} leading-relaxed`}
                    style={{ color: 'var(--muted)' }}
                  >
                    {messages[0]?.text}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 text-xs">
                  {(hasPhotos ? photoPrompts : generalPrompts.slice(0, 4)).map(
                    (preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={chatBusy}
                        onClick={() => fillPromptIntoComposer(preset)}
                        className="rounded-2xl p-3.5 text-center font-semibold leading-snug transition hover:opacity-90"
                        style={
                          preset.accent
                            ? {
                                background: 'var(--brand-soft)',
                                border: '1px solid var(--brand)',
                                color: 'var(--brand)',
                              }
                            : {
                                background: 'var(--subtle)',
                                border: '1px solid var(--border)',
                                color: 'var(--ink)',
                              }
                        }
                      >
                        {preset.label}
                      </button>
                    )
                  )}
                </div>
              </div>
            ) : (
              <>
                {messages.map((m, idx) => (
                  <div
                    key={idx}
                    className={`flex ${
                      m.role === 'user' ? 'justify-end' : 'justify-start'
                    }`}
                  >
                    <div
                      className={`max-w-[86%] md:max-w-[78%] space-y-2 rounded-2xl px-4 py-3 leading-relaxed ${textMain} ${
                        m.role === 'user'
                          ? 'rounded-br-md text-white'
                          : 'rounded-bl-md'
                      }`}
                      style={
                        m.role === 'user'
                          ? { background: 'var(--brand)' }
                          : {
                              background: 'var(--subtle)',
                              border: '1px solid var(--border)',
                            }
                      }
                    >
                      {m.images && m.images.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {m.images.map((src, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() =>
                                setLightbox({ images: m.images!, index: i })
                              }
                              className="overflow-hidden rounded-xl transition hover:opacity-90"
                            >
                              <img
                                src={src}
                                alt={`附圖 ${i + 1}`}
                                className="h-24 w-20 object-cover"
                              />
                            </button>
                          ))}
                        </div>
                      )}
                      {m.role === 'assistant' ? (
                        <MarkdownMessage text={m.text} />
                      ) : (
                        <div className="whitespace-pre-wrap">{m.text}</div>
                      )}
                    </div>
                  </div>
                ))}
                {(chatBusy || parsingReceipt) && (
                  <div className="flex justify-start">
                    <div className="max-w-[85%]">
                      <AiThinkingIndicator
                        steps={
                          parsingReceipt
                            ? [
                                '正在加密上傳收據照片',
                                'AI 正在辨識收據品項與金額',
                                '核對付款人與分攤對象',
                              ]
                            : [
                                'AI 正在思考整理中',
                                '為大家彙整最實用的重點',
                                '馬上就好，請稍候',
                              ]
                        }
                      />
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Bottom Composer Area: Prompt Chips (Only After Chat Starts) + Unified Photo/Text Composer */}
          <div className="shrink-0 pt-3 space-y-2">
            {/* Concise Prompt Chips Parked Above Composer ONLY once conversation has started */}
            {!isFreshChat && (
              <div className="flex gap-2 overflow-x-auto md:flex-wrap pb-0.5 text-xs">
                {(hasPhotos ? photoPrompts : generalPrompts).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={chatBusy || parsingReceipt}
                    onClick={() => fillPromptIntoComposer(preset)}
                    className="shrink-0 rounded-full px-3.5 py-1.5 transition hover:opacity-90"
                    style={
                      preset.accent
                        ? {
                            background: 'var(--brand-soft)',
                            border: '1px solid var(--brand)',
                            color: 'var(--brand)',
                            fontWeight: 600,
                          }
                        : {
                            background: 'var(--subtle)',
                            border: '1px solid var(--border)',
                            fontWeight: 500,
                          }
                    }
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}

            {/* Persistent Hidden Camera & Gallery Inputs for + Attachment Menu */}
            <input
              ref={chatCameraInputRef}
              type="file"
              accept="image/*"
              {...(isMobile
                ? { capture: 'environment' as const }
                : { multiple: true })}
              onChange={handleAttachPhotos}
              className="hidden"
            />
            <input
              ref={chatGalleryInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleAttachPhotos}
              className="hidden"
            />

            {/* iOS-Style Composer: Standalone Circular + Button on Left + Independent Capsule Pill */}
            <div ref={attachMenuRef} className="relative flex items-end gap-2">
              {attachMenuOpen && (
                <div
                  className="absolute bottom-full left-0 mb-2.5 z-30 w-48 overflow-hidden rounded-2xl p-1.5 shadow-xl backdrop-blur-md"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      chatCameraInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition hover:opacity-80"
                    style={{ color: 'var(--ink)' }}
                  >
                    <Camera
                      className="h-4 w-4 shrink-0"
                      style={{ color: 'var(--brand)' }}
                    />
                    <span>打開相機拍照</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      chatGalleryInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition hover:opacity-80"
                    style={{ color: 'var(--ink)' }}
                  >
                    <Images
                      className="h-4 w-4 shrink-0"
                      style={{ color: 'var(--brand)' }}
                    />
                    <span>從相簿選擇照片</span>
                  </button>
                </div>
              )}

              {/* Standalone Persistent Circular + Button (Never Crowded by Long Text!) */}
              <button
                type="button"
                disabled={
                  chatBusy ||
                  parsingReceipt ||
                  chatRecording ||
                  attachedPhotos.length >= 4
                }
                onClick={() => setAttachMenuOpen((v) => !v)}
                title={
                  attachedPhotos.length >= 4
                    ? '已達 4 張照片上限'
                    : '附加照片或拍照'
                }
                aria-label="附加照片或拍照"
                className="mb-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full shadow-sm transition active:scale-95 disabled:opacity-40"
                style={{
                  background: attachMenuOpen ? 'var(--brand-soft)' : 'var(--subtle)',
                  border: '1px solid var(--border)',
                  color: attachMenuOpen ? 'var(--brand)' : 'var(--ink)',
                }}
              >
                <Plus
                  className={`h-5 w-5 transition-transform duration-200 ${
                    attachMenuOpen ? 'rotate-45' : ''
                  }`}
                  strokeWidth={2.2}
                />
              </button>

              {/* Independent Capsule Input Pill */}
              <div
                className="min-w-0 flex-1 rounded-[26px] shadow-sm overflow-hidden transition"
                style={{
                  background: 'var(--subtle)',
                  border: '1px solid var(--border)',
                }}
              >
                {hasPhotos && (
                  <div
                    className="flex items-center justify-between gap-2 border-b px-3 py-2.5"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center gap-2 overflow-x-auto">
                      {attachedPhotos.map((p, idx) => (
                        <div
                          key={idx}
                          className="relative shrink-0 overflow-hidden rounded-xl"
                          style={{ border: '1px solid var(--border)' }}
                        >
                          <img
                            src={p.dataUrl}
                            alt={`已選照片 ${idx + 1}`}
                            onClick={() =>
                              setLightbox({
                                images: attachedPhotos.map((x) => x.dataUrl),
                                index: idx,
                              })
                            }
                            className="h-14 w-12 cursor-pointer object-cover"
                          />
                          <button
                            type="button"
                            aria-label="移除照片"
                            onClick={() =>
                              setAttachedPhotos((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-white"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      ))}
                      <span
                        className="shrink-0 text-[11px] tabular-nums"
                        style={{ color: 'var(--muted)' }}
                      >
                        {attachedPhotos.length} / 4 張
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={chatBusy || parsingReceipt}
                      onClick={handleParseAttachedReceipt}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold"
                      style={{
                        background: 'var(--pos-soft)',
                        color: 'var(--pos-text)',
                      }}
                    >
                      <Receipt className="h-3.5 w-3.5" />
                      轉成記帳
                    </button>
                  </div>
                )}

                <div className="flex items-end gap-1.5 py-2 pl-4 pr-2">
                  <textarea
                    ref={composerRef}
                    rows={1}
                    value={chatInput}
                    disabled={chatRecording}
                    onFocus={() => onInputFocusChange?.(true)}
                    onBlur={() => onInputFocusChange?.(false)}
                    onChange={(e) => {
                      setChatInput(e.target.value);
                      if (attachMenuOpen) setAttachMenuOpen(false);
                    }}
                    onKeyDown={(e) => {
                      if (
                        e.key === 'Enter' &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        void handleSendChat();
                      }
                    }}
                    placeholder={
                      chatRecording
                        ? '正在聽你說話，再按一次停止即可送出…'
                        : hasPhotos
                          ? '直接送出翻譯菜單或介紹商品，或補充問題…'
                          : '輸入想問的內容…'
                    }
                    className={`min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-1.5 leading-relaxed focus:outline-none ${textMain}`}
                  />

                  {/* Right Side: Frameless Mic (Disappears When Typing -> Blue Send Button) */}
                  <div className="flex shrink-0 items-center gap-1 pb-0.5">
                    {chatRecording ? (
                      <button
                        type="button"
                        onClick={() => void handleToggleChatVoiceRecord()}
                        aria-label="停止錄音並送出"
                        className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-white transition"
                        style={{ background: 'var(--danger)' }}
                      >
                        <Square className="h-3 w-3 fill-current" />
                        <span className="tabular-nums">
                          0:{String(chatRecordSeconds).padStart(2, '0')}
                        </span>
                      </button>
                    ) : chatInput.trim().length > 0 ? (
                      <button
                        type="button"
                        disabled={chatBusy || parsingReceipt}
                        onClick={() => handleSendChat()}
                        aria-label="送出訊息"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-white transition active:scale-95 disabled:opacity-45"
                        style={{ background: 'var(--brand)' }}
                      >
                        <ArrowUp className="h-5 w-5" strokeWidth={2.5} />
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={chatBusy || parsingReceipt}
                          onClick={() => void handleToggleChatVoiceRecord()}
                          title="語音提問"
                          aria-label="語音提問"
                          className="flex h-9 w-9 items-center justify-center rounded-full transition hover:opacity-70 disabled:opacity-40"
                          style={{ color: 'var(--muted)' }}
                        >
                          <Mic className="h-5 w-5" strokeWidth={2} />
                        </button>
                        {hasPhotos && (
                          <button
                            type="button"
                            disabled={chatBusy || parsingReceipt}
                            onClick={() => handleSendChat()}
                            aria-label="送出照片"
                            className="flex h-9 w-9 items-center justify-center rounded-full text-white transition active:scale-95 disabled:opacity-45"
                            style={{ background: 'var(--brand)' }}
                          >
                            <ArrowUp className="h-5 w-5" strokeWidth={2.5} />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mode 2: Refined Unified Bilingual Card & Quick Staff Cards */}
      {subMode === 'translate' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 xl:gap-7 lg:items-start">
          {/* Unified Seamless Bilingual Card */}
          <section
            className="rounded-3xl overflow-hidden lg:col-span-5 xl:col-span-4 lg:sticky lg:top-7"
            style={{
              background: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="p-4 space-y-2.5">
              <div
                className="flex items-center justify-between text-xs"
                style={{ color: 'var(--muted)' }}
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Languages
                    className="h-4 w-4"
                    style={{ color: 'var(--brand)' }}
                  />
                  中文 ⇄ {langLabel}
                </span>
                <span>自動偵測</span>
              </div>

              <textarea
                rows={2}
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                placeholder={`輸入想說的中文或${langLabel}…`}
                className={`w-full resize-none bg-transparent focus:outline-none ${textMain}`}
              />

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={transBusy}
                  onClick={() => void handleToggleVoiceRecord()}
                  className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition disabled:opacity-45"
                  style={
                    recording
                      ? {
                          background: 'var(--danger)',
                          color: '#ffffff',
                        }
                      : {
                          background: 'var(--subtle)',
                          color: 'var(--ink)',
                        }
                  }
                >
                  {recording ? (
                    <>
                      <Square className="h-3.5 w-3.5 fill-current" />
                      <span>
                        錄音中 0:{String(recordSeconds).padStart(2, '0')} · 停止翻譯
                      </span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" style={{ color: 'var(--brand)' }} />
                      <span>語音翻譯</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={transBusy || recording || !sourceText.trim()}
                  onClick={handleTranslate}
                  className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
                  style={{ background: 'var(--brand)' }}
                >
                  {transBusy ? (
                    <AiThinkingIndicator
                      compact
                      steps={['AI 翻譯中…', '潤飾禮貌用語…']}
                    />
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>翻成{langLabel}</span>
                    </>
                  )}
                </button>
              </div>
              {transBusy && (
                <AiThinkingIndicator
                  steps={[
                    `AI 正在翻譯並整理${langLabel}發音…`,
                    '確認自然禮貌語氣中…',
                  ]}
                />
              )}
            </div>

            {transResult && (
              <div
                className="rounded-b-3xl border-t p-4 space-y-2.5"
                style={{
                  borderColor: 'var(--border)',
                  background: 'var(--subtle)',
                }}
              >
                <p className="text-xl font-bold leading-snug">
                  {transResult.translatedText}
                </p>
                {(transResult.pronunciation || transResult.politenessNote) && (
                  <p
                    className="text-xs leading-relaxed"
                    style={{ color: 'var(--muted)' }}
                  >
                    {[transResult.pronunciation, transResult.politenessNote]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      const code = resolveSpeechLang(
                        transResult.detectedSourceLang,
                        lang
                      );
                      if (!speakText(transResult.translatedText, code)) {
                        onNotify('此瀏覽器暫不支援語音朗讀');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                      color: 'var(--ink)',
                    }}
                  >
                    <Volume2
                      className="h-3.5 w-3.5"
                      style={{ color: 'var(--brand)' }}
                    />
                    朗讀
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setStaffCard({
                        target: transResult.translatedText,
                        zh: sourceText.trim(),
                        speechLang: resolveSpeechLang(
                          transResult.detectedSourceLang,
                          lang
                        ),
                      })
                    }
                    aria-label="放大給店員看"
                    className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-white"
                    style={{ background: 'var(--brand)' }}
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    放大給店員看
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Phrase Cards: Clean Chinese Intent Title + Subtle JP/KR Preview */}
          <section className="space-y-2.5 lg:col-span-7 xl:col-span-8">
            <div className="flex items-center justify-between">
              <h3
                className="text-xs font-semibold"
                style={{ color: 'var(--muted)' }}
              >
                {langLabel}快捷字卡 · 點擊全螢幕展示
              </h3>
              <button
                type="button"
                onClick={() => setShowAddPhrase((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold"
                style={{ color: 'var(--brand)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                自訂
              </button>
            </div>

            {showAddPhrase && (
              <div
                className="rounded-2xl p-4 space-y-3"
                style={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold" style={{ color: 'var(--muted)' }}>
                    輸入想對店員說的話 · AI 會自動產生標題與禮貌{langLabel}
                  </p>
                  <textarea
                    rows={2}
                    value={newZh}
                    onChange={(e) => setNewZh(e.target.value)}
                    placeholder="例如：請問這道菜有含牛肉嗎，長輩不吃牛"
                    className="w-full resize-none rounded-xl px-3.5 py-2.5 text-sm focus:outline-none"
                    style={{ background: 'var(--subtle)' }}
                  />
                </div>

                <button
                  type="button"
                  disabled={translatingPhrase || !newZh.trim()}
                  onClick={handleAiTranslateCustomPhrase}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold text-white disabled:opacity-45"
                  style={{ background: 'var(--brand)' }}
                >
                  {translatingPhrase ? (
                    <AiThinkingIndicator
                      compact
                      steps={[
                        `AI 正在產生標題與禮貌${langLabel}…`,
                        '潤飾店員敬語中…',
                      ]}
                    />
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>AI 自動產生標題與禮貌{langLabel}</span>
                    </>
                  )}
                </button>

                {(newTitle || newTarget) && (
                  <div
                    className="rounded-xl p-3 space-y-2"
                    style={{
                      background: 'var(--subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <input
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="自動產生的字卡標題 · 可微調"
                      className="w-full rounded-lg px-2.5 py-1.5 text-sm font-bold focus:outline-none"
                      style={{ background: 'var(--card)' }}
                    />
                    <textarea
                      rows={2}
                      value={newTarget}
                      onChange={(e) => setNewTarget(e.target.value)}
                      placeholder={`自動產生的禮貌${langLabel} · 可微調`}
                      className="w-full resize-none rounded-lg px-2.5 py-1.5 text-sm focus:outline-none"
                      style={{ background: 'var(--card)' }}
                    />
                    {newPhraseNote && (
                      <p className="text-xs" style={{ color: 'var(--muted)' }}>
                        {newPhraseNote}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddPhrase(false);
                      setNewTitle('');
                      setNewZh('');
                      setNewTarget('');
                      setNewPhraseNote('');
                    }}
                    className="px-3 py-1.5 text-xs"
                    style={{ color: 'var(--muted)' }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={
                      savingPhrase || !newTitle.trim() || !newTarget.trim()
                    }
                    onClick={handleSaveCustomPhrase}
                    className="rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-45"
                    style={{ background: 'var(--brand)' }}
                  >
                    {savingPhrase ? '儲存中…' : '加入字卡'}
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
              {visiblePhrases.customs.map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl p-4 space-y-2"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--brand)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setStaffCard({
                        target: p.targetText,
                        zh: p.zhText,
                        speechLang: lang === 'ko' ? 'ko-KR' : 'ja-JP',
                      })
                    }
                    className="w-full text-left space-y-1.5"
                  >
                    <p className={`${textMain} font-bold`}>{p.title}</p>
                    <p
                      className="line-clamp-2 text-xs leading-relaxed"
                      style={{ color: 'var(--muted)' }}
                    >
                      {p.targetText}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteCustomPhrase(p.id)}
                    className="inline-flex items-center gap-1 text-xs"
                    style={{ color: 'var(--danger)' }}
                  >
                    <Trash2 className="h-3 w-3" />
                    移除
                  </button>
                </div>
              ))}

              {visiblePhrases.builtins.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    setStaffCard({
                      target: p.targetText,
                      zh: p.zhText,
                      speechLang: lang === 'ko' ? 'ko-KR' : 'ja-JP',
                    })
                  }
                  className="rounded-2xl p-4 text-left space-y-1.5 transition"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <p className={`${textMain} font-bold`}>{p.title}</p>
                  <p
                    className="line-clamp-2 text-xs leading-relaxed"
                    style={{ color: 'var(--muted)' }}
                  >
                    {p.targetText}
                  </p>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Full-Screen Staff Card Modal (Follows Light/Dark Theme) */}
      {staffCard && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-5"
          onClick={() => setStaffCard(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl p-7 text-center shadow-2xl space-y-5"
            style={{
              background: 'var(--card)',
              color: 'var(--ink)',
              border: '1px solid var(--border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between text-xs"
              style={{ color: 'var(--muted)' }}
            >
              <span>請直接將螢幕轉給店員看</span>
              <button
                type="button"
                onClick={() => setStaffCard(null)}
                className="rounded-full p-1"
                style={{ background: 'var(--subtle)', color: 'var(--muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-3xl font-bold leading-snug">
              {staffCard.target}
            </p>
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => {
                  if (!speakText(staffCard.target, staffCard.speechLang)) {
                    onNotify('此瀏覽器暫不支援語音朗讀');
                  }
                }}
                className="inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-white"
                style={{ background: 'var(--brand)' }}
              >
                <Volume2 className="h-4 w-4" />
                朗讀給店員聽
              </button>
            </div>
            {staffCard.zh && (
              <p
                className="border-t pt-3 text-sm"
                style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}
              >
                {staffCard.zh}
              </p>
            )}
          </div>
        </div>
      )}
      {/* Swipeable Photo Lightbox */}
      {lightbox && (
        <PhotoLightbox
          images={lightbox.images}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
