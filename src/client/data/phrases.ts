import type { CustomPhrase, TargetLang } from '../types';

export interface BuiltinPhrase extends CustomPhrase {
  /** When true, party size can be adjusted dynamically on the Staff Big Card */
  dynamicPartySize?: boolean;
}

export function clampPartySize(size?: number): number {
  if (typeof size !== 'number' || !Number.isFinite(size)) return 2;
  return Math.max(1, Math.min(30, Math.round(size)));
}

export function buildWaitlistPhrase(
  lang: TargetLang,
  partySize: number
): BuiltinPhrase {
  const count = clampPartySize(partySize);
  if (lang === 'ko') {
    return {
      id: 'ko-seat',
      lang: 'ko',
      title: `${count} 位候位詢問`,
      targetText: `저기요, 어른 ${count}명인데 지금 자리 있나요?`,
      zhText: `不好意思，我們有 ${count} 位大人，請問現在有位子嗎？`,
      dynamicPartySize: true,
    };
  }
  if (lang === 'en') {
    return {
      id: 'en-seat',
      lang: 'en',
      title: `${count} 位候位詢問`,
      targetText:
        count === 1
          ? 'Excuse me, do you have a table for 1 adult?'
          : `Excuse me, do you have a table for ${count} adults?`,
      zhText: `不好意思，我們有 ${count} 位大人，請問現在有位子嗎？`,
      dynamicPartySize: true,
    };
  }
  return {
    id: 'ja-seat',
    lang: 'ja',
    title: `${count} 位候位詢問`,
    targetText: `すみません、大人${count}名ですが、今お席は空いていますか？`,
    zhText: `不好意思，我們有 ${count} 位大人，請問現在有位子嗎？`,
    dynamicPartySize: true,
  };
}

const STATIC_JA_PHRASES: BuiltinPhrase[] = [
  {
    id: 'ja-tax-free',
    lang: 'ja',
    title: '辦理免稅結帳',
    targetText: '免税の手続きをお願いできますか？',
    zhText: '請問可以辦理免稅手續嗎？',
  },
  {
    id: 'ja-hot-water',
    lang: 'ja',
    title: '要一杯熱開水',
    targetText: 'すみません、お湯をいただけますか？',
    zhText: '不好意思，請問可以給我一杯熱開水嗎？',
  },
  {
    id: 'ja-no-raw',
    lang: 'ja',
    title: '不吃生食提醒',
    targetText: '生魚が食べられない者がおります。火を通した料理はありますか？',
    zhText: '我們有同行夥伴不吃生食，請問有熟食餐點嗎？',
  },
  {
    id: 'ja-card',
    lang: 'ja',
    title: '結帳詢問刷卡',
    targetText: 'お会計をお願いします。クレジットカードは使えますか？',
    zhText: '不好意思請結帳，請問可以刷信用卡嗎？',
  },
  {
    id: 'ja-receipt',
    lang: 'ja',
    title: '索取收據明細',
    targetText: '袋は不要です。レシートをください。',
    zhText: '不用塑膠袋，請給我收據明細。',
  },
];

const STATIC_KO_PHRASES: BuiltinPhrase[] = [
  {
    id: 'ko-tax-free',
    lang: 'ko',
    title: '辦理退稅結帳',
    targetText: '텍스 리펀 가능할까요?',
    zhText: '請問可以辦理退稅嗎？',
  },
  {
    id: 'ko-not-spicy',
    lang: 'ko',
    title: '不要辣提醒',
    targetText: '맵지 않게 해 주세요.',
    zhText: '請幫我們做不辣的。',
  },
  {
    id: 'ko-hot-water',
    lang: 'ko',
    title: '要溫熱開水',
    targetText: '따뜻한 물 좀 주실 수 있나요?',
    zhText: '請問可以給我們溫熱開水嗎？',
  },
  {
    id: 'ko-card',
    lang: 'ko',
    title: '結帳詢問刷卡',
    targetText: '계산할게요. 카드 결제 되나요?',
    zhText: '我要結帳，請問可以刷卡嗎？',
  },
  {
    id: 'ko-receipt',
    lang: 'ko',
    title: '索取收據明細',
    targetText: '봉투는 괜찮아요. 영수증 주세요.',
    zhText: '不用袋子，請給我收據明細。',
  },
];

const STATIC_EN_PHRASES: BuiltinPhrase[] = [
  {
    id: 'en-tax-free',
    lang: 'en',
    title: '辦理退稅結帳',
    targetText: 'Excuse me, do you offer tax-free shopping or VAT refund here?',
    zhText: '不好意思，請問這裡可以辦理退稅嗎？',
  },
  {
    id: 'en-no-beef',
    lang: 'en',
    title: '不吃牛肉與過敏提醒',
    targetText:
      'Excuse me, someone in our group cannot eat beef. Does this dish contain beef or common allergens?',
    zhText: '不好意思，我們有同行夥伴不吃牛肉，請問這道餐點有含牛肉或常見過敏原嗎？',
  },
  {
    id: 'en-hot-water',
    lang: 'en',
    title: '要一杯溫熱開水',
    targetText: 'Excuse me, could we please have some warm or hot water?',
    zhText: '不好意思，請問可以給我們溫開水或熱開水嗎？',
  },
  {
    id: 'en-card',
    lang: 'en',
    title: '結帳詢問刷卡',
    targetText: 'Check, please. Do you accept credit cards?',
    zhText: '不好意思請結帳，請問可以刷信用卡嗎？',
  },
  {
    id: 'en-receipt',
    lang: 'en',
    title: '索取收據明細',
    targetText:
      'No bag needed, thank you. Could I please have an itemized receipt?',
    zhText: '不用袋子謝謝，請問可以給我消費明細收據嗎？',
  },
];

export function getBuiltinPhrases(partySize = 2): BuiltinPhrase[] {
  return [
    buildWaitlistPhrase('ja', partySize),
    ...STATIC_JA_PHRASES,
    buildWaitlistPhrase('ko', partySize),
    ...STATIC_KO_PHRASES,
    buildWaitlistPhrase('en', partySize),
    ...STATIC_EN_PHRASES,
  ];
}

export const BUILTIN_PHRASES: BuiltinPhrase[] = getBuiltinPhrases(2);
