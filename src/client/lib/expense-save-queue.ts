export interface ExpenseSaveJobInput {
  tripId: string;
  url: string;
  method: 'POST' | 'PATCH';
  title: string;
  currency: string;
  amountForeignMinor: number;
  payload: Record<string, unknown>;
  isEdit: boolean;
  editingBatchIndex?: number | null;
}

export interface QueuedExpenseSaveJob extends ExpenseSaveJobInput {
  id: string;
  status: 'saving' | 'failed';
  error?: string;
  createdAt: number;
  retryCount: number;
  nonRetryable?: boolean;
  httpStatus?: number;
}

export const PENDING_EXPENSE_SAVES_STORAGE_KEY = 'ft_pending_expense_saves_v1';
export const MAX_AUTO_SAVE_RETRIES = 5;
const STORAGE_KEY = PENDING_EXPENSE_SAVES_STORAGE_KEY;

export function loadPendingExpenseSaves(): QueuedExpenseSaveJob[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is QueuedExpenseSaveJob =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.tripId === 'string' &&
          typeof item.url === 'string' &&
          (item.method === 'POST' || item.method === 'PATCH') &&
          typeof item.payload === 'object' &&
          item.payload !== null
      )
      .map((item) =>
        item.status === 'saving'
          ? {
              ...item,
              status: 'failed' as const,
              error: item.error || '上次上傳未完成，已為你暫存，請點擊重試',
            }
          : item
      );
  } catch {
    return [];
  }
}

export function savePendingExpenseSaves(jobs: QueuedExpenseSaveJob[]): void {
  try {
    if (jobs.length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(jobs));
  } catch {
    // Ignore quota or storage unavailability errors
  }
}

export function createQueuedExpenseSaveJob(
  input: ExpenseSaveJobInput
): QueuedExpenseSaveJob {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `save-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    ...input,
    id,
    status: 'saving',
    createdAt: Date.now(),
    retryCount: 0,
  };
}

export async function executeExpenseSaveJob(
  job: QueuedExpenseSaveJob,
  timeoutMs = 25_000
): Promise<
  | { ok: true; unchanged?: boolean }
  | { ok: false; error: string; status?: number; nonRetryable?: boolean }
> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: '目前離線，已暫存待網路恢復後上傳' };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(job.url, {
      method: job.method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(job.payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const serverMsg =
        typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : `伺服器回應錯誤 ${res.status}`;
      const nonRetryable =
        res.status >= 400 &&
        res.status < 500 &&
        res.status !== 401 &&
        res.status !== 408 &&
        res.status !== 429;
      return {
        ok: false,
        error: serverMsg,
        status: res.status,
        nonRetryable,
      };
    }
    const okData = (await res.json().catch(() => ({}))) as {
      unchanged?: boolean;
    };
    return { ok: true, unchanged: Boolean(okData?.unchanged) };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, error: '網路連線逾時，已暫存待重試' };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, error: '網路中斷，已暫存待連線後重試' };
    }
    return { ok: false, error: '網路連線異常，已暫存待重試' };
  } finally {
    window.clearTimeout(timer);
  }
}
