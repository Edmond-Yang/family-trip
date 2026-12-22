import type { CustomPhrase } from '../types';

export const BUILTIN_PHRASES: CustomPhrase[] = [
  // Japanese polite travel phrases
  {
    id: 'ja-seat-6',
    lang: 'ja',
    title: '6 位候位詢問',
    targetText: 'すみません、大人6名ですが、今お席は空いていますか？',
    zhText: '不好意思，我們有 6 位大人，請問現在有位子嗎？',
  },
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
    zhText: '我們有家人不吃生食，請問有熟食餐點嗎？',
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
  // Korean polite travel phrases
  {
    id: 'ko-seat-6',
    lang: 'ko',
    title: '6 位候位詢問',
    targetText: '저기요, 어른 6명인데 지금 자리 있나요?',
    zhText: '不好意思，我們有 6 位大人，請問現在有位子嗎？',
  },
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
