import {
  DEVICE_LABEL_REFRESH_STORAGE_PREFIX,
  DEVICE_LABEL_REFRESH_STORAGE_VERSION,
  ENABLE_ONE_TIME_DEVICE_LABEL_REFRESH,
} from '../../shared/device-label-refresh';
import {
  detectClientEnv,
  detectDetailedDeviceLabel,
  type DevicePlatform,
} from './env-detect';

const inFlightByUser = new Map<string, Promise<boolean>>();

/**
 * 清除所有一次性裝置／平台名稱重填留下的 localStorage 標記（包含舊版標記）。
 */
export function clearDeviceLabelRefreshStorage(
  storage: Pick<Storage, 'length' | 'key' | 'removeItem'> | null =
    typeof window !== 'undefined' ? window.localStorage : null,
  keepPrefix?: string
): number {
  if (!storage) return 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (
        k &&
        k.startsWith(DEVICE_LABEL_REFRESH_STORAGE_PREFIX) &&
        (!keepPrefix || !k.startsWith(keepPrefix))
      ) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
    return keysToRemove.length;
  } catch {
    return 0;
  }
}

export function getInFlightDeviceLabelRefresh(
  userId: string
): Promise<boolean> | null {
  return inFlightByUser.get(userId) ?? null;
}

export interface RunDeviceLabelRefreshOptions {
  enabled?: boolean;
  onRefreshed?: () => void;
}

/**
 * 針對目前已登入裝置（純機型名稱）與對應 Passkey 平台（鑰匙圈平台名稱）執行一次性名稱重新填寫。
 * 當 `ENABLE_ONE_TIME_DEVICE_LABEL_REFRESH` 設為 `false` 時，會自動清空本地追蹤標記且不發送任何請求。
 */
export async function runOneTimeDeviceLabelRefresh(
  userId: string,
  options?: RunDeviceLabelRefreshOptions
): Promise<boolean> {
  const enabled = options?.enabled ?? ENABLE_ONE_TIME_DEVICE_LABEL_REFRESH;
  if (!enabled) {
    clearDeviceLabelRefreshStorage();
    return false;
  }
  if (!userId || typeof window === 'undefined') {
    return false;
  }

  const activeVersionPrefix = `${DEVICE_LABEL_REFRESH_STORAGE_PREFIX}${DEVICE_LABEL_REFRESH_STORAGE_VERSION}:`;
  clearDeviceLabelRefreshStorage(window.localStorage, activeVersionPrefix);

  const storageKey = `${activeVersionPrefix}${userId}`;
  try {
    if (window.localStorage.getItem(storageKey) === '1') {
      return false;
    }
  } catch {
    // Continue and rely on server-side once-per-session/credential guard
  }

  const existing = inFlightByUser.get(userId);
  if (existing) {
    return existing;
  }

  const task = (async (): Promise<boolean> => {
    try {
      const env = detectClientEnv();
      const detailedLabel = (await detectDetailedDeviceLabel())
        .trim()
        .slice(0, 64);
      if (!detailedLabel) return false;

      const platform: DevicePlatform = env.platform;
      const res = await fetch('/api/auth/devices/refresh-label', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceLabel: detailedLabel,
          platformLabel: env.platformLabel,
          platform,
        }),
      });
      if (!res.ok) return false;

      const data = (await res.json()) as {
        ok?: boolean;
        disabled?: boolean;
        sessionUpdated?: boolean;
        credentialUpdated?: boolean;
      };
      if (data.disabled) {
        clearDeviceLabelRefreshStorage();
        return false;
      }
      if (!data.ok) return false;

      try {
        window.localStorage.setItem(storageKey, '1');
      } catch {
        // ignore storage quota errors
      }

      const updated = Boolean(data.sessionUpdated || data.credentialUpdated);
      if (updated) {
        options?.onRefreshed?.();
      }
      return updated;
    } catch {
      return false;
    } finally {
      inFlightByUser.delete(userId);
    }
  })();

  inFlightByUser.set(userId, task);
  return task;
}
