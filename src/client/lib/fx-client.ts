export interface LiveFxQuote {
  from: string;
  to: string;
  rate: number;
  date: string;
  source: string;
}

export async function fetchLatestFxRate(
  from: string,
  to = 'TWD'
): Promise<LiveFxQuote> {
  const fromCode = from.trim().toUpperCase();
  const toCode = to.trim().toUpperCase();
  if (fromCode === toCode) {
    return {
      from: fromCode,
      to: toCode,
      rate: 1,
      date: new Date().toISOString().slice(0, 10),
      source: 'identity',
    };
  }
  const res = await fetch(
    `/api/fx/latest?from=${encodeURIComponent(fromCode)}&to=${encodeURIComponent(toCode)}`
  );
  const data = (await res.json()) as Partial<LiveFxQuote> & { error?: string };
  if (!res.ok || typeof data.rate !== 'number') {
    throw new Error(data.error || '無法取得即時匯率');
  }
  return {
    from: data.from || fromCode,
    to: data.to || toCode,
    rate: data.rate,
    date: data.date || new Date().toISOString().slice(0, 10),
    source: data.source || 'live',
  };
}
