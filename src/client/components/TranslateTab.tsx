import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  Camera,
  Check,
  Images,
  Languages,
  Lock,
  MapPin,
  Maximize2,
  Mic,
  Minus,
  Plus,
  Receipt,
  RotateCcw,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import {
  buildWaitlistPhrase,
  clampPartySize,
  getBuiltinPhrases,
} from '../data/phrases';
import { detectClientEnv } from '../lib/env-detect';
import {
  compressImageFile,
  type CompressedImageResult,
} from '../lib/image-compress';
import {
  APPLE_EASE,
  APPLE_SPRING,
  RAIL_SPRING,
  TAP_SPRING,
} from '../lib/motion';
import { parseReceiptsToDrafts } from '../lib/receipt-draft';
import {
  blobToDataUrl,
  pickSupportedAudioMimeType,
} from '../lib/speech';
import type {
  CustomPhrase,
  ExpenseDraftPrefill,
  ProposedExpenseEdit,
  TargetLang,
  TripDetail,
} from '../types';
import { AiProviderBadge } from './AiProviderBadge';
import { AiThinkingIndicator } from './AiThinkingIndicator';
import { ConfirmDialog } from './ConfirmDialog';
import { MarkdownMessage } from './MarkdownMessage';
import { PhotoLightbox } from './PhotoLightbox';
import { ServicePausedCard } from './ServicePausedCard';

const CHAT_IDLE_RESET_MS = 15 * 60 * 1000;

type ChatIntent = 'general' | 'menu' | 'product' | 'nearby';

interface Props {
  trip: TripDetail;
  elderFont: boolean;
  memberCount?: number;
  initialSubMode?: 'chat' | 'translate';
  onSubModeChange?: (mode: 'chat' | 'translate') => void;
  onTripUpdated: () => Promise<void>;
  onOpenDrafts: (drafts: ExpenseDraftPrefill[], sourceLabel?: string) => void;
  onNotify: (msg: string) => void;
  onInputFocusChange?: (focused: boolean) => void;
  onGoToAiSettings?: () => void;
  keyboardOpen?: boolean;
  compactNav?: boolean;
  externalAskRequest?: { id: number; prompt: string } | null;
  onExternalAskConsumed?: (id: number) => void;
  onReviewProposedEdit?: (proposal: ProposedExpenseEdit) => void;
  appliedProposalIds?: ReadonlySet<string>;
}

interface ChatMsg {
  role: 'user' | 'assistant';
  text: string;
  images?: string[];
  proposedEdit?: ProposedExpenseEdit;
}

interface ChatErrorState {
  message: string;
  text: string;
  photos: CompressedImageResult[];
  intent: ChatIntent;
  audioDataUrl?: string;
}

type SpeechLangCode = 'ja-JP' | 'ko-KR' | 'en-US' | 'zh-TW';

function resolveDefaultLangFromTrip(trip: TripDetail): TargetLang {
  if (trip.targetLanguage === 'ko') return 'ko';
  if (trip.targetLanguage === 'ja') return 'ja';
  if (trip.targetLanguage === 'en') return 'en';
  const cur = (trip.defaultForeignCurrency || '').trim().toUpperCase();
  if (cur === 'KRW') return 'ko';
  if (cur === 'JPY') return 'ja';
  return 'en';
}

function targetLangToSpeechCode(target: TargetLang): SpeechLangCode {
  if (target === 'ko') return 'ko-KR';
  if (target === 'en') return 'en-US';
  return 'ja-JP';
}

function resolveSpeechLangForTarget(
  detectedSourceLang: string | undefined,
  targetLang: TargetLang
): SpeechLangCode {
  if (
    detectedSourceLang === 'ja' ||
    detectedSourceLang === 'ko' ||
    detectedSourceLang === 'en'
  ) {
    return 'zh-TW';
  }
  return targetLangToSpeechCode(targetLang);
}

function speakCardText(text: string, langCode: SpeechLangCode): boolean {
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

const MENU_PROMPT =
  '請逐項翻譯這份菜單，保留原文、繁體中文與價格，並標出招牌、會辣、生食、含牛肉或適合長輩的餐點。';

const EN_MENU_PROMPT =
  '請逐項翻譯這份英文菜單，保留英文原文、繁體中文與價格，並標出招牌、會辣、生食、含牛肉、過敏原或適合長輩的餐點。';

interface QuickPromptPreset {
  id: string;
  label: string;
  prompt: string;
  intent: ChatIntent;
  accent?: boolean;
  needsPhotoHint?: boolean;
}

function getThinkingSteps(
  parsingReceipt: boolean,
  intent: ChatIntent,
  hasPhotos: boolean,
  hasVoice: boolean
): string[] {
  if (parsingReceipt) {
    return [
      '正在加密上傳收據照片',
      'AI 正在辨識收據品項與金額',
      '核對付款人與分攤對象',
    ];
  }
  if (intent === 'menu') {
    return [
      '正在辨識菜單品項與價格',
      '標註招牌、辣度與長輩友善提醒',
      '整理成好讀的中文菜單',
    ];
  }
  if (intent === 'product') {
    return [
      '正在辨識商品特色與標價',
      '換算台幣並查核檢疫託運規定',
      '彙整評價與優缺點重點',
    ];
  }
  if (intent === 'nearby') {
    return [
      '正在整理附近順路口袋名單',
      '挑選高評價與交通便利的店家',
      '彙整實用推薦重點',
    ];
  }
  if (hasVoice) {
    return ['正在聆聽你的語音提問', 'AI 正在思考整理中', '馬上就好，請稍候'];
  }
  if (hasPhotos) {
    return ['正在檢視你附加的照片', 'AI 正在辨識並整理重點', '馬上就好，請稍候'];
  }
  return ['AI 正在思考整理中', '為大家彙整最實用的重點', '馬上就好，請稍候'];
}

export function TranslateTab({
  trip,
  elderFont,
  memberCount,
  initialSubMode = 'chat',
  onSubModeChange,
  onTripUpdated,
  onOpenDrafts,
  onNotify,
  onInputFocusChange,
  onGoToAiSettings,
  keyboardOpen = false,
  compactNav = true,
  externalAskRequest = null,
  onExternalAskConsumed,
  onReviewProposedEdit,
  appliedProposalIds,
}: Props) {
  const reducedMotion = useReducedMotion();
  const aiAvailable = Boolean(trip.aiStatus?.available);
  const audioSupported = trip.aiStatus?.supportsAudio !== false;
  const localLang = resolveDefaultLangFromTrip(trip);
  const langOptions = useMemo<
    readonly { id: TargetLang; label: string; aria: string }[]
  >(() => {
    if (localLang === 'ja') {
      return [
        { id: 'ja', label: '日文', aria: '切換為日文' },
        { id: 'en', label: '英文', aria: '切換為英文' },
      ];
    }
    if (localLang === 'ko') {
      return [
        { id: 'ko', label: '韓文', aria: '切換為韓文' },
        { id: 'en', label: '英文', aria: '切換為英文' },
      ];
    }
    return [{ id: 'en', label: '英文', aria: '目前語言：英文' }];
  }, [localLang]);
  const [subMode, setSubMode] = useState<'chat' | 'translate'>(initialSubMode);
  const [welcomeOverflows, setWelcomeOverflows] = useState(false);
  const welcomeContentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    onSubModeChange?.(subMode);
  }, [subMode, onSubModeChange]);
  const [lang, setLang] = useState<TargetLang>(localLang);
  const [lightbox, setLightbox] = useState<{
    images: string[];
    index: number;
  } | null>(null);

  // Dynamic group party size for wait-list phrase card (prop -> trip.memberCount -> 2)
  const tripMemberCount = (trip as TripDetail & { memberCount?: number })
    .memberCount;
  const defaultPartySize = clampPartySize(
    typeof memberCount === 'number' && memberCount > 0
      ? memberCount
      : typeof tripMemberCount === 'number' && tripMemberCount > 0
        ? tripMemberCount
        : 2
  );
  const [partySize, setPartySize] = useState(defaultPartySize);

  useEffect(() => {
    setPartySize(defaultPartySize);
  }, [defaultPartySize, trip.id]);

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
  const countryName =
    lang === 'ko' ? '韓國' : lang === 'en' ? '當地' : '日本';
  const headingRegion =
    lang === 'en'
      ? singleDestLabel || destinationList[0] || '當地'
      : countryName;
  const locationContext =
    destinationList.length > 0
      ? lang === 'en'
        ? `「${destinationList.join('、')}」`
        : `${countryName}「${destinationList.join('、')}」`
      : countryName;

  const initialGreeting = useMemo<ChatMsg>(
    () => ({
      role: 'assistant',
      text:
        lang === 'en'
          ? `這趟前往${locationContext}，可拍照翻譯英文菜單與告示、介紹商品與能否帶回${homeCountry}，或詢問點餐、小費與當地禮儀。`
          : `這趟前往${locationContext}，可拍照翻譯菜單、介紹商品與能否帶回${homeCountry}，或找附近咖啡廳與伴手禮。`,
    }),
    [lang, locationContext, homeCountry]
  );
  const initialGreetingRef = useRef(initialGreeting);
  initialGreetingRef.current = initialGreeting;
  const storageKey = `ft_ai_chat_v1_${trip.id}`;

  // 1. Multimodal AI Chat State (Private, 15-min Local Persistence across tab switches)
  const [messages, setMessages] = useState<ChatMsg[]>(() => {
    try {
      const raw = localStorage.getItem(`ft_ai_chat_v1_${trip.id}`);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          messages?: ChatMsg[];
          updatedAt?: number;
        };
        if (
          Array.isArray(parsed.messages) &&
          parsed.messages.length > 1 &&
          typeof parsed.updatedAt === 'number' &&
          Date.now() - parsed.updatedAt < CHAT_IDLE_RESET_MS
        ) {
          return parsed.messages;
        }
      }
    } catch {
      // ignore
    }
    return [initialGreeting];
  });
  const [pendingIntent, setPendingIntent] = useState<ChatIntent>('general');
  const [activeRequestMeta, setActiveRequestMeta] = useState<{
    intent: ChatIntent;
    hasPhotos: boolean;
    hasVoice: boolean;
  }>({ intent: 'general', hasPhotos: false, hasVoice: false });
  const [chatInput, setChatInput] = useState('');
  const [attachedPhotos, setAttachedPhotos] = useState<CompressedImageResult[]>(
    []
  );
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<ChatErrorState | null>(null);
  const [parsingReceipt, setParsingReceipt] = useState(false);
  const [chatRecording, setChatRecording] = useState(false);
  const [chatRecordSeconds, setChatRecordSeconds] = useState(0);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [inspirationOpen, setInspirationOpen] = useState(false);

  const chatAbortRef = useRef<AbortController | null>(null);
  const chatRecorderRef = useRef<MediaRecorder | null>(null);
  const chatRecordChunksRef = useRef<Blob[]>([]);
  const chatRecordTimerRef = useRef<number | null>(null);
  const discardChatRecordRef = useRef(false);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const inspirationRef = useRef<HTMLDivElement | null>(null);
  const chatCameraInputRef = useRef<HTMLInputElement | null>(null);
  const chatGalleryInputRef = useRef<HTMLInputElement | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const isMobile = useMemo(
    () =>
      detectClientEnv().isIos ||
      (typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)),
    []
  );

  useEffect(() => {
    if (!attachMenuOpen && !inspirationOpen) return;
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Node;
      if (
        attachMenuOpen &&
        attachMenuRef.current &&
        !attachMenuRef.current.contains(target)
      ) {
        setAttachMenuOpen(false);
      }
      if (
        inspirationOpen &&
        inspirationRef.current &&
        !inspirationRef.current.contains(target)
      ) {
        setInspirationOpen(false);
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [attachMenuOpen, inspirationOpen]);

  // Sync language automatically when switching trips or updating trip language/currency
  useEffect(() => {
    setLang(localLang);
  }, [trip.id, localLang]);

  // Restore (or reset if expired) chat when switching trips
  useEffect(() => {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setAttachedPhotos([]);
    setChatInput('');
    setPendingIntent('general');
    setChatError(null);
    setInspirationOpen(false);
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          messages?: ChatMsg[];
          updatedAt?: number;
        };
        if (
          Array.isArray(parsed.messages) &&
          parsed.messages.length > 1 &&
          typeof parsed.updatedAt === 'number' &&
          Date.now() - parsed.updatedAt < CHAT_IDLE_RESET_MS
        ) {
          setMessages(parsed.messages);
          lastActivityRef.current = parsed.updatedAt;
          return;
        }
        localStorage.removeItem(storageKey);
      }
    } catch {
      // ignore
    }
    setMessages([initialGreetingRef.current]);
    lastActivityRef.current = Date.now();
  }, [trip.id, storageKey]);

  // Keep fresh-chat welcome greeting aligned when user switches language or destination
  useEffect(() => {
    setMessages((prev) =>
      prev.length === 1 && prev[0]?.role === 'assistant'
        ? [initialGreeting]
        : prev
    );
  }, [initialGreeting]);

  // Persist active chat locally (stripping base64 photos) so tab switches keep context for 15 min
  useEffect(() => {
    try {
      if (messages.length > 1) {
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            messages: messages.map(({ role, text, proposedEdit }) => ({
              role,
              text,
              ...(proposedEdit ? { proposedEdit } : {}),
            })),
            updatedAt: lastActivityRef.current,
          })
        );
      } else {
        localStorage.removeItem(storageKey);
      }
    } catch {
      // ignore quota errors
    }
  }, [messages, storageKey]);

  // Privacy guard: auto-clear private chat after 15 minutes of inactivity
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
        setPendingIntent('general');
        setChatError(null);
        setInspirationOpen(false);
        lastActivityRef.current = Date.now();
        try {
          localStorage.removeItem(storageKey);
        } catch {
          // ignore
        }
      }
    }
    const timer = window.setInterval(maybeResetIfIdle, 30_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') maybeResetIfIdle();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [messages.length, chatBusy, initialGreeting, storageKey]);

  useEffect(() => {
    return () => {
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
      if (chatRecordTimerRef.current !== null) {
        window.clearInterval(chatRecordTimerRef.current);
      }
      if (
        chatRecorderRef.current &&
        chatRecorderRef.current.state !== 'inactive'
      ) {
        discardChatRecordRef.current = true;
        chatRecorderRef.current.stop();
      }
    };
  }, []);

  useLayoutEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    if (!chatInput) {
      el.style.height = '';
      return;
    }
    const prevHeight = el.style.height;
    el.style.height = 'auto';
    const nextHeight =
      el.scrollHeight > 0
        ? `${Math.max(32, Math.min(132, el.scrollHeight))}px`
        : prevHeight;
    el.style.height = nextHeight;
  }, [chatInput, subMode]);

  const generalPrompts = useMemo<QuickPromptPreset[]>(() => {
    if (lang === 'en') {
      return [
        {
          id: 'menu',
          label: '翻譯英文菜單',
          prompt: EN_MENU_PROMPT,
          intent: 'menu',
          accent: true,
          needsPhotoHint: true,
        },
        {
          id: 'product',
          label: '介紹商品・評價與換算',
          prompt: `請介紹這件商品的用途特色、常見評價與優缺點，若照片中有金額請順便換算成新台幣，並說明能否帶回${homeCountry}，包含檢疫與託運規定。`,
          intent: 'product',
          accent: true,
          needsPhotoHint: true,
        },
        {
          id: 'cafe',
          label: singleDestLabel ? `${singleDestLabel}咖啡廳` : '附近咖啡廳',
          prompt:
            '想找附近的咖啡廳或早午餐歇腳，請先問我們目前在哪個車站、商場或街區附近再推薦。',
          intent: 'nearby',
        },
        {
          id: 'tipping',
          label: '小費與點餐禮儀',
          prompt: `請簡明整理${headingRegion}餐廳小費比例、實用英文點餐句型與當地用餐禮儀。`,
          intent: 'general',
        },
        {
          id: 'souvenir',
          label: singleDestLabel ? `${singleDestLabel}伴手禮` : '附近伴手禮',
          prompt: `想買附近的伴手禮，請先問我們目前在哪個車站、商場或街區附近，再推薦適合帶回${homeCountry}的品項。`,
          intent: 'nearby',
        },
        {
          id: 'tax_free',
          label: '退稅與購物須知',
          prompt: `請簡明整理${headingRegion}退稅或免稅門檻、必備證件與機場辦理重點。`,
          intent: 'general',
        },
      ];
    }
    return [
      {
        id: 'menu',
        label: '翻譯菜單',
        prompt: MENU_PROMPT,
        intent: 'menu',
        accent: true,
        needsPhotoHint: true,
      },
      {
        id: 'product',
        label: '介紹商品・評價與換算',
        prompt: `請介紹這件商品的用途特色、常見評價與優缺點，若照片中有金額請順便換算成新台幣，並說明能否帶回${homeCountry}，包含檢疫與託運規定。`,
        intent: 'product',
        accent: true,
        needsPhotoHint: true,
      },
      {
        id: 'cafe',
        label: singleDestLabel ? `${singleDestLabel}咖啡廳` : '附近咖啡廳',
        prompt:
          '想找附近的咖啡廳歇腳，請先問我們目前在哪個車站、百貨公司或街道附近再推薦。',
        intent: 'nearby',
      },
      {
        id: 'souvenir',
        label: singleDestLabel ? `${singleDestLabel}伴手禮` : '附近伴手禮',
        prompt: `想買附近的伴手禮，請先問我們目前在哪個車站、百貨公司或街道附近，再推薦適合帶回${homeCountry}的品項。`,
        intent: 'nearby',
      },
      {
        id: 'restaurant',
        label: '長輩友善餐廳',
        prompt:
          '想找適合多人同行與長輩的附近餐廳，請先問我們目前在哪個車站、百貨或街道附近再推薦。',
        intent: 'nearby',
      },
      {
        id: 'tax_free',
        label: '免稅退稅攻略',
        prompt: `請簡明整理${countryName}免稅退稅門檻、必備證件與包裝規定。`,
        intent: 'general',
      },
      {
        id: 'ledger_edit',
        label: '查帳或修改消費',
        prompt:
          '請幫我列出最近 3 筆消費紀錄，我想確認或修改其中一筆的付款人與分攤對象。',
        intent: 'general',
      },
    ];
  }, [lang, countryName, headingRegion, singleDestLabel, homeCountry]);

  const photoPrompts = useMemo<QuickPromptPreset[]>(() => {
    if (lang === 'en') {
      return [
        {
          id: 'photo_menu',
          label: '翻譯英文菜單',
          prompt: EN_MENU_PROMPT,
          intent: 'menu',
          accent: true,
        },
        {
          id: 'photo_product',
          label: '介紹商品・評價與換算',
          prompt: `請介紹圖片中商品的用途特色、常見評價與優缺點，若照片中有標示價格請順便換算成新台幣，並說明能否合法帶回${homeCountry}及託運注意事項。`,
          intent: 'product',
          accent: true,
        },
        {
          id: 'photo_sign',
          label: '翻譯告示與標牌',
          prompt:
            '請翻譯這張照片中的英文告示、注意事項或交通標示，整理出旅客最需要留意的操作與規則。',
          intent: 'general',
        },
      ];
    }
    return [
      {
        id: 'photo_menu',
        label: '翻譯菜單',
        prompt: MENU_PROMPT,
        intent: 'menu',
        accent: true,
      },
      {
        id: 'photo_product',
        label: '介紹商品・評價與換算',
        prompt: `請介紹圖片中商品的用途特色、常見評價與優缺點，若照片中有標示價格請順便換算成新台幣，並說明能否合法帶回${homeCountry}及託運注意事項。`,
        intent: 'product',
        accent: true,
      },
      {
        id: 'photo_menu_pick',
        label: '招牌與長輩推薦',
        prompt:
          '請從這張菜單挑出招牌菜色，並標出清淡、不辣且適合多人分食的品項。',
        intent: 'menu',
      },
    ];
  }, [lang, homeCountry]);

  function focusComposerAtEnd(expectedLength?: number) {
    const el = composerRef.current;
    if (!el || el.disabled) return;
    if (document.activeElement !== el) {
      el.focus({ preventScroll: true });
    }
    onInputFocusChange?.(true);
    window.requestAnimationFrame(() => {
      if (document.activeElement !== el) return;
      const end = expectedLength ?? el.value.length;
      try {
        el.setSelectionRange(end, end);
      } catch {
        // ignore unsupported input types
      }
    });
  }

  function fillPromptIntoComposer(preset: QuickPromptPreset) {
    setChatInput(preset.prompt);
    setPendingIntent(preset.intent);
    setAttachMenuOpen(false);
    setInspirationOpen(false);
    focusComposerAtEnd(preset.prompt.length);
    if (preset.needsPhotoHint && attachedPhotos.length === 0) {
      onNotify('已帶入提示詞，可點左側＋號拍照或選相簿附圖後送出');
    }
  }

  function scrollChatToBottom() {
    window.requestAnimationFrame(() => {
      const box = chatScrollRef.current;
      if (box) {
        box.scrollTo({
          top: box.scrollHeight,
          behavior: reducedMotion ? 'auto' : 'smooth',
        });
      }
    });
  }

  function handleNewChat() {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setChatBusy(false);
    setMessages([initialGreeting]);
    setChatInput('');
    setAttachedPhotos([]);
    setPendingIntent('general');
    setChatError(null);
    setInspirationOpen(false);
    lastActivityRef.current = Date.now();
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
    onNotify('已開啟全新私密對話');
  }

  function handleStopGeneration() {
    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
    }
  }

  const handledExternalAskIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (!externalAskRequest) return;
    if (handledExternalAskIdRef.current === externalAskRequest.id) return;
    handledExternalAskIdRef.current = externalAskRequest.id;

    setSubMode('chat');
    setAttachedPhotos([]);
    setPendingIntent('general');
    setAttachMenuOpen(false);
    setInspirationOpen(false);
    onExternalAskConsumed?.(externalAskRequest.id);

    const promptText = externalAskRequest.prompt.trim();
    if (!promptText) return;
    if (aiAvailable && !chatBusy && !parsingReceipt) {
      void handleSendChat(promptText);
    } else {
      setChatInput(promptText);
      window.setTimeout(() => focusComposerAtEnd(promptText.length), 80);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalAskRequest, aiAvailable]);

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

  async function handleSendChat(
    presetText?: string,
    audioDataUrl?: string,
    retryOverride?: {
      text: string;
      photos: CompressedImageResult[];
      intent: ChatIntent;
      audioDataUrl?: string;
    }
  ) {
    if (chatBusy || parsingReceipt) return;
    const rawText = (retryOverride?.text ?? presetText ?? chatInput).trim();
    const photosToSend = retryOverride?.photos ?? attachedPhotos;
    const audioToSend = retryOverride?.audioDataUrl ?? audioDataUrl;
    const hasVoice = Boolean(audioToSend);
    if (!rawText && photosToSend.length === 0 && !hasVoice) return;

    const intentToSend = retryOverride?.intent ?? pendingIntent;
    const text =
      rawText ||
      (hasVoice ? '語音提問' : lang === 'en' ? EN_MENU_PROMPT : MENU_PROMPT);
    const prevMessages = messages;
    const nextHistory: ChatMsg[] = [
      ...prevMessages,
      {
        role: 'user',
        text,
        images:
          photosToSend.length > 0
            ? photosToSend.map((p) => p.dataUrl)
            : undefined,
      },
    ];

    const controller = new AbortController();
    chatAbortRef.current = controller;

    setChatError(null);
    setInspirationOpen(false);
    setActiveRequestMeta({
      intent: intentToSend,
      hasPhotos: photosToSend.length > 0,
      hasVoice,
    });
    setMessages(nextHistory);
    setChatInput('');
    setAttachedPhotos([]);
    setPendingIntent('general');
    setChatBusy(true);
    lastActivityRef.current = Date.now();
    scrollChatToBottom();

    try {
      const res = await fetch(`/api/trips/${trip.id}/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          messages: nextHistory.map(({ role, text: msgText }) => ({
            role,
            text: msgText,
          })),
          lang,
          intent: intentToSend,
          ...(photosToSend.length > 0
            ? { images: photosToSend.map((p) => ({ dataUrl: p.dataUrl })) }
            : {}),
          ...(audioToSend ? { audioDataUrl: audioToSend } : {}),
        }),
      });
      const data = (await res.json()) as {
        reply?: string;
        error?: string;
        proposedEdit?: ProposedExpenseEdit;
      };
      if (!res.ok || !data.reply) {
        throw new Error(data.error || 'AI 暫時無法回應，請稍後再試');
      }
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.reply!,
          ...(data.proposedEdit ? { proposedEdit: data.proposedEdit } : {}),
        },
      ]);
      scrollChatToBottom();
      if (data.proposedEdit && onReviewProposedEdit) {
        onReviewProposedEdit(data.proposedEdit);
      }
    } catch (err) {
      // Restore unsent user input/photos and roll back optimistic user turn
      const isAborted =
        (err instanceof DOMException && err.name === 'AbortError') ||
        controller.signal.aborted;
      setMessages(prevMessages);
      if (rawText) {
        setChatInput(rawText);
      }
      if (photosToSend.length > 0) {
        setAttachedPhotos(photosToSend);
      }
      setPendingIntent(intentToSend);

      if (isAborted) {
        onNotify('已停止生成，已保留剛剛的內容');
      } else {
        setChatError({
          message:
            err instanceof Error ? err.message : '連線失敗，請稍後再試',
          text: rawText,
          photos: photosToSend,
          intent: intentToSend,
          audioDataUrl: audioToSend,
        });
        scrollChatToBottom();
      }
    } finally {
      if (chatAbortRef.current === controller) {
        chatAbortRef.current = null;
      }
      setChatBusy(false);
    }
  }

  function cancelChatVoiceRecord() {
    discardChatRecordRef.current = true;
    if (chatRecordTimerRef.current !== null) {
      window.clearInterval(chatRecordTimerRef.current);
      chatRecordTimerRef.current = null;
    }
    if (
      chatRecorderRef.current &&
      chatRecorderRef.current.state !== 'inactive'
    ) {
      chatRecorderRef.current.stop();
    } else {
      setChatRecording(false);
      setChatRecordSeconds(0);
    }
  }

  async function handleToggleChatVoiceRecord() {
    if (chatBusy || parsingReceipt) return;

    if (chatRecording && chatRecorderRef.current) {
      discardChatRecordRef.current = false;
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

      discardChatRecordRef.current = false;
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

        if (
          discardChatRecordRef.current ||
          chatRecordChunksRef.current.length === 0
        ) {
          return;
        }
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
            discardChatRecordRef.current = false;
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
    scrollChatToBottom();
    try {
      const { drafts, singleMismatch } = await parseReceiptsToDrafts(
        trip.id,
        attachedPhotos,
        chatInput
      );
      setAttachedPhotos([]);
      setChatInput('');
      if (singleMismatch) {
        onNotify(
          `收據金額有 ${singleMismatch.mismatchMinor} 差額，已帶入草稿供確認`
        );
      }
      onOpenDrafts(
        drafts,
        drafts.length > 1 ? '已自動拆分多張收據' : undefined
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
  const discardTranslateRecordRef = useRef(false);
  const [staffCard, setStaffCard] = useState<{
    target: string;
    zh: string;
    speechLang: SpeechLangCode;
    dynamicPartySize?: boolean;
    lang?: TargetLang;
  } | null>(null);

  useEffect(() => {
    if (!staffCard) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setStaffCard(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [staffCard]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        discardTranslateRecordRef.current = true;
        recorderRef.current.stop();
      }
    };
  }, []);

  function cancelTranslateVoiceRecord() {
    discardTranslateRecordRef.current = true;
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      setRecording(false);
      setRecordSeconds(0);
    }
  }

  async function handleToggleVoiceRecord() {
    if (transBusy) return;

    if (recording && recorderRef.current) {
      discardTranslateRecordRef.current = false;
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

      discardTranslateRecordRef.current = false;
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
        if (discardTranslateRecordRef.current || chunks.length === 0) return;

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
            discardTranslateRecordRef.current = false;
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

  // Custom phrase form & deletion guard
  const [showAddPhrase, setShowAddPhrase] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newZh, setNewZh] = useState('');
  const [newTarget, setNewTarget] = useState('');
  const [newPhraseNote, setNewPhraseNote] = useState('');
  const [translatingPhrase, setTranslatingPhrase] = useState(false);
  const [savingPhrase, setSavingPhrase] = useState(false);
  const [pendingDeletePhrase, setPendingDeletePhrase] =
    useState<CustomPhrase | null>(null);
  const [deletingPhrase, setDeletingPhrase] = useState(false);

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
    const builtins = getBuiltinPhrases(partySize).filter(
      (p) => p.lang === lang
    );
    const customs = (trip.customPhrases ?? []).filter((p) => p.lang === lang);
    return { builtins, customs };
  }, [lang, partySize, trip.customPhrases]);

  function adjustStaffPartySize(delta: number) {
    const next = clampPartySize(partySize + delta);
    setPartySize(next);
    setStaffCard((prev) => {
      if (!prev?.dynamicPartySize) return prev;
      const cardLang = prev.lang ?? lang;
      const updated = buildWaitlistPhrase(cardLang, next);
      return {
        ...prev,
        target: updated.targetText,
        zh: updated.zhText,
      };
    });
  }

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
    if (!newTitle.trim() || !newTarget.trim() || savingPhrase) return;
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
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(data.error || '新增自訂字卡失敗，請稍後再試');
      }
      setNewTitle('');
      setNewZh('');
      setNewTarget('');
      setNewPhraseNote('');
      setShowAddPhrase(false);
      await onTripUpdated();
      onNotify('已加入自訂字卡');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '新增自訂字卡失敗');
    } finally {
      setSavingPhrase(false);
    }
  }

  async function confirmDeleteCustomPhrase() {
    if (!pendingDeletePhrase || deletingPhrase) return;
    setDeletingPhrase(true);
    try {
      const res = await fetch(`/api/trips/${trip.id}/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customPhrases: (trip.customPhrases ?? []).filter(
            (p) => p.id !== pendingDeletePhrase.id
          ),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(data.error || '移除自訂字卡失敗，請稍後再試');
      }
      setPendingDeletePhrase(null);
      await onTripUpdated();
      onNotify('已移除自訂字卡');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '移除自訂字卡失敗');
    } finally {
      setDeletingPhrase(false);
    }
  }

  const textMain = elderFont ? 'text-base' : 'text-sm';
  const activeLang: TargetLang = langOptions.some((opt) => opt.id === lang)
    ? lang
    : localLang;
  const langLabel =
    activeLang === 'ko' ? '韓文' : activeLang === 'en' ? '英文' : '日文';
  const isFreshChat =
    messages.length === 1 && !chatBusy && !parsingReceipt && !chatError;
  const hasPhotos = attachedPhotos.length > 0;
  const lockFreshWelcomeScroll =
    subMode === 'chat' &&
    (!aiAvailable || (isFreshChat && !hasPhotos)) &&
    !welcomeOverflows;

  // Measure fresh welcome stage vs scrollport so normal phones/tablets/laptops lock vertical
  // pull-down completely on entry, while ultra-short/300%-zoom viewports still scroll safely.
  useLayoutEffect(() => {
    if (subMode !== 'chat' || (aiAvailable && (!isFreshChat || hasPhotos))) {
      setWelcomeOverflows(false);
      return;
    }
    const scroller = chatScrollRef.current;
    const inner = welcomeContentRef.current;
    if (!scroller || !inner) {
      setWelcomeOverflows(false);
      return;
    }
    const checkOverflow = () => {
      const needed = inner.offsetHeight;
      const composerReserve = hasPhotos ? 132 : 58;
      const available = Math.max(0, scroller.clientHeight - composerReserve);
      const next = available > 0 && needed > available - 2;
      setWelcomeOverflows((prev) => (prev === next ? prev : next));
    };
    checkOverflow();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(checkOverflow);
    ro.observe(scroller);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [subMode, aiAvailable, isFreshChat, hasPhotos, activeLang, elderFont]);

  return (
    <div className="flex flex-1 min-h-0 flex-col gap-2">
      {/* Crisp Apple Unified 34px Top Bar: Aligned pixel-for-pixel with active stage width (kairos-chat-container in Chat mode on Laptop/Desktop) */}
      <div
        className={`flex shrink-0 items-center justify-between gap-1.5 sm:gap-2 ${
          !compactNav && subMode === 'chat'
            ? 'kairos-chat-container mx-auto w-full'
            : 'w-full'
        }`}
      >
        {/* 2-Segment Control: 對話 | 翻譯字卡 */}
        <div
          role="tablist"
          aria-label="助手功能切換"
          className="inline-flex h-[34px] min-w-0 items-center rounded-full p-[3px]"
          style={{
            background: 'var(--subtle)',
            border: '1px solid var(--border)',
          }}
        >
          {(
            [
              { id: 'chat', label: '對話' },
              { id: 'translate', label: '翻譯字卡' },
            ] as const
          ).map((seg) => {
            const active = subMode === seg.id;
            return (
              <button
                key={seg.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubMode(seg.id)}
                className="relative h-7 rounded-full px-2 min-[375px]:px-2.5 sm:px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                style={{ color: active ? 'var(--ink)' : 'var(--muted)' }}
              >
                {active && (
                  <motion.span
                    layoutId="translate-submode-pill"
                    transition={
                      reducedMotion ? { duration: 0.01 } : RAIL_SPRING
                    }
                    className="absolute inset-0 rounded-full shadow-sm"
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--border)',
                    }}
                  />
                )}
                <span className="relative z-10">{seg.label}</span>
              </button>
            );
          })}
        </div>

        {/* Right Actions: Local Language | English Switcher + New Chat */}
        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          {langOptions.length > 1 ? (
            <div
              role="group"
              aria-label="語言切換"
              className="inline-flex h-[34px] items-center rounded-full p-[3px]"
              style={{
                background: 'var(--subtle)',
                border: '1px solid var(--border)',
              }}
            >
              {langOptions.map((item) => {
                const active = activeLang === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    aria-label={item.aria}
                    onClick={() => setLang(item.id)}
                    className="relative h-7 rounded-full px-2.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                    style={{
                      color: active
                        ? 'var(--brand-text, var(--brand))'
                        : 'var(--muted)',
                    }}
                  >
                    {active && (
                      <motion.span
                        layoutId="translate-lang-pill"
                        transition={
                          reducedMotion ? { duration: 0.01 } : RAIL_SPRING
                        }
                        className="absolute inset-0 rounded-full shadow-sm"
                        style={{
                          background: 'var(--card)',
                          border: '1px solid var(--border)',
                        }}
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <span
              aria-label={langOptions[0]?.aria ?? '目前語言：英文'}
              className="inline-flex h-[34px] items-center rounded-full px-3 text-xs font-semibold whitespace-nowrap"
              style={{
                background: 'var(--subtle)',
                border: '1px solid var(--border)',
                color: 'var(--brand-text, var(--brand))',
              }}
            >
              {langOptions[0]?.label ?? '英文'}
            </span>
          )}

          <AnimatePresence initial={false}>
            {subMode === 'chat' && (
              <motion.div
                key="new-chat-btn"
                initial={{ opacity: 0, scale: 0.92, width: 0 }}
                animate={{ opacity: 1, scale: 1, width: 'auto' }}
                exit={{ opacity: 0, scale: 0.92, width: 0 }}
                transition={{
                  duration: reducedMotion ? 0.01 : 0.16,
                  ease: APPLE_EASE,
                }}
                className="-m-1.5 p-1.5 overflow-hidden"
              >
                <button
                  type="button"
                  disabled={chatBusy || parsingReceipt}
                  onClick={handleNewChat}
                  title="開新對話"
                  aria-label="開新對話"
                  className="relative inline-flex h-[34px] w-[34px] items-center justify-center gap-1.5 rounded-full text-xs font-semibold transition active:scale-95 motion-reduce:transition-none disabled:opacity-45 cursor-pointer sm:w-auto sm:px-3 before:content-[''] before:absolute before:-inset-1.5"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                    color: 'var(--ink)',
                  }}
                >
                  <SquarePen
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--brand-text, var(--brand))' }}
                  />
                  <span className="hidden sm:inline">新對話</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="relative flex flex-1 min-h-0 flex-col">
        <AnimatePresence mode="popLayout" initial={false}>
          {/* Mode 1: Full-Height Multimodal AI Chat */}
          {subMode === 'chat' && (
            <motion.div
              key="ai-chat"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -8 }}
              animate={reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -8 }}
              transition={{
                duration: reducedMotion ? 0.01 : 0.16,
                ease: APPLE_EASE,
              }}
              className={`kairos-chat-container flex flex-1 min-h-0 flex-col ${
                compactNav
                  ? 'mx-auto'
                  : 'mx-auto overflow-hidden rounded-3xl px-5 py-3.5 lg:p-5 2xl:p-6'
              }`}
              style={{
                background: 'var(--chat-surface)',
                border: 'var(--chat-border)',
                isolation: 'auto',
              }}
            >
              {/* Subtle Privacy + Destination + AI Provider Bar */}
              <div
                className="mb-1 flex shrink-0 items-center justify-between gap-1.5 text-[11px]"
                style={{ color: 'var(--muted)' }}
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                  <span className="inline-flex min-w-0 items-center gap-1 truncate">
                    <Lock
                      className="h-3 w-3 shrink-0"
                      style={{ color: 'var(--brand-text, var(--brand))' }}
                    />
                    <span className="truncate">
                      個人私密 · 閒置 15 分鐘自動清除
                    </span>
                  </span>
                  {destinationList.length > 0 && (
                    <span
                      className="hidden min-[360px]:inline-flex min-w-0 max-w-[9.5rem] sm:max-w-none shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                      style={{
                        background: 'var(--subtle)',
                        color: 'var(--muted)',
                      }}
                    >
                      <MapPin
                        className="h-3 w-3 shrink-0"
                        style={{ color: 'var(--brand-text, var(--brand))' }}
                      />
                      <span className="truncate">
                        {destinationList.length <= 2
                          ? destinationList.join('、')
                          : `${destinationList[0]} 等 ${destinationList.length} 區`}
                      </span>
                    </span>
                  )}
                </div>
                <AiProviderBadge aiStatus={trip.aiStatus} />
              </div>

              {/* Unified Stage Box: Chat Scrollport extends down to the bottom edge of 對話框,
                  with progressive fade + blur from above 靈感 down to 100% hidden under 對話框 */}
              <div className="relative flex flex-1 min-h-0 flex-col">
              <div
                ref={chatScrollRef}
                className={`${
                  compactNav
                    ? '-mx-4 sm:-mx-6 md:-mx-8 px-4 sm:px-6 md:px-8'
                    : '-mx-5 px-5'
                } flex-1 min-h-0 bg-transparent ${
                  lockFreshWelcomeScroll
                    ? 'overflow-y-hidden overscroll-none'
                    : 'overflow-y-auto overscroll-contain'
                } ${
                  !aiAvailable || isFreshChat
                    ? `flex flex-col items-center pt-1 ${
                        hasPhotos ? 'pb-36' : 'pb-14'
                      }`
                    : `space-y-3 pt-1 ${
                        hasPhotos ? 'pb-[12.5rem]' : 'pb-[7.5rem]'
                      }`
                }`}
              >
                {!aiAvailable ? (
                  <div
                    ref={welcomeContentRef}
                    className="my-auto w-full max-w-md py-1"
                  >
                    <ServicePausedCard
                      kind="ai_unavailable"
                      actionLabel={
                        onGoToAiSettings ? '前往設定個人 AI 金鑰' : undefined
                      }
                      onAction={onGoToAiSettings}
                    />
                  </div>
                ) : isFreshChat ? (
                  <motion.div
                    ref={welcomeContentRef}
                    key={`welcome-${activeLang}`}
                    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                    animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.16,
                      ease: APPLE_EASE,
                    }}
                    className="my-auto w-full max-w-2xl 2xl:max-w-4xl min-[2400px]:max-w-5xl py-1 text-center space-y-2.5 sm:space-y-3.5 [@media(max-height:740px)]:space-y-2"
                  >
                    <div
                      className="mx-auto flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-2xl [@media(max-height:700px)]:hidden"
                      style={{
                        background: 'var(--brand-soft)',
                        color: 'var(--brand-text, var(--brand))',
                      }}
                    >
                      <Sparkles className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-base sm:text-lg font-bold tracking-tight md:text-xl lg:text-2xl [@media(max-height:640px)]:text-[15px]">
                        這趟去{headingRegion}，想問什麼或拍什麼？
                      </p>
                      <p
                        className={`${textMain} leading-snug line-clamp-3 [@media(max-height:580px)]:hidden`}
                        style={{ color: 'var(--muted)' }}
                      >
                        {messages[0]?.text}
                      </p>
                    </div>
                    <div
                      className={`grid gap-2 sm:gap-2.5 ${
                        hasPhotos
                          ? 'grid-cols-2 sm:grid-cols-3'
                          : 'grid-cols-2 sm:grid-cols-4'
                      }`}
                    >
                      {(hasPhotos
                        ? photoPrompts
                        : generalPrompts.slice(0, 4)
                      ).map((preset) => {
                        const PresetIcon =
                          preset.intent === 'menu'
                            ? Languages
                            : preset.intent === 'product'
                              ? Camera
                              : preset.intent === 'nearby'
                                ? MapPin
                                : Sparkles;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            data-keep-composer-focus="true"
                            disabled={chatBusy || !aiAvailable}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => fillPromptIntoComposer(preset)}
                            className={`group relative flex min-h-[60px] sm:min-h-[72px] [@media(max-height:740px)]:min-h-[54px] flex-col items-start justify-between gap-1.5 rounded-2xl p-2.5 sm:p-3 [@media(max-height:740px)]:py-2 text-left font-semibold leading-snug transition-all duration-150 hover:-translate-y-0.5 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100 disabled:opacity-45 cursor-pointer ${
                              elderFont ? 'text-sm' : 'text-xs'
                            }`}
                            style={
                              preset.accent
                                ? {
                                    background:
                                      'linear-gradient(145deg, color-mix(in srgb, var(--brand) 22%, var(--card)) 0%, color-mix(in srgb, var(--brand-soft) 100%, var(--card)) 52%, color-mix(in srgb, var(--brand) 14%, var(--card)) 100%)',
                                    border:
                                      '1px solid color-mix(in srgb, var(--brand) 38%, var(--border))',
                                    color: 'var(--brand-text, var(--brand))',
                                    boxShadow:
                                      '0 8px 20px -10px color-mix(in srgb, var(--brand) 42%, transparent), 0 1px 2px rgba(15, 23, 42, 0.06), inset 0 1px 0 var(--glass-highlight)',
                                  }
                                : {
                                    background:
                                      'linear-gradient(145deg, color-mix(in srgb, var(--brand-soft) 95%, var(--card)), color-mix(in srgb, var(--card) 92%, var(--brand-soft)))',
                                    border:
                                      '1px solid color-mix(in srgb, var(--brand) 22%, var(--border))',
                                    color: 'var(--ink)',
                                    boxShadow:
                                      '0 6px 16px -10px color-mix(in srgb, var(--brand) 26%, transparent), 0 1px 2px rgba(15, 23, 42, 0.05), inset 0 1px 0 var(--glass-highlight)',
                                  }
                            }
                          >
                            <span className="flex w-full items-center justify-between gap-1.5">
                              <span
                                className="flex h-5 w-5 shrink-0 items-center justify-start bg-transparent"
                                style={{
                                  color: 'var(--brand-text, var(--brand))',
                                }}
                              >
                                <PresetIcon className="h-4 w-4" />
                              </span>
                              <Sparkles
                                aria-hidden="true"
                                className="h-3 w-3 shrink-0 transition-opacity group-hover:opacity-100"
                                style={{
                                  color: 'var(--brand-text, var(--brand))',
                                  opacity: preset.accent ? 0.85 : 0.45,
                                }}
                              />
                            </span>
                            <span className="w-full tracking-tight">
                              {preset.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <p
                      className="text-[11px] leading-tight [@media(max-height:580px)]:hidden"
                      style={{ color: 'var(--muted)' }}
                    >
                      AI 回覆僅供參考，檢疫與過敏資訊請以現場為準
                    </p>
                  </motion.div>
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
                          className={`max-w-[86%] md:max-w-[78%] 2xl:max-w-[70%] space-y-2 rounded-2xl px-4 py-3 leading-relaxed ${textMain} ${
                            m.role === 'user'
                              ? 'rounded-br-md text-white'
                              : 'rounded-bl-md'
                          }`}
                          style={
                            m.role === 'user'
                              ? { background: 'var(--brand-fill, var(--brand))' }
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
                                  aria-label={`放大檢視附圖 ${i + 1}`}
                                  onClick={() =>
                                    setLightbox({ images: m.images!, index: i })
                                  }
                                  className="overflow-hidden rounded-xl transition hover:opacity-90 cursor-pointer"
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
                          {m.role === 'assistant' && m.proposedEdit && (() => {
                            const proposal = m.proposedEdit;
                            const isApplied = Boolean(
                              appliedProposalIds?.has(proposal.proposalId)
                            );
                            return (
                              <div
                                className="mt-2 rounded-xl p-2.5 space-y-2 text-xs"
                                style={{
                                  background: 'var(--card)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="font-bold truncate">
                                      {proposal.after.title}
                                    </p>
                                    <p
                                      className="text-[11px] truncate"
                                      style={{ color: 'var(--muted)' }}
                                    >
                                      {proposal.summary}
                                    </p>
                                  </div>
                                  <span
                                    className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold"
                                    style={
                                      isApplied
                                        ? {
                                            background: 'var(--pos-soft, var(--brand-soft))',
                                            color: 'var(--pos-fill, var(--brand-text))',
                                          }
                                        : {
                                            background: 'var(--brand-soft)',
                                            color: 'var(--brand-text)',
                                          }
                                    }
                                  >
                                    {isApplied ? (
                                      <>
                                        <Check className="h-3 w-3" />
                                        <span>已套用修改</span>
                                      </>
                                    ) : (
                                      <span>待確認修改</span>
                                    )}
                                  </span>
                                </div>
                                {!isApplied && onReviewProposedEdit && (
                                  <button
                                    type="button"
                                    onClick={() => onReviewProposedEdit(proposal)}
                                    className="btn-soft-brand inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition active:scale-[0.99] cursor-pointer"
                                  >
                                    <span>檢視修改前後並確認</span>
                                    <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                                  </button>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      </div>
                    ))}

                    {/* Error Bubble Preserving User Input + 1-Tap Retry */}
                    {chatError && !chatBusy && (
                      <div className="flex justify-start">
                        <div
                          role="alert"
                          className="max-w-[88%] md:max-w-[78%] rounded-2xl rounded-bl-md px-3.5 py-2.5 space-y-2 text-xs"
                          style={{
                            background: 'var(--danger-soft)',
                            border: '1px solid var(--danger)',
                            color: 'var(--danger)',
                          }}
                        >
                          <div className="flex items-start gap-2">
                            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                            <div className="min-w-0 flex-1 space-y-1">
                              <p className="font-semibold leading-snug">
                                {chatError.message}
                              </p>
                              <p
                                className="text-[11px] leading-snug"
                                style={{ color: 'var(--muted)' }}
                              >
                                {chatError.audioDataUrl &&
                                !chatError.text &&
                                chatError.photos.length === 0
                                  ? '你的語音提問已保留，可直接點重試。'
                                  : `你的內容${
                                      chatError.photos.length > 0
                                        ? `與 ${chatError.photos.length} 張照片`
                                        : ''
                                    }已保留在輸入框中，可直接重試或修改。`}
                              </p>
                            </div>
                            <button
                              type="button"
                              aria-label="關閉錯誤提示"
                              onClick={() => setChatError(null)}
                              className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-2"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                void handleSendChat(undefined, undefined, {
                                  text: chatError.text,
                                  photos: chatError.photos,
                                  intent: chatError.intent,
                                  audioDataUrl: chatError.audioDataUrl,
                                })
                              }
                              className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                              style={{
                                background: 'var(--card)',
                                color: 'var(--ink)',
                                border: '1px solid var(--border)',
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>重試</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {(chatBusy || parsingReceipt) && (
                      <motion.div
                        initial={
                          reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6 }
                        }
                        animate={
                          reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }
                        }
                        transition={{
                          duration: reducedMotion ? 0.01 : 0.18,
                          ease: APPLE_EASE,
                        }}
                        className="flex items-center justify-start overflow-visible"
                      >
                        <AiThinkingIndicator
                          align="left"
                          steps={getThinkingSteps(
                            parsingReceipt,
                            activeRequestMeta.intent,
                            activeRequestMeta.hasPhotos,
                            activeRequestMeta.hasVoice
                          )}
                        />
                      </motion.div>
                    )}
                  </>
                )}
              </div>

              {/* Bottom Composer Overlay: Progressive blur + fade from above 靈感 down to 100% hidden at bottom of 對話框 */}
              <div
                className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col gap-1.5 ${
                  !isFreshChat && aiAvailable ? 'pt-9' : 'pt-2'
                }`}
              >
                <div
                  aria-hidden="true"
                  data-active={!isFreshChat && aiAvailable ? 'true' : 'false'}
                  className="chat-composer-fade-blur"
                />
                {!isFreshChat && aiAvailable && (
                  <div
                    ref={inspirationRef}
                    className="relative z-10 flex items-center"
                  >
                    <button
                      type="button"
                      data-keep-composer-focus="true"
                      aria-expanded={inspirationOpen}
                      disabled={chatBusy || parsingReceipt}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setInspirationOpen((v) => !v)}
                      className="pointer-events-auto relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition active:scale-95 motion-reduce:transition-none disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                      style={
                        inspirationOpen
                          ? {
                              background: 'var(--brand-soft)',
                              color: 'var(--brand-text, var(--brand))',
                              border:
                                '1px solid var(--brand-text, var(--brand))',
                            }
                          : {
                              background: 'var(--subtle)',
                              color: 'var(--muted)',
                              border: '1px solid var(--border)',
                            }
                      }
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0" />
                      <span>靈感</span>
                    </button>

                    <AnimatePresence>
                      {inspirationOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: 6, scale: 0.96 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 6, scale: 0.96 }}
                          transition={
                            reducedMotion ? { duration: 0.01 } : APPLE_SPRING
                          }
                          className="apple-popover pointer-events-auto absolute bottom-full left-0 mb-2 z-30 w-full max-w-md origin-bottom-left rounded-2xl p-2.5"
                        >
                          <div className="flex flex-wrap gap-1.5 text-xs">
                            {(hasPhotos ? photoPrompts : generalPrompts).map(
                              (preset) => (
                                <button
                                  key={preset.id}
                                  type="button"
                                  data-keep-composer-focus="true"
                                  disabled={chatBusy || parsingReceipt}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => fillPromptIntoComposer(preset)}
                                  className="relative h-8 rounded-full px-3 transition hover:opacity-90 disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
                                  style={
                                    preset.accent
                                      ? {
                                          background: 'var(--brand-soft)',
                                          border:
                                            '1px solid var(--brand-text, var(--brand))',
                                          color:
                                            'var(--brand-text, var(--brand))',
                                          fontWeight: 600,
                                        }
                                      : {
                                          background: 'var(--card)',
                                          border: '1px solid var(--border)',
                                          color: 'var(--ink)',
                                          fontWeight: 500,
                                        }
                                  }
                                >
                                  {preset.label}
                                </button>
                              )
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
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

                {/* iOS Messages-Style Composer: 36px + Button + 42px Capsule Input Pill */}
                <div
                  ref={attachMenuRef}
                  className="pointer-events-auto relative z-10 flex items-end gap-2"
                >
                  <AnimatePresence>
                    {attachMenuOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: 8, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 6, scale: 0.95 }}
                        transition={
                          reducedMotion ? { duration: 0.01 } : APPLE_SPRING
                        }
                        className="apple-popover absolute bottom-full left-0 mb-2.5 z-30 w-52 origin-bottom-left overflow-hidden rounded-2xl p-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setAttachMenuOpen(false);
                            chatCameraInputRef.current?.click();
                          }}
                          className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          style={{ color: 'var(--ink)' }}
                        >
                          <Camera
                            className="h-4 w-4 shrink-0"
                            style={{ color: 'var(--brand-text, var(--brand))' }}
                          />
                          <span>打開相機拍照</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAttachMenuOpen(false);
                            chatGalleryInputRef.current?.click();
                          }}
                          className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          style={{ color: 'var(--ink)' }}
                        >
                          <Images
                            className="h-4 w-4 shrink-0"
                            style={{ color: 'var(--brand-text, var(--brand))' }}
                          />
                          <span>從相簿選擇照片</span>
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Floating Apple-Style Voice Recording Overlay Pill */}
                  <AnimatePresence>
                    {chatRecording && (
                      <motion.div
                        initial={{ opacity: 0, y: 10, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 8, scale: 0.96 }}
                        transition={
                          reducedMotion ? { duration: 0.01 } : APPLE_SPRING
                        }
                        className="apple-popover absolute inset-x-0 bottom-full mb-2 z-30 flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="relative flex h-2.5 w-2.5 shrink-0">
                            <span
                              className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60"
                              style={{
                                background: 'var(--brand-fill, var(--brand))',
                              }}
                            />
                            <span
                              className="relative inline-flex h-2.5 w-2.5 rounded-full"
                              style={{
                                background: 'var(--brand-fill, var(--brand))',
                              }}
                            />
                          </span>
                          <div
                            className="flex items-center gap-[3px] h-4 shrink-0"
                            aria-hidden="true"
                          >
                            {[0, 140, 260, 180, 90].map((delay, i) => (
                              <span
                                key={i}
                                className="voice-wave-bar h-3.5"
                                style={{
                                  background: 'var(--brand-fill, var(--brand))',
                                  animationDelay: `${delay}ms`,
                                }}
                              />
                            ))}
                          </div>
                          <span
                            className="truncate text-xs font-semibold"
                            style={{ color: 'var(--ink)' }}
                          >
                            正在聆聽…
                          </span>
                          <span
                            className="text-xs font-semibold tabular-nums shrink-0"
                            style={{ color: 'var(--muted)' }}
                          >
                            0:{String(chatRecordSeconds).padStart(2, '0')}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <motion.button
                            type="button"
                            whileTap={reducedMotion ? undefined : TAP_SPRING}
                            onClick={cancelChatVoiceRecord}
                            aria-label="取消錄音"
                            className="relative h-8 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                            style={{
                              background: 'var(--subtle)',
                              color: 'var(--muted)',
                            }}
                          >
                            取消
                          </motion.button>
                          <motion.button
                            type="button"
                            whileTap={reducedMotion ? undefined : TAP_SPRING}
                            onClick={() => void handleToggleChatVoiceRecord()}
                            aria-label="停止錄音並送出"
                            className="btn-soft-brand relative inline-flex h-8 items-center gap-1 rounded-full px-3.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                          >
                            <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.5} />
                            <span>送出</span>
                          </motion.button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Standalone Circular 36px + Button (44px hit target) */}
                  <button
                    type="button"
                    disabled={
                      !aiAvailable ||
                      chatBusy ||
                      parsingReceipt ||
                      chatRecording ||
                      attachedPhotos.length >= 4
                    }
                    onClick={() => setAttachMenuOpen((v) => !v)}
                    title={
                      !aiAvailable
                        ? '請先至個人設定綁定 AI 金鑰'
                        : attachedPhotos.length >= 4
                          ? '已達 4 張照片上限'
                          : '附加照片或拍照'
                    }
                    aria-label="附加照片或拍照"
                    aria-expanded={attachMenuOpen}
                    className="relative mb-[3px] flex h-9 w-9 shrink-0 items-center justify-center rounded-full shadow-sm transition active:scale-95 motion-reduce:transition-none disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-1"
                    style={
                      attachMenuOpen
                        ? {
                            background: 'var(--brand-soft)',
                            border: '1px solid var(--brand)',
                            color: 'var(--brand-text)',
                          }
                        : {
                            background: 'var(--subtle)',
                            border: '1px solid var(--border)',
                            color: 'var(--ink)',
                          }
                    }
                  >
                    <Plus
                      className={`h-[18px] w-[18px] transition-transform duration-200 ${
                        attachMenuOpen ? 'rotate-45' : ''
                      }`}
                      strokeWidth={2.2}
                    />
                  </button>

                  {/* Independent Capsule Input Pill (iOS Messages proportions) */}
                  <div
                    className="min-w-0 flex-1 rounded-[22px] shadow-sm overflow-hidden transition"
                    style={{
                      background: 'var(--subtle)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <AnimatePresence initial={false}>
                      {hasPhotos && (
                        <motion.div
                          key="attached-photos-strip"
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{
                            duration: reducedMotion ? 0.01 : 0.18,
                            ease: APPLE_EASE,
                          }}
                          className="overflow-hidden"
                        >
                          <div
                            className="flex items-center justify-between gap-2 border-b px-3 py-2"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            <div className="flex items-center gap-2 overflow-x-auto py-0.5">
                              {attachedPhotos.map((p, idx) => (
                                <div
                                  key={idx}
                                  className="relative shrink-0 overflow-hidden rounded-xl"
                                  style={{ border: '1px solid var(--border)' }}
                                >
                                  <button
                                    type="button"
                                    aria-label={`放大檢視照片 ${idx + 1}`}
                                    onClick={() =>
                                      setLightbox({
                                        images: attachedPhotos.map(
                                          (x) => x.dataUrl
                                        ),
                                        index: idx,
                                      })
                                    }
                                    className="block cursor-pointer"
                                  >
                                    <img
                                      src={p.dataUrl}
                                      alt={`已選照片 ${idx + 1}`}
                                      className="h-14 w-12 object-cover"
                                    />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`移除第 ${idx + 1} 張照片`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setAttachedPhotos((prev) =>
                                        prev.filter((_, i) => i !== idx)
                                      );
                                    }}
                                    className="before:content-[''] before:absolute before:-inset-2 absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white cursor-pointer"
                                  >
                                    <X className="h-3.5 w-3.5" />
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
                              disabled={
                                chatBusy || parsingReceipt || !aiAvailable
                              }
                              onClick={() => void handleParseAttachedReceipt()}
                              className="btn-soft-pos relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-semibold transition disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                            >
                              <Receipt className="h-3.5 w-3.5" />
                              <span>轉成記帳</span>
                            </button>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <div
                      className="flex min-h-[42px] items-end gap-1.5 py-1 pl-3.5 pr-1.5 cursor-text"
                      onClick={(e) => {
                        if (
                          e.target instanceof Element &&
                          e.target.closest('button, textarea')
                        ) {
                          return;
                        }
                        focusComposerAtEnd();
                      }}
                    >
                      <textarea
                        ref={composerRef}
                        rows={1}
                        aria-label="輸入想問 AI 旅遊助手的內容"
                        value={chatInput}
                        disabled={chatRecording || !aiAvailable}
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
                          !aiAvailable
                            ? '請先點右上角頭像至「個人設定」綁定 AI 金鑰或向親友借用…'
                            : chatRecording
                              ? '語音錄製中…'
                              : hasPhotos
                                ? '直接送出翻譯菜單或介紹商品，或補充問題…'
                                : '輸入想問的內容…'
                        }
                        className={`min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-1.5 leading-snug placeholder:text-[var(--muted)] focus:outline-none disabled:opacity-50 ${
                          elderFont ? 'text-[19.5px]' : 'text-base md:text-sm'
                        }`}
                      />

                      {/* Right Side: Crisp 32px Stop / Mic / Send Buttons (44px hit targets) */}
                      <div className="flex shrink-0 items-center gap-1 pb-[1px]">
                        {chatBusy ? (
                          <motion.button
                            type="button"
                            whileTap={reducedMotion ? undefined : TAP_SPRING}
                            onClick={handleStopGeneration}
                            aria-label="停止生成"
                            title="停止生成"
                            className="relative flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                            style={{
                              background: 'var(--danger-soft)',
                              color: 'var(--danger)',
                            }}
                          >
                            <Square className="h-3 w-3 rounded-[2px] fill-current" />
                          </motion.button>
                        ) : chatRecording ? (
                          <motion.button
                            type="button"
                            whileTap={reducedMotion ? undefined : TAP_SPRING}
                            onClick={() => void handleToggleChatVoiceRecord()}
                            aria-label="停止錄音並送出"
                            title="停止錄音並送出"
                            className="relative flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                            style={{
                              background: 'var(--danger-soft)',
                              color: 'var(--danger)',
                            }}
                          >
                            <Square className="h-3 w-3 rounded-[2px] fill-current" />
                          </motion.button>
                        ) : chatInput.trim().length > 0 ? (
                          <button
                            type="button"
                            disabled={parsingReceipt || !aiAvailable}
                            onClick={() => void handleSendChat()}
                            aria-label="送出訊息"
                            className="btn-soft-brand relative flex h-8 w-8 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                          >
                            <ArrowUp className="h-4 w-4" strokeWidth={2.5} />
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={
                                parsingReceipt ||
                                !aiAvailable ||
                                !audioSupported
                              }
                              onClick={() => void handleToggleChatVoiceRecord()}
                              title={
                                audioSupported
                                  ? '語音提問'
                                  : '目前 AI 供應商不支援語音輸入'
                              }
                              aria-label="語音提問"
                              className="relative flex h-8 w-8 items-center justify-center rounded-full transition hover:opacity-75 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-1.5"
                              style={{ color: 'var(--muted)' }}
                            >
                              <Mic className="h-[18px] w-[18px]" strokeWidth={2} />
                            </button>
                            {hasPhotos && (
                              <button
                                type="button"
                                disabled={parsingReceipt || !aiAvailable}
                                onClick={() => void handleSendChat()}
                                aria-label="送出照片"
                                className="btn-soft-brand relative flex h-8 w-8 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none disabled:opacity-45 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                              >
                                <ArrowUp className="h-4 w-4" strokeWidth={2.5} />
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

              {/* Mobile & Tablet Bottom Menu Bar Clearance Spacer (sits outside & below Stage Box so chat text NEVER extends below 對話框) */}
              {compactNav && (
                <div
                  aria-hidden="true"
                  className={`shrink-0 ${
                    keyboardOpen ? 'h-2' : 'safe-composer-pad'
                  }`}
                />
              )}
            </motion.div>
          )}

          {/* Mode 2: Refined Unified Bilingual Card & Quick Staff Cards */}
          {subMode === 'translate' && (
            <motion.div
              key="ai-translate"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 8 }}
              animate={reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 8 }}
              transition={{
                duration: reducedMotion ? 0.01 : 0.16,
                ease: APPLE_EASE,
              }}
              className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${
                compactNav
                  ? '-mx-4 sm:-mx-6 md:-mx-8 px-4 sm:px-6 md:px-8 safe-main-pad'
                  : 'pb-2'
              }`}
            >
              <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12 xl:gap-6 2xl:gap-9 min-[2400px]:gap-12 lg:items-start">
                {/* Unified Seamless Bilingual Card */}
                <section
                  className="rounded-3xl overflow-visible lg:col-span-5 xl:col-span-4 lg:sticky lg:top-0"
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="relative z-10 p-3.5 space-y-2.5">
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 text-xs"
                      style={{ color: 'var(--muted)' }}
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <Languages
                          className="h-4 w-4"
                          style={{ color: 'var(--brand-text, var(--brand))' }}
                        />
                        <span>中文 ⇄ {langLabel}</span>
                      </span>
                      <AiProviderBadge aiStatus={trip.aiStatus} />
                    </div>

                    {!aiAvailable && (
                      <ServicePausedCard
                        kind="ai_unavailable"
                        compact
                        actionLabel={
                          onGoToAiSettings ? '前往設定 AI' : undefined
                        }
                        onAction={onGoToAiSettings}
                      />
                    )}

                    <div
                      className="relative flex items-start gap-1 rounded-2xl p-3"
                      style={{
                        background: 'var(--subtle)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <textarea
                        rows={2}
                        aria-label={`輸入要雙向翻譯的中文或${langLabel}`}
                        value={sourceText}
                        disabled={!aiAvailable || recording}
                        onChange={(e) => setSourceText(e.target.value)}
                        placeholder={`輸入想說的中文或${langLabel}…`}
                        className={`min-w-0 flex-1 resize-none bg-transparent placeholder:text-[var(--muted)] focus:outline-none disabled:opacity-50 ${
                          elderFont ? 'text-[19.5px]' : 'text-base md:text-sm'
                        }`}
                      />
                      {sourceText.length > 0 && !recording && (
                        <button
                          type="button"
                          aria-label="清除輸入內容"
                          onClick={() => {
                            setSourceText('');
                            setTransResult(null);
                          }}
                          className="relative -mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:opacity-75 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                          style={{ color: 'var(--muted)' }}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    <AnimatePresence mode="popLayout" initial={false}>
                      {recording ? (
                        <motion.div
                          key="trans-rec"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{
                            duration: reducedMotion ? 0.01 : 0.16,
                            ease: APPLE_EASE,
                          }}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3 py-1.5"
                          style={{
                            background: 'var(--subtle)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="relative flex h-2.5 w-2.5 shrink-0">
                              <span
                                className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60"
                                style={{
                                  background: 'var(--brand-fill, var(--brand))',
                                }}
                              />
                              <span
                                className="relative inline-flex h-2.5 w-2.5 rounded-full"
                                style={{
                                  background: 'var(--brand-fill, var(--brand))',
                                }}
                              />
                            </span>
                            <span
                              className="text-xs font-semibold tabular-nums"
                              style={{ color: 'var(--ink)' }}
                            >
                              錄音中 0:{String(recordSeconds).padStart(2, '0')}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={cancelTranslateVoiceRecord}
                              className="relative h-8 rounded-full px-3 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                              style={{
                                background: 'var(--card)',
                                color: 'var(--muted)',
                                border: '1px solid var(--border)',
                              }}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleVoiceRecord()}
                              className="relative inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
                              style={{
                                background: 'var(--danger-soft)',
                                color: 'var(--danger)',
                              }}
                            >
                              <Square className="h-3 w-3 rounded-[2px] fill-current" />
                              <span>停止並翻譯</span>
                            </button>
                          </div>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="trans-idle"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{
                            duration: reducedMotion ? 0.01 : 0.16,
                            ease: APPLE_EASE,
                          }}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            disabled={
                              transBusy || !aiAvailable || !audioSupported
                            }
                            title={
                              audioSupported
                                ? '語音翻譯'
                                : '目前 AI 供應商不支援語音輸入'
                            }
                            onClick={() => void handleToggleVoiceRecord()}
                            className="relative inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                            style={{
                              background: 'var(--subtle)',
                              color: 'var(--ink)',
                              border: '1px solid var(--border)',
                            }}
                          >
                            <Mic
                              className="h-4 w-4"
                              style={{
                                color: 'var(--brand-text, var(--brand))',
                              }}
                            />
                            <span>語音翻譯</span>
                          </button>

                          <button
                            type="button"
                            disabled={
                              transBusy || !sourceText.trim() || !aiAvailable
                            }
                            onClick={() => void handleTranslate()}
                            className="btn-soft-brand relative inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition active:scale-95 motion-reduce:transition-none disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                          >
                            {transBusy ? (
                              <span>翻譯中…</span>
                            ) : (
                              <>
                                <Sparkles className="h-4 w-4" />
                                <span>立即翻譯</span>
                              </>
                            )}
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {transBusy && (
                      <motion.div
                        initial={
                          reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }
                        }
                        animate={
                          reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }
                        }
                        transition={{
                          duration: reducedMotion ? 0.01 : 0.16,
                          ease: APPLE_EASE,
                        }}
                        className="overflow-hidden"
                      >
                        <AiThinkingIndicator
                          align="left"
                          steps={[
                            `AI 雙向翻譯與整理${langLabel}發音`,
                            '確認自然禮貌語氣中',
                          ]}
                        />
                      </motion.div>
                    )}
                  </div>

                  <AnimatePresence initial={false}>
                    {transResult && (
                      <motion.div
                        key="trans-result"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{
                          duration: reducedMotion ? 0.01 : 0.18,
                          ease: APPLE_EASE,
                        }}
                        className="rounded-b-3xl overflow-hidden"
                      >
                        <div
                          className="rounded-b-3xl border-t p-3.5 space-y-2.5"
                          style={{
                            borderColor: 'var(--border)',
                            background: 'var(--subtle)',
                          }}
                        >
                          <p className="text-xl font-bold leading-snug">
                            {transResult.translatedText}
                          </p>
                          {(transResult.pronunciation ||
                            transResult.politenessNote) && (
                            <p
                              className="text-xs leading-relaxed"
                              style={{ color: 'var(--muted)' }}
                            >
                              {[
                                transResult.pronunciation,
                                transResult.politenessNote,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                const code = resolveSpeechLangForTarget(
                                  transResult.detectedSourceLang,
                                  lang
                                );
                                if (
                                  !speakCardText(
                                    transResult.translatedText,
                                    code
                                  )
                                ) {
                                  onNotify('此瀏覽器暫不支援語音朗讀');
                                }
                              }}
                              className="relative inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                              style={{
                                background: 'var(--card)',
                                border: '1px solid var(--border)',
                                color: 'var(--ink)',
                              }}
                            >
                              <Volume2
                                className="h-4 w-4"
                                style={{
                                  color: 'var(--brand-text, var(--brand))',
                                }}
                              />
                              <span>朗讀</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setStaffCard({
                                  target: transResult.translatedText,
                                  zh: sourceText.trim(),
                                  speechLang: resolveSpeechLangForTarget(
                                    transResult.detectedSourceLang,
                                    lang
                                  ),
                                })
                              }
                              aria-label="放大給店員看"
                              className="btn-soft-brand relative inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                            >
                              <Maximize2 className="h-3.5 w-3.5" />
                              <span>放大給店員看</span>
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </section>

                {/* Phrase Cards: Clean Chinese Intent Title + Subtle JP/KR Preview */}
                <section className="lg:col-span-7 xl:col-span-8">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <h3
                      className="text-xs font-semibold"
                      style={{ color: 'var(--muted)' }}
                    >
                      {langLabel}快捷字卡 · 點擊全螢幕展示
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowAddPhrase((v) => !v)}
                      className="relative inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                      style={{ color: 'var(--brand-text, var(--brand))' }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>自訂</span>
                    </button>
                  </div>

                  <AnimatePresence initial={false}>
                    {showAddPhrase && (
                      <motion.div
                        key="add-phrase-drawer"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{
                          duration: reducedMotion ? 0.01 : 0.18,
                          ease: APPLE_EASE,
                        }}
                        className="overflow-hidden"
                      >
                        <div className="pb-3">
                          <div
                            className="rounded-2xl p-3.5 space-y-2.5"
                            style={{
                              background: 'var(--card)',
                              border: '1px solid var(--border)',
                            }}
                          >
                            <div className="space-y-1.5">
                              <p
                                className="text-xs font-semibold"
                                style={{ color: 'var(--muted)' }}
                              >
                                輸入想對店員說的話 · AI 會自動產生標題與禮貌
                                {langLabel}
                              </p>
                              <textarea
                                rows={2}
                                aria-label="想對店員說的中文內容"
                                value={newZh}
                                onChange={(e) => setNewZh(e.target.value)}
                                placeholder="例如：請問這道菜有含牛肉嗎，長輩不吃牛"
                                className="w-full resize-none rounded-xl px-3 py-2 text-sm placeholder:text-[var(--muted)] focus:outline-none"
                                style={{ background: 'var(--subtle)' }}
                              />
                            </div>

                            <button
                              type="button"
                              disabled={
                                translatingPhrase ||
                                !newZh.trim() ||
                                !aiAvailable
                              }
                              onClick={() =>
                                void handleAiTranslateCustomPhrase()
                              }
                              className="btn-soft-brand relative inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
                            >
                              {translatingPhrase ? (
                                <span>產生中…</span>
                              ) : !aiAvailable ? (
                                <span>需綁定個人 AI 金鑰才能自動翻譯</span>
                              ) : (
                                <>
                                  <Sparkles className="h-3.5 w-3.5" />
                                  <span>
                                    AI 自動產生標題與禮貌{langLabel}
                                  </span>
                                </>
                              )}
                            </button>

                            {(newTitle || newTarget || !aiAvailable) && (
                              <div
                                className="rounded-xl p-2.5 space-y-2"
                                style={{
                                  background: 'var(--subtle)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                {!aiAvailable && (
                                  <p
                                    className="text-[11px]"
                                    style={{ color: 'var(--muted)' }}
                                  >
                                    未綁定個人 AI
                                    金鑰，可直接在下方手動填寫標題與{langLabel}
                                  </p>
                                )}
                                <input
                                  type="text"
                                  aria-label="字卡標題"
                                  value={newTitle}
                                  onChange={(e) => setNewTitle(e.target.value)}
                                  placeholder="自動產生的字卡標題 · 可微調"
                                  className="min-h-[38px] w-full rounded-lg px-3 py-1.5 text-sm font-bold placeholder:text-[var(--muted)] focus:outline-none"
                                  style={{ background: 'var(--card)' }}
                                />
                                <textarea
                                  rows={2}
                                  aria-label={`禮貌${langLabel}譯文`}
                                  value={newTarget}
                                  onChange={(e) => setNewTarget(e.target.value)}
                                  placeholder={`自動產生的禮貌${langLabel} · 可微調`}
                                  className="w-full resize-none rounded-lg px-3 py-2 text-sm placeholder:text-[var(--muted)] focus:outline-none"
                                  style={{ background: 'var(--card)' }}
                                />
                                {newPhraseNote && (
                                  <p
                                    className="text-xs"
                                    style={{ color: 'var(--muted)' }}
                                  >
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
                                className="relative h-9 rounded-xl px-3.5 text-xs font-semibold cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                                style={{ color: 'var(--muted)' }}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={
                                  savingPhrase ||
                                  !newTitle.trim() ||
                                  !newTarget.trim()
                                }
                                onClick={() => void handleSaveCustomPhrase()}
                                className="btn-soft-brand relative h-9 rounded-xl px-4 text-xs font-semibold transition disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                              >
                                {savingPhrase ? '儲存中…' : '加入字卡'}
                              </button>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <motion.div
                    key={`phrases-${activeLang}`}
                    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                    animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                    transition={{
                      duration: reducedMotion ? 0.01 : 0.16,
                      ease: APPLE_EASE,
                    }}
                    className="grid grid-cols-2 gap-2.5 xl:grid-cols-3 min-[2200px]:grid-cols-4"
                  >
                    {visiblePhrases.customs.map((p) => (
                      <div
                        key={p.id}
                        className="flex flex-col justify-between rounded-2xl p-3 space-y-1.5"
                        style={{
                          background: 'var(--card)',
                          border: '1px solid var(--brand-text, var(--brand))',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setStaffCard({
                              target: p.targetText,
                              zh: p.zhText,
                              speechLang: targetLangToSpeechCode(p.lang),
                            })
                          }
                          className="w-full text-left space-y-1 cursor-pointer"
                        >
                          <p className={`${textMain} font-bold`}>{p.title}</p>
                          <p
                            className="line-clamp-2 text-xs leading-relaxed"
                            style={{ color: 'var(--muted)' }}
                          >
                            {p.targetText}
                          </p>
                        </button>
                        <div className="flex justify-end pt-0.5">
                          <button
                            type="button"
                            onClick={() => setPendingDeletePhrase(p)}
                            className="relative inline-flex h-7 items-center gap-1 rounded-xl px-2 text-xs font-semibold transition hover:opacity-80 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                            style={{ color: 'var(--danger)' }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>移除</span>
                          </button>
                        </div>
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
                            speechLang: targetLangToSpeechCode(p.lang),
                            dynamicPartySize: p.dynamicPartySize,
                            lang: p.lang,
                          })
                        }
                        className="rounded-2xl p-3 text-left space-y-1 transition-all duration-150 active:scale-[0.98] [@media(hover:hover)_and_(pointer:fine)]:hover:-translate-y-0.5 [@media(hover:hover)_and_(pointer:fine)]:hover:border-[var(--brand)]/35 motion-reduce:transition-none motion-reduce:hover:translate-y-0 cursor-pointer"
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
                  </motion.div>
                </section>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Full-Screen Accessible Staff Big Card Modal (Portaled outside mobile shell) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {staffCard && (
              <motion.div
                key="staff-big-card"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{
                  duration: reducedMotion ? 0.01 : 0.18,
                  ease: APPLE_EASE,
                }}
                className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] overscroll-contain"
                onClick={() => setStaffCard(null)}
              >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="店員大字卡"
              initial={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.96, y: 10 }
              }
              animate={
                reducedMotion
                  ? { opacity: 1 }
                  : { opacity: 1, scale: 1, y: 0 }
              }
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.96, y: 8 }
              }
              transition={{
                duration: reducedMotion ? 0.01 : 0.2,
                ease: APPLE_EASE,
              }}
              className="w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-[28px] p-5 text-center shadow-2xl space-y-4"
              style={{
                background: 'var(--sheet-surface, var(--card))',
                color: 'var(--ink)',
                border: '1px solid var(--border)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="flex items-center justify-between gap-2 text-xs"
                style={{ color: 'var(--muted)' }}
              >
                <span>請直接將螢幕轉給店員看</span>
                <button
                  type="button"
                  aria-label="關閉大字卡"
                  onClick={() => setStaffCard(null)}
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                  style={{ background: 'var(--subtle)', color: 'var(--ink)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {staffCard.dynamicPartySize && (
                <div
                  className="inline-flex items-center gap-3 rounded-full p-1"
                  style={{
                    background: 'var(--subtle)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <button
                    type="button"
                    disabled={partySize <= 1}
                    aria-label="減少人數"
                    onClick={() => adjustStaffPartySize(-1)}
                    className="relative flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none disabled:opacity-40 cursor-pointer before:content-[''] before:absolute before:-inset-1"
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="min-w-[5.5rem] text-sm font-bold tabular-nums">
                    {partySize} 位大人
                  </span>
                  <button
                    type="button"
                    disabled={partySize >= 30}
                    aria-label="增加人數"
                    onClick={() => adjustStaffPartySize(1)}
                    className="relative flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95 motion-reduce:transition-none disabled:opacity-40 cursor-pointer before:content-[''] before:absolute before:-inset-1"
                    style={{ background: 'var(--card)', color: 'var(--ink)' }}
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              )}

              <p className="text-3xl font-bold leading-snug break-words">
                {staffCard.target}
              </p>

              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    if (!speakCardText(staffCard.target, staffCard.speechLang)) {
                      onNotify('此瀏覽器暫不支援語音朗讀');
                    }
                  }}
                  className="btn-soft-brand inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 text-sm font-semibold transition active:scale-95 motion-reduce:transition-none cursor-pointer"
                >
                  <Volume2 className="h-4 w-4" />
                  <span>朗讀給店員聽</span>
                </button>
              </div>

              {staffCard.zh && (
                <p
                  className="border-t pt-3 text-sm leading-relaxed"
                  style={{
                    borderColor: 'var(--border)',
                    color: 'var(--muted)',
                  }}
                >
                  {staffCard.zh}
                </p>
              )}
            </motion.div>
          </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Custom Phrase Delete Confirmation Dialog */}
      <ConfirmDialog
        open={pendingDeletePhrase !== null}
        title={`移除「${pendingDeletePhrase?.title ?? ''}」字卡？`}
        description="移除後此自訂字卡將無法復原，需重新建立。"
        confirmLabel="確認移除"
        confirmTone="danger"
        cancelLabel="取消"
        busy={deletingPhrase}
        onConfirm={() => void confirmDeleteCustomPhrase()}
        onCancel={() => {
          if (!deletingPhrase) setPendingDeletePhrase(null);
        }}
      />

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
