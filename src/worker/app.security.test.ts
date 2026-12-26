import { describe, expect, it, vi } from 'vitest';
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { createApp } from './app';
import { ensurePushSubscriptionsTable } from './push-routes';
import { clearDeviceLabelRefreshStorage } from '../client/lib/device-label-refresh';
import type { Env, GeminiClient, WebAuthnAdapter } from './types';
import { createSqliteD1 } from './test-utils/sqlite-d1';

const ORIGIN = 'https://trip.example.com';

/**
 * Deterministic WebAuthn test double that still enforces challenge, origin,
 * RP ID, and counter monotonicity while allowing offline Vitest execution.
 */
function createTestWebAuthnAdapter(): WebAuthnAdapter {
  let seq = 0;
  return {
    async generateRegistrationOptions(params) {
      seq += 1;
      return {
        challenge: `reg-chal-${seq}`,
        rp: { name: params.rpName, id: params.rpID },
        user: {
          id: Buffer.from(params.userIdBytes).toString('base64url'),
          name: params.userName,
          displayName: params.userDisplayName,
        },
        pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
        excludeCredentials: (params.excludeCredentialIds ?? []).map((id) => ({
          id,
          type: 'public-key',
        })),
      };
    },

    async verifyRegistrationResponse(params) {
      const clientData = JSON.parse(
        Buffer.from(
          params.response.response.clientDataJSON,
          'base64url'
        ).toString('utf8')
      ) as { challenge: string; origin: string; rpId: string };

      if (
        clientData.challenge !== params.expectedChallenge ||
        clientData.origin !== params.expectedOrigin ||
        clientData.rpId !== params.expectedRPID
      ) {
        return { verified: false };
      }

      return {
        verified: true,
        credential: {
          id: params.response.id,
          publicKey: new TextEncoder().encode(`pub:${params.response.id}`),
          counter: 1,
          transports: ['internal'],
        },
      };
    },

    async generateAuthenticationOptions(params) {
      seq += 1;
      return {
        challenge: `auth-chal-${seq}`,
        rpId: params.rpID,
        allowCredentials: params.allowCredentials?.map((c) => ({
          id: c.id,
          type: 'public-key',
          transports: c.transports,
        })),
      };
    },

    async verifyAuthenticationResponse(params) {
      const clientData = JSON.parse(
        Buffer.from(
          params.response.response.clientDataJSON,
          'base64url'
        ).toString('utf8')
      ) as { challenge: string; origin: string; rpId: string; counter?: number };

      if (
        clientData.challenge !== params.expectedChallenge ||
        clientData.origin !== params.expectedOrigin ||
        clientData.rpId !== params.expectedRPID
      ) {
        return { verified: false };
      }

      const nextCounter = clientData.counter ?? params.credential.counter + 1;
      if (nextCounter <= params.credential.counter) {
        throw new Error('Counter rollback detected');
      }

      return { verified: true, newCounter: nextCounter };
    },
  };
}

function makeFakeRegistrationResponse(
  credentialId: string,
  challenge: string,
  origin = ORIGIN,
  rpId = 'trip.example.com'
): RegistrationResponseJSON {
  return {
    id: credentialId,
    rawId: credentialId,
    type: 'public-key',
    clientExtensionResults: {},
    response: {
      clientDataJSON: Buffer.from(
        JSON.stringify({ challenge, origin, rpId })
      ).toString('base64url'),
      attestationObject: 'fake-attestation',
    },
  };
}

function makeFakeAuthResponse(
  credentialId: string,
  challenge: string,
  origin = ORIGIN,
  rpId = 'trip.example.com'
): AuthenticationResponseJSON {
  return {
    id: credentialId,
    rawId: credentialId,
    type: 'public-key',
    clientExtensionResults: {},
    response: {
      clientDataJSON: Buffer.from(
        JSON.stringify({ challenge, origin, rpId })
      ).toString('base64url'),
      authenticatorData: 'fake-auth-data',
      signature: 'fake-sig',
    },
  };
}

function extractCookiePair(res: Response): string {
  const header = res.headers.get('set-cookie');
  if (!header) return '';
  return header.split(';')[0] ?? '';
}

function createMemoryR2() {
  const store = new Map<
    string,
    { bytes: Uint8Array; contentType: string; customMetadata?: Record<string, string> }
  >();
  const bucket = {
    async put(
      key: string,
      value: ArrayBuffer | ArrayBufferView,
      opts?: {
        httpMetadata?: { contentType?: string };
        customMetadata?: Record<string, string>;
      }
    ) {
      const bytes =
        value instanceof Uint8Array
          ? new Uint8Array(value)
          : ArrayBuffer.isView(value)
            ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
            : new Uint8Array(value);
      store.set(key, {
        bytes,
        contentType: opts?.httpMetadata?.contentType ?? 'image/jpeg',
        customMetadata: opts?.customMetadata,
      });
      return { key } as R2Object;
    },
    async get(key: string) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        key,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(entry.bytes);
            controller.close();
          },
        }),
        async arrayBuffer() {
          const copy = new Uint8Array(entry.bytes.byteLength);
          copy.set(entry.bytes);
          return copy.buffer;
        },
        httpMetadata: { contentType: entry.contentType },
        customMetadata: entry.customMetadata,
      } as unknown as R2ObjectBody;
    },
    async list(opts?: { prefix?: string }) {
      const prefix = opts?.prefix ?? '';
      const objects = Array.from(store.keys())
        .filter((k) => k.startsWith(prefix))
        .map((key) => ({ key }) as R2Object);
      return { objects, truncated: false } as R2Objects;
    },
    async delete(keys: string | string[]) {
      const arr = Array.isArray(keys) ? keys : [keys];
      for (const k of arr) store.delete(k);
    },
  } as unknown as R2Bucket;
  return { bucket, store };
}

function createTestGeminiClient(): GeminiClient {
  return {
    async generate(params) {
      if (!params.expectJson) {
        const firstText =
          params.parts.find((p): p is { text: string } => 'text' in p)?.text ??
          '';
        if (
          params.onToolCall &&
          params.tools?.some((t) => t.name === 'search_trip_expenses') &&
          firstText.includes('查帳測試')
        ) {
          const toolOut = await params.onToolCall('search_trip_expenses', {
            query: '禮物',
            broadScan: true,
          });
          return {
            text: JSON.stringify(toolOut),
            promptTokens: 120,
            outputTokens: 60,
          };
        }
        const editMatch = firstText.match(/改帳測試:(\{.+\})/);
        if (
          editMatch &&
          params.onToolCall &&
          params.tools?.some((t) => t.name === 'propose_expense_edit')
        ) {
          const parsedArgs = JSON.parse(editMatch[1]!) as Record<string, unknown>;
          const toolOut = await params.onToolCall(
            'propose_expense_edit',
            parsedArgs
          );
          return {
            text: JSON.stringify(toolOut),
            promptTokens: 140,
            outputTokens: 70,
          };
        }
        return {
          text: '推薦伊勢丹 7 樓和食區，座位寬敞適合 6 位家人。',
          promptTokens: 80,
          outputTokens: 45,
        };
      }
      if (params.systemInstruction.includes('口譯')) {
        return {
          text: JSON.stringify({
            detectedSourceLang: 'zh',
            cardTitle: '六位大人入座',
            translatedText: 'すみません、大人6名です。',
            pronunciation: 'Sumimasen, otona roku-mei desu.',
            politenessNote: '進門時禮貌舉手示意即可',
          }),
          promptTokens: 60,
          outputTokens: 40,
        };
      }
      if (params.systemInstruction.includes('分帳草稿解析器')) {
        return {
          text: JSON.stringify({
            transcript: '一蘭拉麵刷 9800 日幣大家平分',
            drafts: [
              {
                title: '一蘭拉麵',
                category: '餐飲',
                status: 'settled_split',
                currency: 'JPY',
                subtotalMinor: 9800,
                taxMinor: 0,
                discountMinor: 0,
                taxRefundMinor: 0,
                isCash: false,
                paidByUserId: null,
                splitMode: 'equal',
                participantIds: [],
                items: [],
                note: '一句話解析測試',
              },
              {
                title: '星巴克咖啡',
                category: '餐飲',
                status: 'settled_split',
                currency: 'JPY',
                subtotalMinor: 1200,
                taxMinor: 0,
                discountMinor: 0,
                taxRefundMinor: 0,
                isCash: true,
                paidByUserId: null,
                splitMode: 'equal',
                participantIds: [],
                items: [],
                note: '第二筆測試',
              },
            ],
          }),
          promptTokens: 90,
          outputTokens: 60,
        };
      }
      return {
        text: JSON.stringify({
          receipts: [
            {
              photoIndices: [0],
              merchant: '一蘭 渋谷店',
              title: '一蘭拉麵',
              category: '餐飲',
              currency: 'JPY',
              spentAt: '2027-05-10',
              paidByUserId: '妹妹',
              participantIds: ['我', '妹妹'],
              subtotalMinor: 5800,
              taxMinor: 0,
              discountMinor: 0,
              taxRefundMinor: 0,
              receiptTotalMinor: 5800,
              items: [
                {
                  originalLabel: '天然とんこつラーメン × 4',
                  translatedLabel: '天然豚骨拉麵 × 4',
                  amountMinor: 4720,
                  participantIds: ['我', '妹妹'],
                },
                {
                  originalLabel: '替玉・半熟塩ゆでたまご',
                  translatedLabel: '加麵與半熟鹽蛋',
                  amountMinor: 1080,
                  participantIds: ['妹妹'],
                },
              ],
            },
          ],
        }),
        promptTokens: 200,
        outputTokens: 120,
      };
    },
  };
}

function setupHarness() {
  const { db, raw } = createSqliteD1();
  let currentTimeMs = Date.parse('2027-04-01T10:00:00.000Z');
  const app = createApp({
    now: () => new Date(currentTimeMs),
    webauthn: createTestWebAuthnAdapter(),
    gemini: createTestGeminiClient(),
    fx: {
      async getRate(from: string, to: string, now: Date) {
        const table: Record<string, number> = {
          'JPY:TWD': 0.2142,
          'KRW:TWD': 0.02345,
          'TWD:TWD': 1,
        };
        return {
          from,
          to,
          rate: table[`${from}:${to}`] ?? 0.215,
          date: now.toISOString().slice(0, 10),
          source: 'test-fx',
        };
      },
    },
  });
  const r2 = createMemoryR2();
  const env: Env = {
    DB: db,
    RECEIPTS_BUCKET: r2.bucket,
    RP_NAME: 'Family Trip 2027',
    RP_ID: 'trip.example.com',
    RP_ORIGIN: ORIGIN,
    GEMINI_MODEL: 'gemini-4-hydrogen',
    GEMINI_API_KEY: 'test-gemini-key',
    DEFAULT_FX_FEE_BPS: '150',
    SESSION_SECRET: 'test-pepper-secret-at-least-32-chars-long',
    DATA_ENCRYPTION_KEY: 'test-data-encryption-key-at-least-32-chars',
  };

  function advanceMs(deltaMs: number) {
    currentTimeMs += deltaMs;
  }

  async function req(
    path: string,
    opts?: {
      method?: string;
      body?: unknown;
      cookie?: string;
      origin?: string | null;
      secFetchSite?: string;
      ip?: string;
    }
  ): Promise<Response> {
    const method = opts?.method ?? 'GET';
    const headers = new Headers();
    if (opts?.body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }
    if (opts?.cookie) {
      headers.set('Cookie', opts.cookie);
    }
    if (opts?.origin !== null && method !== 'GET') {
      headers.set('Origin', opts?.origin ?? ORIGIN);
    }
    if (opts?.secFetchSite) {
      headers.set('Sec-Fetch-Site', opts.secFetchSite);
    }
    if (opts?.ip) {
      headers.set('CF-Connecting-IP', opts.ip);
    }

    return app.request(
      `${ORIGIN}${path}`,
      {
        method,
        headers,
        body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
      },
      env
    );
  }

  async function initOwner(displayName = '我', tripName = '2027 日本家族旅') {
    const optRes = await req('/api/auth/owner-init/options', {
      method: 'POST',
      body: { displayName, tripName },
    });
    expect(optRes.status).toBe(200);
    const optData = (await optRes.json()) as {
      challengeId: string;
      options: { challenge: string };
    };

    const verifyRes = await req('/api/auth/owner-init/verify', {
      method: 'POST',
      body: {
        challengeId: optData.challengeId,
        deviceLabel: 'Owner iPhone',
        response: makeFakeRegistrationResponse(
          'cred-owner-1',
          optData.options.challenge
        ),
      },
    });
    expect(verifyRes.status).toBe(200);
    const data = (await verifyRes.json()) as {
      user: { id: string; displayName: string };
      trip: { id: string; name: string };
      recoveryCodes: string[];
    };
    return {
      ...data,
      cookie: extractCookiePair(verifyRes),
      setCookieHeader: verifyRes.headers.get('set-cookie') ?? '',
    };
  }

  async function performStepUp(cookie: string, credId: string) {
    const optRes = await req('/api/auth/step-up/options', {
      method: 'POST',
      cookie,
    });
    expect(optRes.status).toBe(200);
    const optData = (await optRes.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const verRes = await req('/api/auth/step-up/verify', {
      method: 'POST',
      cookie,
      body: {
        challengeId: optData.challengeId,
        response: makeFakeAuthResponse(credId, optData.options.challenge),
      },
    });
    expect(verRes.status).toBe(200);
  }

  return { req, raw, r2Store: r2.store, env, advanceMs, initOwner, performStepUp };
}

describe('M1 Security & Auth Foundation', () => {
  it('1. locks Owner initialization after first run and sets __Host- HttpOnly Secure cookie', async () => {
    const { req, raw, initOwner } = setupHarness();

    // Unauthenticated access blocked
    const unauth = await req('/api/trips');
    expect(unauth.status).toBe(401);

    const owner = await initOwner();
    expect(owner.recoveryCodes).toHaveLength(8);
    expect(owner.recoveryCodes[0]).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(owner.setCookieHeader).toContain('__Host-ft_session=');
    expect(owner.setCookieHeader).toContain('HttpOnly');
    expect(owner.setCookieHeader).toContain('Secure');
    expect(owner.setCookieHeader).toContain('SameSite=Lax');
    expect(owner.setCookieHeader).toContain('Path=/');

    // Plaintext recovery codes must NEVER exist in DB
    const storedCodes = raw
      .prepare('SELECT code_hash FROM recovery_codes')
      .all() as Array<{ code_hash: string }>;
    expect(storedCodes).toHaveLength(8);
    for (const rawCode of owner.recoveryCodes) {
      expect(storedCodes.some((r) => r.code_hash.includes(rawCode))).toBe(false);
    }

    // Second owner-init permanently blocked
    const secondInit = await req('/api/auth/owner-init/options', {
      method: 'POST',
      body: { displayName: '入侵者' },
    });
    expect(secondInit.status).toBe(403);
  });

  it('2. blocks CSRF / cross-origin mutations and applies strict security headers', async () => {
    const { req, initOwner } = setupHarness();
    const owner = await initOwner();

    const evilOrigin = await req('/api/trips', {
      method: 'POST',
      cookie: owner.cookie,
      origin: 'https://evil.example',
      body: { name: '惡意行程' },
    });
    expect(evilOrigin.status).toBe(403);

    const missingOrigin = await req('/api/trips', {
      method: 'POST',
      cookie: owner.cookie,
      origin: null,
      body: { name: '無來源' },
    });
    expect(missingOrigin.status).toBe(403);

    const crossSiteFetch = await req('/api/trips', {
      method: 'POST',
      cookie: owner.cookie,
      secFetchSite: 'cross-site',
      body: { name: '跨站' },
    });
    expect(crossSiteFetch.status).toBe(403);

    const health = await req('/api/health');
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('x-frame-options')).toBe('DENY');
    expect(health.headers.get('referrer-policy')).toBe('no-referrer');
    expect(health.headers.get('cache-control')).toBe('no-store');
    expect(health.headers.get('strict-transport-security')).toContain(
      'max-age=31536000'
    );
  });

  it('3. rotates session token transparently after 24h and expires after 14d', async () => {
    const { req, advanceMs, initOwner } = setupHarness();
    const owner = await initOwner();

    // Advance 25 hours -> triggers transparent rotation
    advanceMs(25 * 60 * 60 * 1000);
    const rotatedRes = await req('/api/trips', { cookie: owner.cookie });
    expect(rotatedRes.status).toBe(200);
    const newCookie = extractCookiePair(rotatedRes);
    expect(newCookie).toContain('__Host-ft_session=');
    expect(newCookie).not.toBe(owner.cookie);

    // Old token is immediately invalidated
    const oldTokenRes = await req('/api/trips', { cookie: owner.cookie });
    expect(oldTokenRes.status).toBe(401);

    // New token works
    const newTokenRes = await req('/api/trips', { cookie: newCookie });
    expect(newTokenRes.status).toBe(200);

    // Advance 15 days -> session expires
    advanceMs(15 * 24 * 60 * 60 * 1000);
    const expiredRes = await req('/api/trips', { cookie: newCookie });
    expect(expiredRes.status).toBe(401);
  });

  it('4. enforces 3-minute Step-Up Face ID for sensitive admin actions', async () => {
    const { req, advanceMs, initOwner, performStepUp } = setupHarness();
    const owner = await initOwner();

    // Advance 6 minutes -> step-up window expires
    advanceMs(6 * 60 * 1000);
    const blocked = await req(`/api/trips/${owner.trip.id}/invites`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { expiresInMinutes: 10, maxUses: 1 },
    });
    expect(blocked.status).toBe(403);
    const blockedBody = (await blocked.json()) as { code: string };
    expect(blockedBody.code).toBe('STEP_UP_REQUIRED');

    // Complete Face ID step-up -> succeeds immediately
    await performStepUp(owner.cookie, 'cred-owner-1');
    const allowed = await req(`/api/trips/${owner.trip.id}/invites`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { expiresInMinutes: 10, maxUses: 1 },
    });
    expect(allowed.status).toBe(200);
  });

  it('5. enforces time-limited invite hashing, expiry, revoke, max_uses, and Owner approval', async () => {
    const { req, raw, advanceMs, initOwner } = setupHarness();
    const owner = await initOwner();

    const invRes = await req(`/api/trips/${owner.trip.id}/invites`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { expiresInMinutes: 10, maxUses: 1, requiresApproval: true },
    });
    expect(invRes.status).toBe(200);
    const invite = (await invRes.json()) as {
      inviteId: string;
      inviteToken: string;
    };

    // Plaintext invite token must NEVER be stored in DB
    const storedInvite = raw
      .prepare('SELECT token_hash FROM trip_invites WHERE id = ?')
      .get(invite.inviteId) as { token_hash: string };
    expect(storedInvite.token_hash).not.toBe(invite.inviteToken);

    // Public preview only reveals trip name and expiry (no members or expenses)
    const previewRes = await req(
      `/api/invites/preview?token=${encodeURIComponent(invite.inviteToken)}`
    );
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as Record<string, unknown>;
    expect(preview.valid).toBe(true);
    expect(preview.tripName).toBe('2027 日本家族旅');
    expect(preview.members).toBeUndefined();
    expect(preview.expenses).toBeUndefined();

    // Family member redeems invite
    const redeemOpt = await req('/api/invites/redeem/options', {
      method: 'POST',
      body: { token: invite.inviteToken, displayName: '爸爸' },
    });
    expect(redeemOpt.status).toBe(200);
    const optData = (await redeemOpt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };

    const redeemVer = await req('/api/invites/redeem/verify', {
      method: 'POST',
      body: {
        challengeId: optData.challengeId,
        deviceLabel: 'Dad iPhone',
        response: makeFakeRegistrationResponse(
          'cred-dad-1',
          optData.options.challenge
        ),
      },
    });
    expect(redeemVer.status).toBe(200);
    const redeemBody = (await redeemVer.json()) as {
      status: string;
      approvalPollToken?: string;
      user: { id: string };
    };
    expect(redeemBody.status).toBe('pending_approval');
    expect(redeemBody.approvalPollToken).toBeTruthy();
    expect(redeemVer.headers.get('set-cookie')).toBeNull();

    // While waiting, approval-status returns pending_approval and Owner's sync-state reports pendingMemberCount = 1
    const pollBefore = await req('/api/invites/approval-status', {
      method: 'POST',
      body: { approvalPollToken: redeemBody.approvalPollToken },
    });
    expect(pollBefore.status).toBe(200);
    expect(((await pollBefore.json()) as { status: string }).status).toBe(
      'pending_approval'
    );
    const syncPending = await req(`/api/trips/${owner.trip.id}/sync-state`, {
      cookie: owner.cookie,
    });
    expect(syncPending.status).toBe(200);
    expect(
      ((await syncPending.json()) as { pendingMemberCount: number })
        .pendingMemberCount
    ).toBe(1);

    // Max uses = 1 exhausted -> second attempt blocked
    const secondPreview = await req(
      `/api/invites/preview?token=${encodeURIComponent(invite.inviteToken)}`
    );
    expect(secondPreview.status).toBe(410);

    // Pending user cannot log in yet
    const loginOpt = await req('/api/auth/login/options', { method: 'POST' });
    const loginOptData = (await loginOpt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const pendingLogin = await req('/api/auth/login/verify', {
      method: 'POST',
      body: {
        challengeId: loginOptData.challengeId,
        response: makeFakeAuthResponse('cred-dad-1', loginOptData.options.challenge),
      },
    });
    expect(pendingLogin.status).toBe(403);
    expect(((await pendingLogin.json()) as { code: string }).code).toBe(
      'PENDING_APPROVAL'
    );

    // Owner approves Dad -> Dad's approval poll token auto-exchanges into session cookie for instant Home redirect!
    const approveRes = await req(
      `/api/trips/${owner.trip.id}/members/${redeemBody.user.id}/approve`,
      { method: 'POST', cookie: owner.cookie }
    );
    expect(approveRes.status).toBe(200);

    const pollAfter = await req('/api/invites/approval-status', {
      method: 'POST',
      body: { approvalPollToken: redeemBody.approvalPollToken },
    });
    expect(pollAfter.status).toBe(200);
    expect(((await pollAfter.json()) as { status: string }).status).toBe(
      'approved'
    );
    const autoDadCookie = extractCookiePair(pollAfter);
    expect(autoDadCookie).toContain('__Host-ft_session=');
    expect((await req('/api/trips', { cookie: autoDadCookie })).status).toBe(200);
    // One-time poll token cannot be replayed
    const pollReplay = await req('/api/invites/approval-status', {
      method: 'POST',
      body: { approvalPollToken: redeemBody.approvalPollToken },
    });
    expect(pollReplay.status).toBe(410);

    const loginOpt2 = await req('/api/auth/login/options', { method: 'POST' });
    const loginOptData2 = (await loginOpt2.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const dadLogin = await req('/api/auth/login/verify', {
      method: 'POST',
      body: {
        challengeId: loginOptData2.challengeId,
        response: makeFakeAuthResponse('cred-dad-1', loginOptData2.options.challenge),
      },
    });
    expect(dadLogin.status).toBe(200);
    const dadCookie = extractCookiePair(dadLogin);

    const dadTrips = await req('/api/trips', { cookie: dadCookie });
    expect(dadTrips.status).toBe(200);

    // Test expiry + manual revoke on fresh invites
    const inv2Res = await req(`/api/trips/${owner.trip.id}/invites`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { expiresInMinutes: 10, maxUses: 2 },
    });
    const inv2 = (await inv2Res.json()) as {
      inviteId: string;
      inviteToken: string;
    };
    const revokeRes = await req(
      `/api/trips/${owner.trip.id}/invites/${inv2.inviteId}/revoke`,
      { method: 'POST', cookie: owner.cookie }
    );
    expect(revokeRes.status).toBe(200);
    expect(
      (
        await req(
          `/api/invites/preview?token=${encodeURIComponent(inv2.inviteToken)}`
        )
      ).status
    ).toBe(410);

    const inv3Res = await req(`/api/trips/${owner.trip.id}/invites`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { expiresInSeconds: 30, maxUses: 2 },
    });
    const inv3 = (await inv3Res.json()) as {
      inviteToken: string;
      expiresInSeconds: number;
    };
    expect(inv3.expiresInSeconds).toBe(30);
    advanceMs(31 * 1000);
    expect(
      (
        await req(
          `/api/invites/preview?token=${encodeURIComponent(inv3.inviteToken)}`
        )
      ).status
    ).toBe(410);
  });

  it('6. revokes lost device / member immediately, supports recovery code and Admin rebind link', async () => {
    const { req, initOwner } = setupHarness();
    const owner = await initOwner();

    // Add Mom directly (requiresApproval: false)
    const invRes = await req(`/api/trips/${owner.trip.id}/invites`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { expiresInMinutes: 10, maxUses: 1, requiresApproval: false },
    });
    const { inviteToken } = (await invRes.json()) as { inviteToken: string };

    const opt1 = await req('/api/invites/redeem/options', {
      method: 'POST',
      body: { token: inviteToken, displayName: '媽媽' },
    });
    const opt1Data = (await opt1.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const ver1 = await req('/api/invites/redeem/verify', {
      method: 'POST',
      body: {
        challengeId: opt1Data.challengeId,
        response: makeFakeRegistrationResponse(
          'cred-mom-old',
          opt1Data.options.challenge
        ),
      },
    });
    expect(ver1.status).toBe(200);
    const momData = (await ver1.json()) as { user: { id: string } };
    const momOldCookie = extractCookiePair(ver1);
    expect((await req('/api/trips', { cookie: momOldCookie })).status).toBe(200);

    // Owner revokes Mom's lost iPhone (session + passkeys)
    const revokeMom = await req(
      `/api/trips/${owner.trip.id}/members/${momData.user.id}/revoke`,
      {
        method: 'POST',
        cookie: owner.cookie,
        body: { revokePasskeys: true },
      }
    );
    expect(revokeMom.status).toBe(200);

    // Mom's existing cookie stops working immediately!
    expect((await req('/api/trips', { cookie: momOldCookie })).status).toBe(401);

    // Owner issues a time-limited rebind_passkey link for Mom's new phone
    const rebindInvRes = await req(`/api/trips/${owner.trip.id}/invites`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        purpose: 'rebind_passkey',
        targetUserId: momData.user.id,
        expiresInMinutes: 10,
      },
    });
    expect(rebindInvRes.status).toBe(200);
    const { inviteToken: rebindToken } = (await rebindInvRes.json()) as {
      inviteToken: string;
    };

    const rebindOpt = await req('/api/invites/redeem/options', {
      method: 'POST',
      body: { token: rebindToken },
    });
    const rebindOptData = (await rebindOpt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const rebindVer = await req('/api/invites/redeem/verify', {
      method: 'POST',
      body: {
        challengeId: rebindOptData.challengeId,
        deviceLabel: 'Mom New iPhone',
        response: makeFakeRegistrationResponse(
          'cred-mom-new',
          rebindOptData.options.challenge
        ),
      },
    });
    expect(rebindVer.status).toBe(200);

    // Owner recovery code works once, second use rejected
    const code = owner.recoveryCodes[0]!;
    const recOpt = await req('/api/auth/recovery/options', {
      method: 'POST',
      body: { recoveryCode: code },
    });
    expect(recOpt.status).toBe(200);
    const recOptData = (await recOpt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const recVer = await req('/api/auth/recovery/verify', {
      method: 'POST',
      body: {
        challengeId: recOptData.challengeId,
        deviceLabel: 'Owner Backup iPad',
        response: makeFakeRegistrationResponse(
          'cred-owner-backup',
          recOptData.options.challenge
        ),
      },
    });
    expect(recVer.status).toBe(200);

    const replayRec = await req('/api/auth/recovery/options', {
      method: 'POST',
      body: { recoveryCode: code },
    });
    expect(replayRec.status).toBe(401);
  });

  it('7. isolates trips, private personal expenses, idempotency keys, and brute-force rate limits', async () => {
    const { req, initOwner } = setupHarness();
    const owner = await initOwner();

    // Create Trip B with full pre-configured KRW setup (only Owner is in Trip B)
    const tripBRes = await req('/api/trips', {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        name: '個人獨旅 B',
        targetLanguage: 'ko',
        destination: '首爾・明洞',
        homeCountry: '台灣',
        defaultForeignCurrency: 'KRW',
        defaultFxRate: 0.024,
        defaultFxFeeBps: 150,
        defaultCashbackBps: 300,
        defaultCashbackShared: true,
        defaultTaxRefundBps: 700,
        customCategories: ['烤肉', '美妝', '交通'],
      },
    });
    expect(tripBRes.status).toBe(201);
    const { trip: tripB } = (await tripBRes.json()) as {
      trip: {
        id: string;
        destination: string;
        homeCountry: string;
        defaultForeignCurrency: string;
        defaultCashbackBps: number;
        defaultCashbackShared: boolean;
        defaultTaxRefundBps: number;
        customCategories: string[];
      };
    };
    expect(tripB.destination).toBe('首爾・明洞');
    expect(tripB.homeCountry).toBe('台灣');
    expect(tripB.defaultForeignCurrency).toBe('KRW');
    expect(tripB.defaultCashbackBps).toBe(300);
    expect(tripB.defaultCashbackShared).toBe(true);
    expect(tripB.defaultTaxRefundBps).toBe(700);
    expect(tripB.customCategories).toEqual(['烤肉', '美妝', '交通']);

    // Invite Sister into Trip A only
    const invRes = await req(`/api/trips/${owner.trip.id}/invites`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { expiresInMinutes: 10, maxUses: 1, requiresApproval: false },
    });
    const { inviteToken } = (await invRes.json()) as { inviteToken: string };
    const opt = await req('/api/invites/redeem/options', {
      method: 'POST',
      body: { token: inviteToken, displayName: '妹妹' },
    });
    const optData = (await opt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const ver = await req('/api/invites/redeem/verify', {
      method: 'POST',
      body: {
        challengeId: optData.challengeId,
        response: makeFakeRegistrationResponse(
          'cred-sis-1',
          optData.options.challenge
        ),
      },
    });
    const sisCookie = extractCookiePair(ver);

    // Sister cannot access Trip B
    expect(
      (await req(`/api/trips/${tripB.id}/expenses`, { cookie: sisCookie }))
        .status
    ).toBe(403);

    // Owner creates 1 shared trip expense + 1 private personal expense in Trip A
    const sharedExp = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '居酒屋晚餐',
        category: '餐飲',
        status: 'pending_split',
        visibility: 'trip',
        subtotalMinor: 12000,
        fxRate: 0.215,
        fxFeeBps: 150,
        idempotencyKey: 'idem-001',
      },
    });
    expect(sharedExp.status).toBe(201);

    // Duplicate idempotencyKey returns existing expense without double-charging
    const dupExp = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '居酒屋晚餐',
        subtotalMinor: 12000,
        fxRate: 0.215,
        idempotencyKey: 'idem-001',
      },
    });
    expect(dupExp.status).toBe(200);
    expect(((await dupExp.json()) as { deduplicated: boolean }).deduplicated).toBe(
      true
    );

    const privateExpRes = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '秘密驚喜禮物',
        status: 'personal',
        visibility: 'private',
        subtotalMinor: 8500,
        fxRate: 0.215,
      },
    });
    expect(privateExpRes.status).toBe(201);
    const { expense: privateExp } = (await privateExpRes.json()) as {
      expense: { id: string };
    };

    // Sister sees only shared expense, NOT Owner's private expense
    const sisListRes = await req(`/api/trips/${owner.trip.id}/expenses`, {
      cookie: sisCookie,
    });
    expect(sisListRes.status).toBe(200);
    const sisList = (await sisListRes.json()) as {
      expenses: Array<{ id: string }>;
    };
    expect(sisList.expenses).toHaveLength(1);
    expect(sisList.expenses.some((e) => e.id === privateExp.id)).toBe(false);

    // Direct access to Owner's private expense ID is blocked with 403
    const directPrivate = await req(
      `/api/trips/${owner.trip.id}/expenses/${privateExp.id}`,
      { cookie: sisCookie }
    );
    expect(directPrivate.status).toBe(403);

    // Recovery brute-force rate limit triggers 429 on 6th attempt
    for (let i = 0; i < 5; i += 1) {
      const r = await req('/api/auth/recovery/options', {
        method: 'POST',
        ip: '203.0.113.99',
        body: { recoveryCode: 'AAAA-BBBB-CCCC' },
      });
      expect(r.status).toBe(401);
    }
    const sixth = await req('/api/auth/recovery/options', {
      method: 'POST',
      ip: '203.0.113.99',
      body: { recoveryCode: 'AAAA-BBBB-CCCC' },
    });
    expect(sixth.status).toBe(429);
  });

  it('8. supports customizable JP/KR presets, post-purchase FX/fee/cashback/tax-refund edits, settlement marks, and export', async () => {
    const { req, raw, initOwner } = setupHarness();
    const owner = await initOwner('我', '2027 首爾家族旅');

    // Invite Dad directly
    const invRes = await req(`/api/trips/${owner.trip.id}/invites`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { expiresInMinutes: 10, maxUses: 1, requiresApproval: false },
    });
    const { inviteToken } = (await invRes.json()) as { inviteToken: string };
    const opt = await req('/api/invites/redeem/options', {
      method: 'POST',
      body: { token: inviteToken, displayName: '爸爸' },
    });
    const optData = (await opt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const ver = await req('/api/invites/redeem/verify', {
      method: 'POST',
      body: {
        challengeId: optData.challengeId,
        response: makeFakeRegistrationResponse(
          'cred-dad-kr',
          optData.options.challenge
        ),
      },
    });
    const dadCookie = extractCookiePair(ver);
    const dadUserId = ((await ver.json()) as { user: { id: string } }).user.id;

    // Live FX lookup works before auth during initial setup & after auth
    const fxRes = await req('/api/fx/latest?from=JPY&to=TWD', {
      cookie: owner.cookie,
    });
    expect(fxRes.status).toBe(200);
    const fxData = (await fxRes.json()) as { rate: number; from: string; to: string };
    expect(fxData.rate).toBe(0.2142);

    // Shares split & Exact split expenses calculate accurately
    const sharesRes = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '壽司按份數',
        category: '餐飲',
        status: 'settled_split',
        splitMode: 'shares',
        currency: 'JPY',
        subtotalMinor: 6000,
        fxRate: 0.2,
        fxFeeBps: 0,
        cashbackBps: 0,
        shares: { [owner.user.id]: 2, [dadUserId]: 1 },
      },
    });
    expect(sharesRes.status).toBe(201);
    const sharesData = (await sharesRes.json()) as {
      expense: {
        id: string;
        breakdown: { splits: Array<{ userId: string; owedBaseMinor: number }> };
      };
    };
    expect(
      sharesData.expense.breakdown.splits.find((s) => s.userId === owner.user.id)
        ?.owedBaseMinor
    ).toBe(800);
    expect(
      sharesData.expense.breakdown.splits.find((s) => s.userId === dadUserId)
        ?.owedBaseMinor
    ).toBe(400);

    const exactRes = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '藥妝指定金額',
        category: '購物藥妝',
        status: 'settled_split',
        splitMode: 'exact',
        currency: 'JPY',
        subtotalMinor: 5000,
        fxRate: 0.2,
        fxFeeBps: 0,
        cashbackBps: 0,
        exactForeignAmounts: { [owner.user.id]: 3500, [dadUserId]: 1500 },
      },
    });
    expect(exactRes.status).toBe(201);
    const exactData = (await exactRes.json()) as { expense: { id: string } };

    // Clean up temporary shares/exact test expenses before subsequent settlement assertions
    await req(`/api/trips/${owner.trip.id}/expenses/${sharesData.expense.id}`, {
      method: 'DELETE',
      cookie: owner.cookie,
    });
    await req(`/api/trips/${owner.trip.id}/expenses/${exactData.expense.id}`, {
      method: 'DELETE',
      cookie: owner.cookie,
    });

    // Regular member cannot alter financial presets (403)
    const forbiddenPreset = await req(`/api/trips/${owner.trip.id}/settings`, {
      method: 'PATCH',
      cookie: dadCookie,
      body: { defaultFxFeeBps: 0 },
    });
    expect(forbiddenPreset.status).toBe(403);

    // Owner configures KRW presets (rate 0.024, fee 1.5%, cashback 3% shared, tax refund 7%)
    const presetRes = await req(`/api/trips/${owner.trip.id}/settings`, {
      method: 'PATCH',
      cookie: owner.cookie,
      body: {
        targetLanguage: 'ko',
        defaultForeignCurrency: 'KRW',
        defaultFxRate: 0.024,
        defaultFxFeeBps: 150,
        defaultCashbackBps: 300,
        defaultCashbackShared: true,
        defaultTaxRefundBps: 700,
        customCategories: ['烤肉美食', '美妝採買', '交通', '其他'],
      },
    });
    expect(presetRes.status).toBe(200);

    // Create KRW expense inheriting trip defaults -> settled_split equally between Owner and Dad
    const createExp = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '明洞烤肉',
        category: '烤肉美食',
        status: 'settled_split',
        subtotalMinor: 100000,
        participantIds: [owner.user.id, dadUserId],
      },
    });
    expect(createExp.status).toBe(201);
    const created = (await createExp.json()) as {
      expense: {
        id: string;
        currency: string;
        fxFeeBps: number;
        cashbackBps: number;
        breakdown: { finalBaseTotalMinor: number };
      };
    };
    // 100,000 * 0.024 = 2400; +1.5% fee (36) - 3% shared cashback (72) = 2364
    expect(created.expense.currency).toBe('KRW');
    expect(created.expense.fxFeeBps).toBe(150);
    expect(created.expense.cashbackBps).toBe(300);
    expect(created.expense.breakdown.finalBaseTotalMinor).toBe(2364);

    // Verify AES-256-GCM application-layer encryption at rest in D1
    const rawExpenseRow = raw
      .prepare('SELECT title FROM expenses WHERE id = ?')
      .get(created.expense.id) as { title: string };
    expect(rawExpenseRow.title.startsWith('enc:v1:')).toBe(true);
    expect(rawExpenseRow.title).not.toContain('明洞烤肉');

    // Post-purchase edit: apply tax refund 10,000 KRW, actual bill override TWD 2,200, and pin item
    const editRes = await req(
      `/api/trips/${owner.trip.id}/expenses/${created.expense.id}`,
      {
        method: 'PATCH',
        cookie: owner.cookie,
        body: {
          taxRefundMinor: 10000,
          overrideBaseTotalMinor: 2200,
          isPinned: true,
        },
      }
    );
    expect(editRes.status).toBe(200);
    const edited = (await editRes.json()) as {
      expense: {
        isPinned: boolean;
        breakdown: { finalBaseTotalMinor: number; netForeignMinor: number };
      };
    };
    expect(edited.expense.isPinned).toBe(true);
    expect(edited.expense.breakdown.netForeignMinor).toBe(90000);
    expect(edited.expense.breakdown.finalBaseTotalMinor).toBe(2200);

    // Settlement should show Dad owes Owner NT$1,100
    const settleRes = await req(`/api/trips/${owner.trip.id}/settlement`, {
      cookie: owner.cookie,
    });
    expect(settleRes.status).toBe(200);
    const settle = (await settleRes.json()) as {
      transfers: Array<{ fromUserId: string; toUserId: string; amountBaseMinor: number }>;
    };
    expect(settle.transfers).toEqual([
      { fromUserId: dadUserId, toUserId: owner.user.id, amountBaseMinor: 1100 },
    ]);

    // Payer (Dad) CANNOT mark his own debt as paid (must be 403 recipient-only!)
    const forbiddenMark = await req(`/api/trips/${owner.trip.id}/settlement/marks`, {
      method: 'POST',
      cookie: dadCookie,
      body: {
        fromUserId: dadUserId,
        toUserId: owner.user.id,
        amountBaseMinor: 1100,
      },
    });
    expect(forbiddenMark.status).toBe(403);

    // Only recipient (Owner) can mark owed ('owed' = 已借款) or received ('paid' = 已收款)
    const owedRes = await req(`/api/trips/${owner.trip.id}/settlement/marks`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        fromUserId: dadUserId,
        toUserId: owner.user.id,
        amountBaseMinor: 1100,
        status: 'owed',
      },
    });
    expect(owedRes.status).toBe(201);
    expect(await owedRes.json()).toMatchObject({ status: 'owed' });

    // Other trip members (Dad) CAN view the settlement & owed mark transparently
    const dadViewOwed = (await (
      await req(`/api/trips/${owner.trip.id}/settlement`, { cookie: dadCookie })
    ).json()) as {
      marks: Array<{ id: string; status?: string }>;
    };
    expect(dadViewOwed.marks).toHaveLength(1);
    expect(dadViewOwed.marks[0]?.status).toBe('owed');

    // Recipient switching from 'owed' -> 'paid' replaces cleanly (no duplicate rows)
    const markRes = await req(`/api/trips/${owner.trip.id}/settlement/marks`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        fromUserId: dadUserId,
        toUserId: owner.user.id,
        amountBaseMinor: 1100,
        status: 'paid',
      },
    });
    expect(markRes.status).toBe(201);
    const { id: markId } = (await markRes.json()) as { id: string; status: string };

    const dadViewPaid = (await (
      await req(`/api/trips/${owner.trip.id}/settlement`, { cookie: dadCookie })
    ).json()) as {
      marks: Array<{ id: string; status?: string }>;
    };
    expect(dadViewPaid.marks).toHaveLength(1);
    expect(dadViewPaid.marks[0]?.status).toBe('paid');

    // Payer (Dad) CANNOT undo Owner's receipt confirmation (403)
    const forbiddenUndo = await req(
      `/api/trips/${owner.trip.id}/settlement/marks/${markId}`,
      {
        method: 'DELETE',
        cookie: dadCookie,
      }
    );
    expect(forbiddenUndo.status).toBe(403);

    // Export trip_export_v1 JSON & CSV for Dad
    const jsonExp = await req(
      `/api/trips/${owner.trip.id}/export?format=trip_export_v1`,
      { cookie: dadCookie }
    );
    expect(jsonExp.status).toBe(200);
    const jsonBody = (await jsonExp.json()) as {
      format: string;
      records: Array<{ amount: number; note: string }>;
      settlements: Array<{ type: string; amount: number }>;
    };
    expect(jsonBody.format).toBe('trip_export_v1');
    expect(jsonBody.records[0]?.amount).toBe(1100);
    expect(jsonBody.records[0]?.note).toContain('₩45,000');
    expect(jsonBody.settlements[0]).toMatchObject({ type: 'debt', amount: 1100 });

    const csvExp = await req(`/api/trips/${owner.trip.id}/export?format=csv`, {
      cookie: dadCookie,
    });
    expect(csvExp.status).toBe(200);
    const csvBytes = new Uint8Array(await csvExp.arrayBuffer());
    expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = new TextDecoder('utf-8').decode(csvBytes);
    expect(csvText).toContain('明洞烤肉');
  });

  it('9. secures private R2 receipts (magic bytes, private-expense isolation, Step-Up purge) and Gemini AI routes with rate limits', async () => {
    const { req, raw, r2Store, initOwner } = setupHarness();
    const owner = await initOwner();

    // Add Sister into Trip A
    const invRes = await req(`/api/trips/${owner.trip.id}/invites`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { expiresInMinutes: 2, maxUses: 1, requiresApproval: false },
    });
    const { inviteToken } = (await invRes.json()) as { inviteToken: string };
    const opt = await req('/api/invites/redeem/options', {
      method: 'POST',
      body: { token: inviteToken, displayName: '妹妹' },
    });
    const optData = (await opt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const ver = await req('/api/invites/redeem/verify', {
      method: 'POST',
      body: {
        challengeId: optData.challengeId,
        response: makeFakeRegistrationResponse(
          'cred-sis-r2',
          optData.options.challenge
        ),
      },
    });
    const sisCookie = extractCookiePair(ver);

    // Invalid magic bytes rejected with 400
    const badUpload = await req(`/api/trips/${owner.trip.id}/receipts`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        dataUrl: `data:image/jpeg;base64,${Buffer.from('not-an-image-payload').toString('base64')}`,
      },
    });
    expect(badUpload.status).toBe(400);

    // Valid JPEG magic bytes accepted & stored in private R2
    const fakeJpegBytes = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      0x01, 0x00, 0xff, 0xd9,
    ]);
    const jpegDataUrl = `data:image/jpeg;base64,${fakeJpegBytes.toString('base64')}`;
    const goodUpload = await req(`/api/trips/${owner.trip.id}/receipts`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { dataUrl: jpegDataUrl },
    });
    expect(goodUpload.status).toBe(201);
    const uploaded = (await goodUpload.json()) as {
      receiptId: string;
      r2Key: string;
      url: string;
    };

    // Unauthenticated access blocked
    expect((await req(uploaded.url)).status).toBe(401);

    // Attach receipt to Owner's PRIVATE expense (with itemized line item) -> verify R2 & D1 ciphertext at rest, while Sister gets 403!
    const rawR2Entry = r2Store.get(uploaded.r2Key);
    expect(rawR2Entry).toBeDefined();
    expect(rawR2Entry?.contentType).toBe('application/octet-stream');
    // Raw R2 bytes MUST start with FENC\x01 envelope instead of plaintext JPEG FF D8 FF
    expect(Array.from(rawR2Entry!.bytes.slice(0, 5))).toEqual([
      0x46, 0x45, 0x4e, 0x43, 0x01,
    ]);

    const privExp = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '私帳禮物',
        status: 'personal',
        visibility: 'private',
        splitMode: 'itemized',
        subtotalMinor: 5000,
        items: [
          {
            label: '限定抹茶禮盒',
            translatedLabel: 'Limited Matcha Gift',
            amountMinor: 5000,
            participantIds: [owner.user.id],
          },
        ],
        receiptR2Keys: [uploaded.r2Key],
      },
    });
    expect(privExp.status).toBe(201);
    const privExpBody = (await privExp.json()) as { expense: { id: string } };
    const rawItemRow = raw
      .prepare('SELECT label, translated_label FROM expense_items WHERE expense_id = ?')
      .get(privExpBody.expense.id) as { label: string; translated_label: string };
    expect(rawItemRow.label.startsWith('enc:v1:')).toBe(true);
    expect(rawItemRow.label).not.toContain('限定抹茶禮盒');
    expect(rawItemRow.translated_label.startsWith('enc:v1:')).toBe(true);

    const ownerReceiptRes = await req(uploaded.url, { cookie: owner.cookie });
    expect(ownerReceiptRes.status).toBe(200);
    expect(ownerReceiptRes.headers.get('content-type')).toBe('image/jpeg');
    const decryptedReceiptBytes = new Uint8Array(await ownerReceiptRes.arrayBuffer());
    expect(Array.from(decryptedReceiptBytes)).toEqual(Array.from(fakeJpegBytes));
    expect((await req(uploaded.url, { cookie: sisCookie })).status).toBe(403);

    // Non-Owner (member) does NOT see aiModels in GET /api/trips and CANNOT change them (403)
    const sisTripsRes = await req('/api/trips', { cookie: sisCookie });
    expect(sisTripsRes.status).toBe(200);

    // Avatar profile updates: self allowed, invalid format rejected (400), member cannot edit Owner's avatar (403), Owner can help edit member avatar (200)
    const badAvatar = await req('/api/auth/profile', {
      method: 'PATCH',
      cookie: sisCookie,
      body: { avatar: 'javascript:alert(1)' },
    });
    expect(badAvatar.status).toBe(400);

    const sisSelfAvatar = await req('/api/auth/profile', {
      method: 'PATCH',
      cookie: sisCookie,
      body: { avatar: 'preset:rose:heart' },
    });
    expect(sisSelfAvatar.status).toBe(200);

    const forbiddenOtherAvatar = await req(
      `/api/trips/${owner.trip.id}/members/${owner.user.id}/avatar`,
      {
        method: 'PATCH',
        cookie: sisCookie,
        body: { avatar: 'preset:amber:sun' },
      }
    );
    expect(forbiddenOtherAvatar.status).toBe(403);

    const sisIdForAvatar = (
      (await raw
        .prepare(
          `SELECT user_id FROM trip_members WHERE trip_id = ? AND role = 'member'`
        )
        .get(owner.trip.id)) as { user_id: string }
    ).user_id;
    // Even Owner CANNOT overwrite another member's avatar (strictly self-only: 403)
    const ownerBlockedOtherAvatar = await req(
      `/api/trips/${owner.trip.id}/members/${sisIdForAvatar}/avatar`,
      {
        method: 'PATCH',
        cookie: owner.cookie,
        body: { avatar: 'preset:emerald:cat' },
      }
    );
    expect(ownerBlockedOtherAvatar.status).toBe(403);

    const memListRes = await req(`/api/trips/${owner.trip.id}/members`, {
      cookie: owner.cookie,
    });
    const memList = (await memListRes.json()) as {
      members: Array<{ user_id: string; avatar: string }>;
    };
    expect(
      memList.members.find((m) => m.user_id === sisIdForAvatar)?.avatar
    ).toBe('preset:rose:heart');
    const sisTrips = (await sisTripsRes.json()) as {
      trips: Array<{ id: string; aiModels?: unknown }>;
    };
    expect(sisTrips.trips[0]?.aiModels).toBeUndefined();

    const sisAiErr = await req(`/api/trips/${owner.trip.id}/settings`, {
      method: 'PATCH',
      cookie: sisCookie,
      body: { aiModels: { chat: 'gemini-helium' } },
    });
    expect(sisAiErr.status).toBe(403);

    // Even a promoted co-admin CANNOT view or change AI models (strictly owner-only!)
    const sisUserId = ((await raw
      .prepare(`SELECT user_id FROM trip_members WHERE trip_id = ? AND role = 'member'`)
      .get(owner.trip.id)) as { user_id: string }).user_id;
    raw
      .prepare(`UPDATE trip_members SET role = 'admin' WHERE trip_id = ? AND user_id = ?`)
      .run(owner.trip.id, sisUserId);
    const adminTripsRes = await req('/api/trips', { cookie: sisCookie });
    const adminTrips = (await adminTripsRes.json()) as {
      trips: Array<{ id: string; aiModels?: unknown }>;
    };
    expect(adminTrips.trips[0]?.aiModels).toBeUndefined();
    const adminAiErr = await req(`/api/trips/${owner.trip.id}/settings`, {
      method: 'PATCH',
      cookie: sisCookie,
      body: { aiModels: { chat: 'gemini-4-hydrogen' } },
    });
    expect(adminAiErr.status).toBe(403);
    raw
      .prepare(`UPDATE trip_members SET role = 'member' WHERE trip_id = ? AND user_id = ?`)
      .run(owner.trip.id, sisUserId);

    // Invalid / path-traversal AI model ID rejected (400)
    const badModel = await req(`/api/trips/${owner.trip.id}/settings`, {
      method: 'PATCH',
      cookie: owner.cookie,
      body: { aiModels: { chat: '../evil-endpoint' } },
    });
    expect(badModel.status).toBe(400);

    // Owner sees aiModels in GET /api/trips and configures distinct AI models per feature
    const ownerTripsRes = await req('/api/trips', { cookie: owner.cookie });
    const ownerTrips = (await ownerTripsRes.json()) as {
      trips: Array<{ id: string; aiModels?: Record<string, string> }>;
    };
    expect(ownerTrips.trips[0]?.aiModels?.chat).toBe('gemini-4-hydrogen');
    expect(ownerTrips.trips[0]?.aiModels?.thinkingLevel).toBe('off');

    const badThinking = await req(`/api/trips/${owner.trip.id}/settings`, {
      method: 'PATCH',
      cookie: owner.cookie,
      body: { aiModels: { thinkingLevel: 'ultra' } },
    });
    expect(badThinking.status).toBe(400);

    const setModels = await req(`/api/trips/${owner.trip.id}/settings`, {
      method: 'PATCH',
      cookie: owner.cookie,
      body: {
        aiModels: {
          chat: 'gemini-4-neon',
          translate: 'gemini-4-hydrogen',
          voice: 'gemini-helium',
          parseText: 'gemini-helium',
          parseImage: 'gemini-4-hydrogen',
          thinkingLevel: 'low',
        },
      },
    });
    expect(setModels.status).toBe(200);
    const setModelsBody = (await setModels.json()) as {
      trip: { aiModels?: { thinkingLevel?: string } };
    };
    expect(setModelsBody.trip.aiModels?.thinkingLevel).toBe('low');

    // Native env.GEMINI_API_KEY fallback is disabled -> 503 AI_KEY_REQUIRED before personal key binding
    const unconfiguredAi = await req(`/api/trips/${owner.trip.id}/ai/parse-text`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { text: '拉麵 1000 日幣' },
    });
    expect(unconfiguredAi.status).toBe(503);
    expect(((await unconfiguredAi.json()) as { code: string }).code).toBe('AI_KEY_REQUIRED');

    // Owner binds their personal Gemini API Key
    const bindKeyRes = await req('/api/ai/api-key', {
      method: 'PUT',
      cookie: owner.cookie,
      body: { apiKey: 'AIzaSyTestOwnerPersonalKey1234', provider: 'gemini' },
    });
    expect(bindKeyRes.status).toBe(200);

    // Quick natural-language expense parse (/ai/parse-text) supporting multi-expense drafts
    const parseTextRes = await req(`/api/trips/${owner.trip.id}/ai/parse-text`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { text: '一蘭拉麵刷 9800 日幣大家平分，星巴克 1200 日幣' },
    });
    expect(parseTextRes.status).toBe(200);
    const parseTextData = (await parseTextRes.json()) as {
      model: string;
      draft: { title: string; subtotalMinor: number; currency: string };
      drafts: Array<{ title: string; subtotalMinor: number }>;
    };
    expect(parseTextData.model).toBe('gemini-helium');
    expect(parseTextData.draft.title).toBe('一蘭拉麵');
    expect(parseTextData.draft.subtotalMinor).toBe(9800);
    expect(parseTextData.drafts).toHaveLength(2);
    expect(parseTextData.drafts[1]?.title).toBe('星巴克咖啡');

    // Gemini AI Chat, Translate (with auto cardTitle) & Receipt Parse use exact Owner-configured models
    const chatRes = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { messages: [{ role: 'user', text: '新宿晚餐推薦' }], lang: 'ja' },
    });
    expect(chatRes.status).toBe(200);
    const chatData = (await chatRes.json()) as { reply: string; model: string };
    expect(chatData.reply).toContain('伊勢丹');
    expect(chatData.model).toBe('gemini-4-neon');

    const transRes = await req(`/api/trips/${owner.trip.id}/ai/translate`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { text: '請問 6 位大人', targetLang: 'ja', politeCard: true },
    });
    expect(transRes.status).toBe(200);
    const transData = (await transRes.json()) as {
      cardTitle: string;
      translatedText: string;
      model: string;
    };
    expect(transData.cardTitle).toBe('六位大人入座');
    expect(transData.translatedText).toContain('6名');
    expect(transData.model).toBe('gemini-4-hydrogen');

    const parseRes = await req(`/api/trips/${owner.trip.id}/ai/parse-image`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        mode: 'receipt',
        images: [{ dataUrl: jpegDataUrl }],
        hintText: '妹妹刷卡、加麵妹妹的',
      },
    });
    expect(parseRes.status).toBe(200);
    const parsed = (await parseRes.json()) as {
      model: string;
      draft: {
        paidByUserId: string | null;
        participantIds: string[];
        items: Array<{
          label: string;
          translatedLabel: string;
          participantIds: string[];
        }>;
      };
      mathCheck: { ok: boolean; mismatchMinor: number };
    };
    expect(parsed.model).toBe('gemini-4-hydrogen');
    expect(parsed.mathCheck.ok).toBe(true);
    expect(parsed.draft.paidByUserId).toBe(sisIdForAvatar);
    expect(parsed.draft.participantIds).toContain(owner.user.id);
    expect(parsed.draft.participantIds).toContain(sisIdForAvatar);
    expect(parsed.draft.items[0]?.label).toContain('天然とんこつ');
    expect(parsed.draft.items[0]?.translatedLabel).toContain('天然豚骨拉麵');
    expect(parsed.draft.items[1]?.participantIds).toEqual([sisIdForAvatar]);

    // Multimodal AI Chat with attached photo uses Owner-configured parseImage model
    const photoChatRes = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        messages: [
          { role: 'user', text: '幫我翻譯整個菜單，如果是商品請幫我介紹' },
        ],
        images: [{ dataUrl: jpegDataUrl }],
        lang: 'ja',
      },
    });
    expect(photoChatRes.status).toBe(200);
    const photoChatData = (await photoChatRes.json()) as {
      reply: string;
      model: string;
    };
    expect(photoChatData.model).toBe('gemini-4-hydrogen');

    // Voice audio translation (/ai/translate-audio) & Voice quick expense (/ai/parse-text audio) use Owner-configured voice model
    const audioTransRes = await req(
      `/api/trips/${owner.trip.id}/ai/translate-audio`,
      {
        method: 'POST',
        cookie: owner.cookie,
        body: {
          audioDataUrl: `data:audio/mp4;base64,${Buffer.from('fake-audio-bytes').toString('base64')}`,
          targetLang: 'ja',
        },
      }
    );
    expect(audioTransRes.status).toBe(200);
    const audioTransData = (await audioTransRes.json()) as {
      translatedText: string;
      model: string;
    };
    expect(audioTransData.translatedText).toContain('6名');
    expect(audioTransData.model).toBe('gemini-helium');

    const voiceParseRes = await req(
      `/api/trips/${owner.trip.id}/ai/parse-text`,
      {
        method: 'POST',
        cookie: owner.cookie,
        body: {
          audioDataUrl: `data:audio/mp4;base64,${Buffer.from('fake-voice-expense').toString('base64')}`,
        },
      }
    );
    expect(voiceParseRes.status).toBe(200);
    const voiceParseData = (await voiceParseRes.json()) as {
      draft: { title: string };
      model: string;
    };
    expect(voiceParseData.model).toBe('gemini-helium');
    expect(voiceParseData.draft.title).toBe('一蘭拉麵');

    const voiceChatRes = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        audioDataUrl: `data:audio/mp4;base64,${Buffer.from('fake-voice-question').toString('base64')}`,
        lang: 'ja',
      },
    });
    expect(voiceChatRes.status).toBe(200);
    const voiceChatData = (await voiceChatRes.json()) as {
      reply: string;
      model: string;
    };
    expect(voiceChatData.model).toBe('gemini-helium');

    // Usage logs recorded in D1 (parse-text + chat + translate + parse-image + photo-chat + audio-translate + voice-parse + voice-chat = 8)
    const usageRow = raw
      .prepare('SELECT COUNT(*) AS cnt FROM ai_usage_logs')
      .get() as { cnt: number };
    expect(usageRow.cnt).toBe(8);

    // AI usage dashboard is Owner-only
    expect(
      (await req(`/api/trips/${owner.trip.id}/ai/usage`, { cookie: sisCookie })).status
    ).toBe(403);
    const usageApiRes = await req(`/api/trips/${owner.trip.id}/ai/usage`, {
      cookie: owner.cookie,
    });
    expect(usageApiRes.status).toBe(200);
    const usageApi = (await usageApiRes.json()) as {
      totals: { calls: number; promptTokens: number; outputTokens: number };
      byModel: Array<{ model: string; calls: number }>;
    };
    expect(usageApi.totals.calls).toBe(8);
    expect(usageApi.byModel.length).toBeGreaterThan(0);

    // Per-minute AI rate limit triggers 429 on 13th call (already used 8, send 4 more -> 12 ok, 13th -> 429)
    for (let i = 0; i < 4; i += 1) {
      const ok = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
        method: 'POST',
        cookie: owner.cookie,
        body: { messages: [{ role: 'user', text: `問題 ${i}` }] },
      });
      expect(ok.status).toBe(200);
    }
    const throttled = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { messages: [{ role: 'user', text: '超過上限' }] },
    });
    expect(throttled.status).toBe(429);

    // Owner purges all trip R2 receipts -> deletedCount === 1
    const purgeRes = await req(`/api/trips/${owner.trip.id}/receipts`, {
      method: 'DELETE',
      cookie: owner.cookie,
    });
    expect(purgeRes.status).toBe(200);
    expect(((await purgeRes.json()) as { deletedCount: number }).deletedCount).toBe(
      1
    );
    expect((await req(uploaded.url, { cookie: owner.cookie })).status).toBe(404);
  });

  it('10. enforces expense update & delete permissions strictly to payer, creator, or admin/owner', async () => {
    const { req, initOwner } = setupHarness();
    const owner = await initOwner();

    // Invite Member A (Sister) and Member B (Brother)
    async function joinMember(name: string, credId: string) {
      const invRes = await req(`/api/trips/${owner.trip.id}/invites`, {
        method: 'POST',
        cookie: owner.cookie,
        body: { expiresInMinutes: 10, maxUses: 1, requiresApproval: false },
      });
      const { inviteToken } = (await invRes.json()) as { inviteToken: string };
      const opt = await req('/api/invites/redeem/options', {
        method: 'POST',
        body: { token: inviteToken, displayName: name },
      });
      const optData = (await opt.json()) as {
        challengeId: string;
        options: { challenge: string };
      };
      const ver = await req('/api/invites/redeem/verify', {
        method: 'POST',
        body: {
          challengeId: optData.challengeId,
          response: makeFakeRegistrationResponse(
            credId,
            optData.options.challenge
          ),
        },
      });
      const body = (await ver.json()) as { user: { id: string } };
      return { userId: body.user.id, cookie: extractCookiePair(ver) };
    }

    const sister = await joinMember('妹妹', 'cred-perm-sis');
    const brother = await joinMember('弟弟', 'cred-perm-bro');

    // Sister creates an expense where Brother is the payer
    const createRes = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: sister.cookie,
      body: {
        title: '弟弟先付的拉麵',
        status: 'settled_split',
        subtotalMinor: 4000,
        paidBy: brother.userId,
        participantIds: [owner.user.id, sister.userId, brother.userId],
      },
    });
    expect(createRes.status).toBe(201);
    const { expense } = (await createRes.json()) as { expense: { id: string } };

    // Create a second expense paid and created by Owner -> Sister is neither payer nor creator nor admin
    const ownerExpRes = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '團長先付的車票',
        status: 'settled_split',
        subtotalMinor: 3000,
        paidBy: owner.user.id,
        participantIds: [owner.user.id, sister.userId],
      },
    });
    expect(ownerExpRes.status).toBe(201);
    const { expense: ownerExp } = (await ownerExpRes.json()) as {
      expense: { id: string };
    };

    // Regular member (Sister) CANNOT PATCH or DELETE Owner's expense -> 403
    expect(
      (
        await req(`/api/trips/${owner.trip.id}/expenses/${ownerExp.id}`, {
          method: 'PATCH',
          cookie: sister.cookie,
          body: { title: '偷改標題' },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await req(`/api/trips/${owner.trip.id}/expenses/${ownerExp.id}`, {
          method: 'DELETE',
          cookie: sister.cookie,
        })
      ).status
    ).toBe(403);

    // Payer (Brother) CAN PATCH expense even though Sister created it -> 200
    expect(
      (
        await req(`/api/trips/${owner.trip.id}/expenses/${expense.id}`, {
          method: 'PATCH',
          cookie: brother.cookie,
          body: { title: '弟弟修正金額', subtotalMinor: 4200 },
        })
      ).status
    ).toBe(200);

    // Creator (Sister) CAN PATCH expense -> 200
    expect(
      (
        await req(`/api/trips/${owner.trip.id}/expenses/${expense.id}`, {
          method: 'PATCH',
          cookie: sister.cookie,
          body: { title: '妹妹補備註' },
        })
      ).status
    ).toBe(200);

    // Owner (admin) CAN PATCH expense -> 200
    expect(
      (
        await req(`/api/trips/${owner.trip.id}/expenses/${expense.id}`, {
          method: 'PATCH',
          cookie: owner.cookie,
          body: { title: '管理員確認' },
        })
      ).status
    ).toBe(200);

    // Payer (Brother) CAN DELETE expense -> 200
    expect(
      (
        await req(`/api/trips/${owner.trip.id}/expenses/${expense.id}`, {
          method: 'DELETE',
          cookie: brother.cookie,
        })
      ).status
    ).toBe(200);
  });

  it('11. halts all API and HTML traffic immediately with 503 when MAINTENANCE_MODE is enabled', async () => {
    const { db } = createSqliteD1();
    const app = createApp({
      now: () => new Date('2027-04-01T10:00:00.000Z'),
      webauthn: createTestWebAuthnAdapter(),
      gemini: createTestGeminiClient(),
    });
    const env: Env = {
      DB: db,
      RP_NAME: 'Family Trip 2027',
      RP_ID: 'trip.example.com',
      RP_ORIGIN: ORIGIN,
      GEMINI_MODEL: 'gemini-helium',
      MAINTENANCE_MODE: '1',
    };

    const apiRes = await app.request(`${ORIGIN}/api/health`, {}, env);
    expect(apiRes.status).toBe(503);
    expect(apiRes.headers.get('cache-control')).toBe('no-store');
    expect(((await apiRes.json()) as { code: string }).code).toBe(
      'MAINTENANCE_MODE'
    );

    const htmlRes = await app.request(`${ORIGIN}/`, {}, env);
    expect(htmlRes.status).toBe(503);
    expect(htmlRes.headers.get('content-type')).toContain('text/html');
    expect(await htmlRes.text()).toContain('系統維護中');
  });

  it('12. blocks strangers with 404 when ACCESS_GATE_KEY is set and enforces max 2 active devices per user', async () => {
    const { db } = createSqliteD1();
    const app = createApp({
      now: () => new Date('2027-04-01T10:00:00.000Z'),
      webauthn: createTestWebAuthnAdapter(),
      gemini: createTestGeminiClient(),
    });
    const env: Env = {
      DB: db,
      RP_NAME: 'Family Trip 2027',
      RP_ID: 'trip.example.com',
      RP_ORIGIN: ORIGIN,
      GEMINI_MODEL: 'gemini-helium',
      SESSION_SECRET: 'test-pepper-secret-at-least-32-chars-long',
      ACCESS_GATE_KEY: 'my-super-secret-family-gate',
    };

    // Stranger without gate cookie gets plain 404 on both page and API
    expect((await app.request(`${ORIGIN}/`, {}, env)).status).toBe(404);
    expect((await app.request(`${ORIGIN}/api/health`, {}, env)).status).toBe(404);

    // Wrong gate key still gets 404
    expect((await app.request(`${ORIGIN}/?gate=wrong`, {}, env)).status).toBe(404);

    // Valid ?gate= sets HttpOnly __Host-ft_gate cookie and 302 redirects stripping ?gate
    const gateRes = await app.request(
      `${ORIGIN}/invite?token=abc&gate=my-super-secret-family-gate`,
      {},
      env
    );
    expect(gateRes.status).toBe(302);
    expect(gateRes.headers.get('location')).toBe('/invite?token=abc');
    const gateCookie = extractCookiePair(gateRes);
    expect(gateCookie).toContain('__Host-ft_gate=');
    expect(gateRes.headers.get('set-cookie')).toContain('HttpOnly');
    expect(gateRes.headers.get('set-cookie')).toContain('Secure');

    // Subsequent API request with gate cookie passes
    const healthRes = await app.request(
      `${ORIGIN}/api/health`,
      { headers: { Cookie: gateCookie } },
      env
    );
    expect(healthRes.status).toBe(200);

    // Self-service device limit (max 3 active devices)
    const { req, initOwner } = setupHarness();
    const owner = await initOwner();

    async function addOwnDevice(credId: string) {
      const linkRes = await req('/api/auth/devices/add-link', {
        method: 'POST',
        cookie: owner.cookie,
      });
      expect(linkRes.status).toBe(200);
      const { inviteToken } = (await linkRes.json()) as { inviteToken: string };
      const optRes = await req('/api/invites/redeem/options', {
        method: 'POST',
        body: { token: inviteToken },
      });
      expect(optRes.status).toBe(200);
      const optData = (await optRes.json()) as {
        challengeId: string;
        options: { challenge: string };
      };
      const verRes = await req('/api/invites/redeem/verify', {
        method: 'POST',
        body: {
          challengeId: optData.challengeId,
          deviceLabel: credId,
          response: makeFakeRegistrationResponse(credId, optData.options.challenge),
        },
      });
      expect(verRes.status).toBe(200);
    }

    // Owner already has 1 device -> add 2nd device -> OK
    await addOwnDevice('cred-owner-2');

    // Attempting to add a 3rd device is blocked with 400 DEVICE_LIMIT_REACHED
    const fourthRes = await req('/api/auth/devices/add-link', {
      method: 'POST',
      cookie: owner.cookie,
    });
    expect(fourthRes.status).toBe(400);
    expect(((await fourthRes.json()) as { code: string }).code).toBe(
      'DEVICE_LIMIT_REACHED'
    );
  });

  it('13. Users can bind AES-256-GCM encrypted personal AI API Keys (Gemini/OpenAI/Claude) in user_ai_secrets with strict CSP/COOP headers', async () => {
    const { req, raw, initOwner } = setupHarness();
    const owner = await initOwner();

    // Strict CSP & COOP headers present on responses
    const initGet = await req('/api/ai/api-key', {
      cookie: owner.cookie,
    });
    expect(initGet.status).toBe(200);
    expect(initGet.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(initGet.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    const initData = (await initGet.json()) as {
      configured: boolean;
      last4: string | null;
    };
    expect(initData.configured).toBe(false);
    expect(initData.last4).toBeNull();

    // Bind personal OpenAI API Key (step-up active after initOwner)
    const secretKey = 'sk-proj-TestPersonalOpenAiSecretKey9876';
    const putRes = await req('/api/ai/api-key', {
      method: 'PUT',
      cookie: owner.cookie,
      body: { apiKey: secretKey, provider: 'openai' },
    });
    expect(putRes.status).toBe(200);
    const putData = (await putRes.json()) as {
      ok: boolean;
      configured: boolean;
      provider: string;
      last4: string;
    };
    expect(putData.ok).toBe(true);
    expect(putData.configured).toBe(true);
    expect(putData.provider).toBe('openai');
    expect(putData.last4).toBe('9876');

    // GET never returns plaintext or ciphertext
    const afterGet = await req('/api/ai/api-key', {
      cookie: owner.cookie,
    });
    const afterText = await afterGet.text();
    expect(afterGet.status).toBe(200);
    expect(afterText).not.toContain(secretKey);
    expect(afterText).not.toContain('enc:v1:');
    expect(afterText).toContain('9876');

    // Stored value in isolated user_ai_secrets table is AES-256-GCM encrypted (enc:v1:...)
    const storedRow = raw
      .prepare(
        `SELECT provider, encrypted_value, key_last4 FROM user_ai_secrets WHERE user_id = ?`
      )
      .get(owner.user.id) as
      | { provider: string; encrypted_value: string; key_last4: string }
      | undefined;
    expect(storedRow).toBeDefined();
    expect(storedRow?.provider).toBe('openai');
    expect(storedRow?.encrypted_value.startsWith('enc:v1:')).toBe(true);
    expect(storedRow?.encrypted_value).not.toContain(secretKey);
    expect(storedRow?.key_last4).toBe('9876');

    // GET /api/trips exposes non-sensitive aiStatus reflecting OpenAI provider
    const tripsRes = await req('/api/trips', { cookie: owner.cookie });
    const tripsData = (await tripsRes.json()) as {
      trips: Array<{
        aiStatus?: { available: boolean; provider: string; source: string; supportsAudio: boolean };
      }>;
    };
    expect(tripsData.trips[0]?.aiStatus?.available).toBe(true);
    expect(tripsData.trips[0]?.aiStatus?.provider).toBe('openai');
    expect(tripsData.trips[0]?.aiStatus?.source).toBe('personal_key');
    expect(tripsData.trips[0]?.aiStatus?.supportsAudio).toBe(false);

    // Delete personal key
    const delRes = await req('/api/ai/api-key', {
      method: 'DELETE',
      cookie: owner.cookie,
    });
    expect(delRes.status).toBe(200);
    const delData = (await delRes.json()) as { ok: boolean; configured: boolean };
    expect(delData.ok).toBe(true);
    expect(delData.configured).toBe(false);
  });

  it('14. Supports bidirectional temporary AI key lending (Pull request + Approve & Push grant) without ever exposing raw keys to borrowers', async () => {
    const { req, raw, initOwner } = setupHarness();
    const owner = await initOwner('爸爸');

    // Register Mom via Passkey and add her to the shared trip
    const momOpt = await req('/api/auth/register/options', {
      method: 'POST',
      body: { displayName: '媽媽' },
    });
    expect(momOpt.status).toBe(200);
    const momOptData = (await momOpt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const momVer = await req('/api/auth/register/verify', {
      method: 'POST',
      body: {
        challengeId: momOptData.challengeId,
        deviceLabel: 'Mom iPhone',
        response: makeFakeRegistrationResponse(
          'cred-mom-lending',
          momOptData.options.challenge
        ),
      },
    });
    expect(momVer.status).toBe(200);
    const momCookie = extractCookiePair(momVer);
    const momUser = ((await momVer.json()) as { user: { id: string } }).user;
    raw
      .prepare(
        `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at) VALUES (?, ?, 'member', 'active', ?)`
      )
      .run(owner.trip.id, momUser.id, new Date().toISOString());

    // Owner binds a personal Gemini key
    const ownerKey = 'AIzaSyOwnerSecretForLending5566';
    const bindRes = await req('/api/ai/api-key', {
      method: 'PUT',
      cookie: owner.cookie,
      body: { apiKey: ownerKey, provider: 'gemini' },
    });
    expect(bindRes.status).toBe(200);

    // Mom has no key yet -> 503 AI_KEY_REQUIRED
    const momBlocked = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: momCookie,
      body: { messages: [{ role: 'user', text: '你好' }], lang: 'ja' },
    });
    expect(momBlocked.status).toBe(503);

    // Pull flow: Mom requests temporary AI access from Owner
    const reqGrantRes = await req('/api/ai/grants/request', {
      method: 'POST',
      cookie: momCookie,
      body: { lenderUserId: owner.user.id, note: '旅途借用' },
    });
    expect(reqGrantRes.status).toBe(201);
    const reqGrantData = (await reqGrantRes.json()) as { ok: boolean; grantId: string };
    expect(reqGrantData.ok).toBe(true);

    // Owner approves the request (step-up active)
    const approveRes = await req(`/api/ai/grants/${reqGrantData.grantId}/approve`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { durationHours: 24, maxCalls: 10 },
    });
    expect(approveRes.status).toBe(200);

    // GET /api/ai/grants for Mom NEVER exposes Owner's API key
    const momGrantsRes = await req('/api/ai/grants', { cookie: momCookie });
    const momGrantsText = await momGrantsRes.text();
    expect(momGrantsRes.status).toBe(200);
    expect(momGrantsText).not.toContain(ownerKey);
    expect(momGrantsText).not.toContain('enc:v1:');

    // Mom's /api/trips shows aiStatus source='grant' with lenderName
    const momTripsRes = await req('/api/trips', { cookie: momCookie });
    const momTripsData = (await momTripsRes.json()) as {
      trips: Array<{ aiStatus?: { available: boolean; source: string; lenderName?: string } }>;
    };
    expect(momTripsData.trips[0]?.aiStatus?.available).toBe(true);
    expect(momTripsData.trips[0]?.aiStatus?.source).toBe('grant');
    expect(momTripsData.trips[0]?.aiStatus?.lenderName).toBe('爸爸');

    // Mom can now invoke AI chat via server-side proxy
    const momChatRes = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: momCookie,
      body: { messages: [{ role: 'user', text: '推薦咖啡廳' }], lang: 'ja' },
    });
    expect(momChatRes.status).toBe(200);

    // Owner revokes grant immediately -> Mom is blocked again
    const revokeRes = await req(`/api/ai/grants/${reqGrantData.grantId}/revoke`, {
      method: 'POST',
      cookie: owner.cookie,
    });
    expect(revokeRes.status).toBe(200);

    const momAfterRevoke = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: momCookie,
      body: { messages: [{ role: 'user', text: '再問一次' }], lang: 'ja' },
    });
    expect(momAfterRevoke.status).toBe(503);
  });

  it('15. Enforces 30-day absolute session cap, Owner force-logout, trip audit logs, and Web Push subscription validation', async () => {
    const { req, raw, initOwner, advanceMs, env } = setupHarness();
    env.VAPID_PUBLIC_KEY = 'B' + 'A'.repeat(86);
    env.VAPID_PRIVATE_KEY = 'A'.repeat(43);

    const owner = await initOwner('爸爸');

    // Register Mom & add her to the trip
    const momOpt = await req('/api/auth/register/options', {
      method: 'POST',
      body: { displayName: '媽媽' },
    });
    const momOptData = (await momOpt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const momVer = await req('/api/auth/register/verify', {
      method: 'POST',
      body: {
        challengeId: momOptData.challengeId,
        deviceLabel: 'Mom iPhone',
        response: makeFakeRegistrationResponse(
          'cred-mom-hardening',
          momOptData.options.challenge
        ),
      },
    });
    expect(momVer.status).toBe(200);
    const momCookie = extractCookiePair(momVer);
    const momUser = ((await momVer.json()) as { user: { id: string } }).user;
    raw
      .prepare(
        `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at) VALUES (?, ?, 'member', 'active', ?)`
      )
      .run(owner.trip.id, momUser.id, new Date().toISOString());

    // 1) Web Push subscription validation: reject non-HTTPS endpoint, accept valid HTTPS endpoint
    const badPush = await req('/api/push/subscribe', {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        endpoint: `${ORIGIN.replace('https://', 'http://')}/push/test-device-1`,
        keys: { p256dh: 'x'.repeat(64), auth: 'y'.repeat(24) },
      },
    });
    expect(badPush.status).toBe(400);

    const goodPush = await req('/api/push/subscribe', {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        endpoint: `${ORIGIN}/push/test-device-1`,
        keys: { p256dh: 'x'.repeat(64), auth: 'y'.repeat(24) },
        deviceLabel: 'Dad iPhone',
      },
    });
    expect(goodPush.status).toBe(200);
    const pushCfg = (await (await req('/api/push/config', { cookie: owner.cookie })).json()) as {
      configured: boolean;
      subscriptionCount: number;
    };
    expect(pushCfg.configured).toBe(true);
    expect(pushCfg.subscriptionCount).toBe(1);

    // 2) Trip Audit Logs: creating an expense records an audit log entry
    const expRes = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '一蘭拉麵',
        category: '餐飲',
        currency: 'JPY',
        subtotalMinor: 3000,
        fxRate: 0.215,
      },
    });
    expect(expRes.status).toBe(201);
    const auditRes = await req(`/api/trips/${owner.trip.id}/audit-logs`, {
      cookie: momCookie,
    });
    expect(auditRes.status).toBe(200);
    const auditData = (await auditRes.json()) as {
      logs: Array<{ action: string; summary: string }>;
    };
    expect(auditData.logs.some((l) => l.action === 'expense_create' && l.summary.includes('一蘭拉麵'))).toBe(true);

    // 3) Owner Panic Force-Logout: non-owner blocked, owner revokes all target sessions
    const momTryForce = await req(`/api/admin/users/${owner.user.id}/force-logout`, {
      method: 'POST',
      cookie: momCookie,
    });
    expect(momTryForce.status).toBe(403);

    const ownerForce = await req(`/api/admin/users/${momUser.id}/force-logout`, {
      method: 'POST',
      cookie: owner.cookie,
    });
    expect(ownerForce.status).toBe(200);
    const forceData = (await ownerForce.json()) as { ok: boolean; revokedCount: number };
    expect(forceData.ok).toBe(true);
    expect(forceData.revokedCount).toBeGreaterThanOrEqual(1);

    // Mom's session is now immediately invalidated
    const momAfterForce = await req('/api/trips', { cookie: momCookie });
    expect(momAfterForce.status).toBe(401);

    // 4) 30-day absolute session lifetime cap even after periodic 24h rotations
    let currentCookie = owner.cookie;
    for (let day = 0; day < 3; day += 1) {
      advanceMs(10 * 24 * 60 * 60 * 1000); // +10 days each hop (within 14d sliding window)
      const tripRes = await req('/api/trips', { cookie: currentCookie });
      if (day < 2) {
        // Day 10 & Day 20: still valid and rotated
        expect(tripRes.status).toBe(200);
        const rotatedCookie = extractCookiePair(tripRes);
        if (rotatedCookie) currentCookie = rotatedCookie;
      } else {
        // Day 30: strictly expired by 30-day absolute cap
        expect(tripRes.status).toBe(401);
      }
    }
  });

  it('16. One-time logged-in device & Passkey platform label refresh updates once and purges tracking state when set to false', async () => {
    const { raw, env, req, initOwner, advanceMs } = setupHarness();
    const owner = await initOwner();

    // Simulate v2 / legacy labels: session had " · PWA" suffix & credential had device string
    await ensurePushSubscriptionsTable(env.DB);
    raw.exec(
      `UPDATE sessions SET credential_id = NULL, device_label = 'iPhone 16/17 Pro Max · PWA'`
    );
    raw.exec(
      `UPDATE webauthn_credentials SET device_label = 'iPhone 16/17 Pro Max · PWA'`
    );
    raw.exec(
      `INSERT INTO system_settings (key, value, updated_at) VALUES ('device_label_refresh:c:legacy', '1', '2027-04-01T10:00:00.000Z')`
    );
    const sessIdRow = raw
      .prepare(`SELECT id FROM sessions WHERE revoked_at IS NULL LIMIT 1`)
      .get() as { id: string };
    raw
      .prepare(
        `INSERT INTO push_subscriptions (id, user_id, session_id, endpoint, p256dh, auth, device_label, created_at, updated_at)
         VALUES ('ps-1', ?, ?, 'https://push.example.com/1', 'p256dh-key', 'auth-key', 'iPhone 16/17 Pro Max · PWA', '2027-04-01T10:00:00.000Z', '2027-04-01T10:00:00.000Z')`
      )
      .run(owner.user.id, sessIdRow.id);

    // Unauthenticated & cross-origin requests are rejected
    const unauthRes = await req('/api/auth/devices/refresh-label', {
      method: 'POST',
      body: {
        deviceLabel: 'iPhone 16/17 Pro Max',
        platformLabel: 'Apple iCloud',
        platform: 'apple',
      },
    });
    expect(unauthRes.status).toBe(401);

    const csrfRes = await req('/api/auth/devices/refresh-label', {
      method: 'POST',
      cookie: owner.cookie,
      origin: 'https://evil.example.org',
      body: { deviceLabel: 'Hacked Device', platform: 'other' },
    });
    expect(csrfRes.status).toBe(403);

    // 1st v3 refresh sets session & push to pure device model ("iPhone 16/17 Pro Max")
    // AND sets bound Passkey platform to Keychain platform ("Apple iCloud")
    const firstRes = await req('/api/auth/devices/refresh-label', {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        deviceLabel: 'iPhone 16/17 Pro Max · PWA',
        platformLabel: 'Apple iCloud',
        platform: 'apple',
      },
    });
    expect(firstRes.status).toBe(200);
    const firstJson = (await firstRes.json()) as {
      ok: boolean;
      sessionUpdated: boolean;
      credentialUpdated: boolean;
      deviceLabel: string;
      platformLabel: string;
    };
    expect(firstJson).toMatchObject({
      ok: true,
      sessionUpdated: true,
      credentialUpdated: true,
      deviceLabel: 'iPhone 16/17 Pro Max',
      platformLabel: 'Apple iCloud',
    });

    const devicesRes = await req('/api/auth/devices', { cookie: owner.cookie });
    expect(devicesRes.status).toBe(200);
    const devicesData = (await devicesRes.json()) as {
      devices: Array<{ id: string; device_label: string }>;
      sessions: Array<{ id: string; device_label: string }>;
    };
    expect(devicesData.sessions[0]?.device_label).toBe('iPhone 16/17 Pro Max');
    expect(devicesData.devices[0]?.device_label).toBe('Apple iCloud');
    const pushRow = raw
      .prepare(`SELECT device_label FROM push_subscriptions WHERE id = 'ps-1'`)
      .get() as { device_label: string };
    expect(pushRow.device_label).toBe('iPhone 16/17 Pro Max');

    // Old pre-v3 tracking keys were also cleaned up
    const oldV2Key = raw
      .prepare(
        `SELECT COUNT(*) AS cnt FROM system_settings WHERE key = 'device_label_refresh:c:legacy'`
      )
      .get() as { cnt: number };
    expect(oldV2Key.cnt).toBe(0);

    // 2nd refresh (even after 25h session rotation!) is strictly a one-time no-op
    advanceMs(25 * 60 * 60 * 1000);
    const rotateTrigger = await req('/api/auth/status', {
      cookie: owner.cookie,
    });
    expect(rotateTrigger.status).toBe(200);
    const rotatedCookie = extractCookiePair(rotateTrigger) || owner.cookie;

    const secondRes = await req('/api/auth/devices/refresh-label', {
      method: 'POST',
      cookie: rotatedCookie,
      body: {
        deviceLabel: 'Should Not Overwrite',
        platformLabel: 'Windows Hello',
        platform: 'windows',
      },
    });
    expect(secondRes.status).toBe(200);
    const secondJson = (await secondRes.json()) as {
      ok: boolean;
      sessionUpdated: boolean;
      credentialUpdated: boolean;
    };
    expect(secondJson).toMatchObject({
      ok: true,
      sessionUpdated: false,
      credentialUpdated: false,
    });

    const afterSecondDevices = (await (
      await req('/api/auth/devices', { cookie: rotatedCookie })
    ).json()) as {
      devices: Array<{ device_label: string }>;
      sessions: Array<{ device_label: string }>;
    };
    expect(afterSecondDevices.sessions[0]?.device_label).toBe(
      'iPhone 16/17 Pro Max'
    );
    expect(afterSecondDevices.devices[0]?.device_label).toBe('Apple iCloud');

    const trackedBefore = raw
      .prepare(
        `SELECT COUNT(*) AS cnt FROM system_settings WHERE key LIKE 'device_label_refresh:%'`
      )
      .get() as { cnt: number };
    expect(trackedBefore.cnt).toBe(2);

    // Flipping enableOneTimeDeviceLabelRefresh to false completely clears D1 tracking rows
    const disabledApp = createApp({
      now: () => new Date(Date.parse('2027-04-03T12:00:00.000Z')),
      webauthn: createTestWebAuthnAdapter(),
      gemini: createTestGeminiClient(),
      enableOneTimeDeviceLabelRefresh: false,
    });
    const statusWhenFalse = await disabledApp.request(
      `${ORIGIN}/api/auth/status`,
      { headers: { Cookie: rotatedCookie } },
      env
    );
    expect(statusWhenFalse.status).toBe(200);

    const trackedAfter = raw
      .prepare(
        `SELECT COUNT(*) AS cnt FROM system_settings WHERE key LIKE 'device_label_refresh:%'`
      )
      .get() as { cnt: number };
    expect(trackedAfter.cnt).toBe(0);

    const disabledPost = await disabledApp.request(
      `${ORIGIN}/api/auth/devices/refresh-label`,
      {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          Cookie: rotatedCookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          deviceLabel: 'Ignored Label',
          platform: 'other',
        }),
      },
      env
    );
    expect(disabledPost.status).toBe(200);
    expect(await disabledPost.json()).toMatchObject({
      ok: true,
      disabled: true,
      sessionUpdated: false,
      credentialUpdated: false,
    });

    // Client localStorage cleanup removes only ft_device_label_refresh_* keys
    const memMap = new Map<string, string>([
      ['ft_device_label_refresh_v2:u1:pwa', '1'],
      ['ft_device_label_refresh_v1:u1', '1'],
      ['ft_theme_v2', 'dark'],
    ]);
    const mockStorage = {
      get length() {
        return memMap.size;
      },
      key(index: number) {
        return Array.from(memMap.keys())[index] ?? null;
      },
      removeItem(k: string) {
        memMap.delete(k);
      },
    };
    expect(clearDeviceLabelRefreshStorage(mockStorage)).toBe(2);
    expect(Array.from(memMap.keys())).toEqual(['ft_theme_v2']);
  });

  it('17. marks strictly the single earliest active session as primary when multiple devices share one synced Passkey', async () => {
    const { req, advanceMs, initOwner } = setupHarness();
    const owner = await initOwner('我', '2027 九州自由行');

    // Simulate logging in on 2 more Apple devices (iPhone PWA & Mac) using the SAME Apple Passkey ('cred-owner-1')
    advanceMs(60 * 1000);
    const opt2 = await req('/api/auth/login/options', {
      method: 'POST',
    });
    const opt2Data = (await opt2.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const ver2 = await req('/api/auth/login/verify', {
      method: 'POST',
      body: {
        challengeId: opt2Data.challengeId,
        deviceLabel: 'iPhone PWA',
        response: makeFakeAuthResponse('cred-owner-1', opt2Data.options.challenge),
      },
    });
    expect(ver2.status).toBe(200);
    const pwaCookie = extractCookiePair(ver2);

    advanceMs(60 * 1000);
    const opt3 = await req('/api/auth/login/options', {
      method: 'POST',
    });
    const opt3Data = (await opt3.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const ver3 = await req('/api/auth/login/verify', {
      method: 'POST',
      body: {
        challengeId: opt3Data.challengeId,
        deviceLabel: 'Mac',
        response: makeFakeAuthResponse('cred-owner-1', opt3Data.options.challenge),
      },
    });
    expect(ver3.status).toBe(200);
    const macCookie = extractCookiePair(ver3);

    // Inspect from Mac (3rd device): only the 1st earliest device ('Owner iPhone') has is_primary = true
    const macViewRes = await req('/api/auth/devices', { cookie: macCookie });
    expect(macViewRes.status).toBe(200);
    const macView = (await macViewRes.json()) as {
      currentIsPrimary: boolean;
      sessions: Array<{
        id: string;
        device_label: string;
        is_current: boolean;
        is_primary: boolean;
      }>;
    };
    expect(macView.currentIsPrimary).toBe(false);
    expect(macView.sessions).toHaveLength(3);
    const primarySessions = macView.sessions.filter((s) => s.is_primary);
    expect(primarySessions).toHaveLength(1);
    const earliestSession = primarySessions[0]!;
    expect(earliestSession.device_label).toBe('Owner iPhone');

    // Later synced device (Mac, even with fresh step-up from login) CANNOT kick out the earliest primary device OR another device
    const kickPrimaryAttempt = await req(
      `/api/auth/sessions/${earliestSession.id}`,
      {
        method: 'DELETE',
        cookie: macCookie,
      }
    );
    expect(kickPrimaryAttempt.status).toBe(403);
    expect(await kickPrimaryAttempt.json()).toMatchObject({
      code: 'PRIMARY_DEVICE_PROTECTED',
    });

    const pwaSession = macView.sessions.find(
      (s) => s.device_label === 'iPhone PWA'
    )!;
    const kickPeerAttempt = await req(`/api/auth/sessions/${pwaSession.id}`, {
      method: 'DELETE',
      cookie: macCookie,
    });
    expect(kickPeerAttempt.status).toBe(403);
    expect(await kickPeerAttempt.json()).toMatchObject({
      code: 'PRIMARY_DEVICE_PROTECTED',
    });

    // Even after 25h session rotation on the earliest device, it preserves created_at and stays the sole primary device
    advanceMs(25 * 60 * 60 * 1000);
    const rotateEarliest = await req('/api/auth/status', {
      cookie: owner.cookie,
    });
    expect(rotateEarliest.status).toBe(200);
    const rotatedEarliestCookie =
      extractCookiePair(rotateEarliest) || owner.cookie;

    const ownerViewRes = await req('/api/auth/devices', {
      cookie: rotatedEarliestCookie,
    });
    expect(ownerViewRes.status).toBe(200);
    const ownerView = (await ownerViewRes.json()) as {
      currentIsPrimary: boolean;
      sessions: Array<{
        id: string;
        device_label: string;
        is_current: boolean;
        is_primary: boolean;
      }>;
    };
    expect(ownerView.currentIsPrimary).toBe(true);
    expect(ownerView.sessions.filter((s) => s.is_primary)).toHaveLength(1);
    expect(ownerView.sessions.find((s) => s.is_current)?.is_primary).toBe(true);
    expect(pwaCookie).toBeTruthy();
  });

  it('18. exposes accurate stepUpExpiresAt, broadcasts live security toggles via sync-state, revokes peer sessions on Passkey revoke, and preserves push subscriptions across 24h rotation', async () => {
    const { req, initOwner, advanceMs, env } = setupHarness();
    env.VAPID_PUBLIC_KEY =
      'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
    env.VAPID_PRIVATE_KEY = 'UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls';

    const owner = await initOwner();

    // 1. Fresh owner session exposes stepUpActive = true and a valid stepUpExpiresAt
    const statusFresh = await req('/api/auth/status', { cookie: owner.cookie });
    const statusFreshBody = (await statusFresh.json()) as {
      stepUpActive: boolean;
      stepUpExpiresAt: string | null;
    };
    expect(statusFreshBody.stepUpActive).toBe(true);
    expect(typeof statusFreshBody.stepUpExpiresAt).toBe('string');

    // Subscribe owner device to Web Push
    const subRes = await req('/api/push/subscribe', {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/owner-live-push-1',
        keys: {
          p256dh:
            'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
          auth: 'tBHItJI5svbpez7KI4CCXg',
        },
        deviceLabel: 'Owner iPhone',
      },
    });
    expect(subRes.status).toBe(200);

    // Add a 2nd cross-platform Passkey credential & session ('Android Backup')
    const addLinkRes = await req('/api/auth/devices/add-link', {
      method: 'POST',
      cookie: owner.cookie,
    });
    expect(addLinkRes.status).toBe(200);
    const { inviteToken } = (await addLinkRes.json()) as { inviteToken: string };

    const bindOpt = await req('/api/invites/redeem/options', {
      method: 'POST',
      body: { token: inviteToken },
    });
    expect(bindOpt.status).toBe(200);
    const bindOptData = (await bindOpt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const bindVer = await req('/api/invites/redeem/verify', {
      method: 'POST',
      body: {
        challengeId: bindOptData.challengeId,
        deviceLabel: 'Android Backup',
        response: makeFakeRegistrationResponse(
          'cred-owner-android',
          bindOptData.options.challenge
        ),
      },
    });
    expect(bindVer.status).toBe(200);
    const androidCookie = extractCookiePair(bindVer);

    // 2. Advance past 3-minute STEP_UP_TTL_MS -> stepUpExpiresAt becomes null
    advanceMs(4 * 60 * 1000);
    const statusExpired = await req('/api/auth/status', {
      cookie: owner.cookie,
    });
    const statusExpiredBody = (await statusExpired.json()) as {
      stepUpActive: boolean;
      stepUpExpiresAt: string | null;
    };
    expect(statusExpiredBody.stepUpActive).toBe(false);
    expect(statusExpiredBody.stepUpExpiresAt).toBeNull();

    // Perform step-up and toggle loginPaused -> sync-state immediately reflects loginPaused = true
    const suOpt = await req('/api/auth/step-up/options', {
      method: 'POST',
      cookie: owner.cookie,
    });
    const suOptData = (await suOpt.json()) as {
      challengeId: string;
      options: { challenge: string };
    };
    const suVer = await req('/api/auth/step-up/verify', {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        challengeId: suOptData.challengeId,
        response: makeFakeAuthResponse('cred-owner-1', suOptData.options.challenge),
      },
    });
    expect(suVer.status).toBe(200);
    const suVerBody = (await suVer.json()) as { stepUpExpiresAt?: string };
    expect(typeof suVerBody.stepUpExpiresAt).toBe('string');

    const pauseLoginRes = await req('/api/system/login-channel', {
      method: 'PATCH',
      cookie: owner.cookie,
      body: { paused: true },
    });
    expect(pauseLoginRes.status).toBe(200);

    const syncRes = await req(`/api/trips/${owner.trip.id}/sync-state`, {
      cookie: androidCookie,
    });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as { loginPaused?: boolean };
    expect(syncBody.loginPaused).toBe(true);

    // 3. Revoking 'cred-owner-android' immediately logs out Android Backup's active session (401 on sync-state)
    const revokeCredRes = await req('/api/auth/devices/cred-owner-android', {
      method: 'DELETE',
      cookie: owner.cookie,
    });
    expect(revokeCredRes.status).toBe(200);

    const androidAfterRevoke = await req(
      `/api/trips/${owner.trip.id}/sync-state`,
      { cookie: androidCookie }
    );
    expect(androidAfterRevoke.status).toBe(401);

    // 4. Advance 25h to trigger transparent session rotation on Owner iPhone -> push subscription remains intact
    advanceMs(25 * 60 * 60 * 1000);
    const rotStatus = await req('/api/auth/status', { cookie: owner.cookie });
    expect(rotStatus.status).toBe(200);
    const rotatedCookie = extractCookiePair(rotStatus) || owner.cookie;

    const pushCfgRes = await req(
      `/api/push/config?endpoint=${encodeURIComponent('https://fcm.googleapis.com/fcm/send/owner-live-push-1')}`,
      { cookie: rotatedCookie }
    );
    expect(pushCfgRes.status).toBe(200);
    const pushCfg = (await pushCfgRes.json()) as {
      currentEndpointSubscribed: boolean;
      subscriptionCount: number;
    };
    expect(pushCfg.currentEndpointSubscribed).toBe(true);
    expect(pushCfg.subscriptionCount).toBe(1);
  });

  it('19. dispatches encrypted OS Web Push notifications to Trip Owner & Admins immediately when members join via QR invite', async () => {
    const { req, initOwner, env } = setupHarness();

    const toBase64Url = (bytes: Uint8Array) =>
      Buffer.from(bytes)
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');

    // Generate valid WebCrypto P-256 VAPID & subscriber ECDH keys
    const vapidPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const vapidPubRaw = new Uint8Array(
      await crypto.subtle.exportKey('raw', vapidPair.publicKey)
    );
    const vapidPrivJwk = await crypto.subtle.exportKey(
      'jwk',
      vapidPair.privateKey
    );
    env.VAPID_PUBLIC_KEY = toBase64Url(vapidPubRaw);
    env.VAPID_PRIVATE_KEY = vapidPrivJwk.d!;

    const subPair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    );
    const subPubRaw = new Uint8Array(
      await crypto.subtle.exportKey('raw', subPair.publicKey)
    );
    const subAuth = crypto.getRandomValues(new Uint8Array(16));

    const owner = await initOwner();
    const ownerPushEndpoint =
      'https://fcm.googleapis.com/fcm/send/owner-join-notify-1';

    const subRes = await req('/api/push/subscribe', {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        endpoint: ownerPushEndpoint,
        keys: {
          p256dh: toBase64Url(subPubRaw),
          auth: toBase64Url(subAuth),
        },
        deviceLabel: 'Owner iPhone',
      },
    });
    expect(subRes.status).toBe(200);

    const pushRequests: Array<{ url: string; init?: RequestInit }> = [];
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        pushRequests.push({ url, init });
        return new Response('', { status: 201 });
      });

    try {
      // 1. Owner generates a 30s 10-use QR code (requiresApproval = true)
      const invRes = await req(`/api/trips/${owner.trip.id}/invites`, {
        method: 'POST',
        cookie: owner.cookie,
        body: {
          purpose: 'join_trip',
          expiresInSeconds: 30,
          maxUses: 10,
          requiresApproval: true,
        },
      });
      expect(invRes.status).toBe(200);
      const { inviteToken } = (await invRes.json()) as { inviteToken: string };

      // New user scans QR & completes registration -> Owner immediately gets Web Push + sync-state pendingMemberCount = 1
      const opt1 = await req('/api/invites/redeem/options', {
        method: 'POST',
        body: { token: inviteToken, displayName: '表弟' },
      });
      expect(opt1.status).toBe(200);
      const opt1Data = (await opt1.json()) as {
        challengeId: string;
        options: { challenge: string };
      };
      const ver1 = await req('/api/invites/redeem/verify', {
        method: 'POST',
        body: {
          challengeId: opt1Data.challengeId,
          deviceLabel: 'Cousin iPhone',
          response: makeFakeRegistrationResponse(
            'cred-cousin-join-push',
            opt1Data.options.challenge
          ),
        },
      });
      expect(ver1.status).toBe(200);
      expect(pushRequests).toHaveLength(1);
      expect(pushRequests[0]!.url).toBe(ownerPushEndpoint);

      const syncAfterFirst = await req(
        `/api/trips/${owner.trip.id}/sync-state`,
        { cookie: owner.cookie }
      );
      expect(syncAfterFirst.status).toBe(200);
      expect(
        ((await syncAfterFirst.json()) as { pendingMemberCount: number })
          .pendingMemberCount
      ).toBe(1);

      // 2. Existing user (registered in another trip) scans the same 10-use QR via join-existing -> Owner gets 2nd Web Push!
      const tripBRes = await req('/api/trips', {
        method: 'POST',
        cookie: owner.cookie,
        body: { name: '另一團行程' },
      });
      const { trip: tripB } = (await tripBRes.json()) as {
        trip: { id: string };
      };
      const invB = await req(`/api/trips/${tripB.id}/invites`, {
        method: 'POST',
        cookie: owner.cookie,
        body: {
          purpose: 'join_trip',
          expiresInSeconds: 30,
          maxUses: 1,
          requiresApproval: false,
        },
      });
      const { inviteToken: tokenB } = (await invB.json()) as {
        inviteToken: string;
      };
      const opt2 = await req('/api/invites/redeem/options', {
        method: 'POST',
        body: { token: tokenB, displayName: '阿姨' },
      });
      const opt2Data = (await opt2.json()) as {
        challengeId: string;
        options: { challenge: string };
      };
      const ver2 = await req('/api/invites/redeem/verify', {
        method: 'POST',
        body: {
          challengeId: opt2Data.challengeId,
          deviceLabel: 'Aunt iPhone',
          response: makeFakeRegistrationResponse(
            'cred-aunt-existing-push',
            opt2Data.options.challenge
          ),
        },
      });
      expect(ver2.status).toBe(200);
      const auntCookie = extractCookiePair(ver2);
      // joining tripB also notified owner once (pushRequests = 2)
      expect(pushRequests).toHaveLength(2);

      // Now Aunt joins owner.trip.id via /api/invites/join-existing
      const joinExistingRes = await req('/api/invites/join-existing', {
        method: 'POST',
        cookie: auntCookie,
        body: { token: inviteToken },
      });
      expect(joinExistingRes.status).toBe(200);
      expect(pushRequests).toHaveLength(3);
      expect(pushRequests[2]!.url).toBe(ownerPushEndpoint);

      const syncAfterSecond = await req(
        `/api/trips/${owner.trip.id}/sync-state`,
        { cookie: owner.cookie }
      );
      expect(
        ((await syncAfterSecond.json()) as { pendingMemberCount: number })
          .pendingMemberCount
      ).toBe(2);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('20. closes C-01/H-01..H-11 audit findings and preserves in-place D1/R2 backward compatibility without DB reset', async () => {
    const { req, raw, r2Store, advanceMs, initOwner, env } = setupHarness();
    env.VAPID_PUBLIC_KEY = 'B' + 'A'.repeat(86);
    env.VAPID_PRIVATE_KEY = 'A'.repeat(43);
    const owner = await initOwner('系統擁有者', '2026 福岡自由行');

    // Register two regular members (Dad & Sister)
    const registerMember = async (name: string, credId: string) => {
      const opt = await req('/api/auth/register/options', {
        method: 'POST',
        body: { displayName: name },
      });
      const optData = (await opt.json()) as {
        challengeId: string;
        options: { challenge: string };
      };
      const ver = await req('/api/auth/register/verify', {
        method: 'POST',
        body: {
          challengeId: optData.challengeId,
          deviceLabel: `${name} iPhone`,
          response: makeFakeRegistrationResponse(
            credId,
            optData.options.challenge
          ),
        },
      });
      expect(ver.status).toBe(200);
      const cookie = extractCookiePair(ver);
      const user = ((await ver.json()) as { user: { id: string } }).user;
      raw
        .prepare(
          `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at) VALUES (?, ?, 'member', 'active', ?)`
        )
        .run(owner.trip.id, user.id, new Date().toISOString());
      return { cookie, user };
    };

    const dad = await registerMember('爸爸', 'cred-dad-audit20');
    const sis = await registerMember('妹妹', 'cred-sis-audit20');

    // [C-01] Non-global-owner creates his own Trip B (role='owner' in Trip B, is_owner=0 globally)
    const tripBRes = await req('/api/trips', {
      method: 'POST',
      cookie: dad.cookie,
      body: { name: '爸爸的副帳本' },
    });
    expect(tripBRes.status).toBe(201);
    const { trip: tripB } = (await tripBRes.json()) as { trip: { id: string } };
    raw
      .prepare(
        `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at) VALUES (?, ?, 'member', 'active', ?)`
      )
      .run(tripB.id, owner.user.id, new Date().toISOString());
    raw
      .prepare(
        `INSERT INTO trip_members (trip_id, user_id, role, status, joined_at) VALUES (?, ?, 'member', 'active', ?)`
      )
      .run(tripB.id, sis.user.id, new Date().toISOString());

    // Non-global-owner CANNOT issue rebind_passkey for Global Owner or Sister (403)
    const hijackAttempt = await req(`/api/trips/${tripB.id}/invites`, {
      method: 'POST',
      cookie: dad.cookie,
      body: { purpose: 'rebind_passkey', targetUserId: owner.user.id },
    });
    expect(hijackAttempt.status).toBe(403);

    const peerRebindAttempt = await req(`/api/trips/${tripB.id}/invites`, {
      method: 'POST',
      cookie: dad.cookie,
      body: { purpose: 'rebind_passkey', targetUserId: sis.user.id },
    });
    expect(peerRebindAttempt.status).toBe(403);

    // Non-global-owner revoking Sister from Trip B with { revokePasskeys: true } ONLY removes her from Trip B;
    // her global session and Trip A ('2026 福岡自由行') access remain 100% alive!
    const dadRevokeSis = await req(
      `/api/trips/${tripB.id}/members/${sis.user.id}/revoke`,
      {
        method: 'POST',
        cookie: dad.cookie,
        body: { revokePasskeys: true },
      }
    );
    expect(dadRevokeSis.status).toBe(200);
    expect(
      (await req(`/api/trips/${tripB.id}/expenses`, { cookie: sis.cookie }))
        .status
    ).toBe(403);
    expect(
      (
        await req(`/api/trips/${owner.trip.id}/expenses`, {
          cookie: sis.cookie,
        })
      ).status
    ).toBe(200);

    // [H-01] & In-place R2 compatibility:
    // 1) Existing shared trip receipt remains readable (200) by all trip members
    // 2) Unattached receipt is blocked for other members (403)
    // 3) Soft-deleted private expense receipt remains blocked (403/404) & purged from R2
    const fakeJpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      0x01, 0x00, 0xff, 0xd9,
    ]);
    const jpegDataUrl = `data:image/jpeg;base64,${fakeJpeg.toString('base64')}`;

    const sharedUp = await req(`/api/trips/${owner.trip.id}/receipts`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { dataUrl: jpegDataUrl },
    });
    expect(sharedUp.status).toBe(201);
    const sharedObj = (await sharedUp.json()) as {
      r2Key: string;
      url: string;
    };

    // Before attaching to a shared expense, Sister cannot snoop Owner's unattached upload (403)
    expect((await req(sharedObj.url, { cookie: sis.cookie })).status).toBe(403);

    // Once attached to a shared trip expense ('無印良品 博多運河城店'), Sister CAN view it (200)
    const mujiExp = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '無印良品 博多運河城店',
        status: 'settled_split',
        visibility: 'trip',
        subtotalMinor: 38285,
        fxRate: 0.2,
        participantIds: [owner.user.id, dad.user.id, sis.user.id],
        receiptR2Keys: [sharedObj.r2Key],
      },
    });
    expect(mujiExp.status).toBe(201);
    const mujiBody = (await mujiExp.json()) as {
      expense: { id: string; updatedAt: string };
    };
    expect((await req(sharedObj.url, { cookie: sis.cookie })).status).toBe(200);

    // Private receipt uploaded by Owner -> attached to private expense -> deleted -> still inaccessible!
    const privUp = await req(`/api/trips/${owner.trip.id}/receipts`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { dataUrl: jpegDataUrl },
    });
    const privObj = (await privUp.json()) as { r2Key: string; url: string };
    const privExp = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '私人底片',
        status: 'personal',
        visibility: 'private',
        subtotalMinor: 6930,
        fxRate: 0.2,
        receiptR2Keys: [privObj.r2Key],
      },
    });
    expect(privExp.status).toBe(201);
    const privExpId = (
      (await privExp.json()) as { expense: { id: string } }
    ).expense.id;

    const delPriv = await req(
      `/api/trips/${owner.trip.id}/expenses/${privExpId}`,
      { method: 'DELETE', cookie: owner.cookie }
    );
    expect(delPriv.status).toBe(200);
    expect(r2Store.has(privObj.r2Key)).toBe(false);
    expect((await req(privObj.url, { cookie: sis.cookie })).status).toBe(403);

    // [H-09] Cross-user idempotencyKey isolation & [H-11] Optimistic locking 409 CONFLICT_UPDATED
    const idemDad = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: dad.cookie,
      body: {
        title: '爸爸拉麵',
        subtotalMinor: 1200,
        fxRate: 0.2,
        idempotencyKey: 'shared-uuid-key',
      },
    });
    const idemSis = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: sis.cookie,
      body: {
        title: '妹妹甜點',
        subtotalMinor: 800,
        fxRate: 0.2,
        idempotencyKey: 'shared-uuid-key',
      },
    });
    expect(idemDad.status).toBe(201);
    expect(idemSis.status).toBe(201);

    const stalePatch = await req(
      `/api/trips/${owner.trip.id}/expenses/${mujiExp ? mujiBody.expense.id : ''}`,
      {
        method: 'PATCH',
        cookie: owner.cookie,
        body: {
          title: '過期版本更新',
          expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
        },
      }
    );
    expect(stalePatch.status).toBe(409);

    // [M-03] Legacy plaintext audit_logs row + newly encrypted audit_logs row both read cleanly!
    raw
      .prepare(
        `INSERT INTO audit_logs (id, trip_id, actor_user_id, actor_name, action, target_id, summary, created_at)
         VALUES ('legacy-audit-1', ?, ?, '系統擁有者', 'expense_create', 'old-1', '舊版明文紀錄：今治浴巾', '2026-12-21T14:17:00.000Z')`
      )
      .run(owner.trip.id, owner.user.id);
    const auditLogsRes = await req(
      `/api/trips/${owner.trip.id}/audit-logs`,
      { cookie: sis.cookie }
    );
    expect(auditLogsRes.status).toBe(200);
    const auditLogsBody = (await auditLogsRes.json()) as {
      logs: Array<{ id: string; summary: string }>;
    };
    expect(
      auditLogsBody.logs.some((l) => l.summary.includes('舊版明文紀錄：今治浴巾'))
    ).toBe(true);
    expect(
      auditLogsBody.logs.some((l) =>
        l.summary.includes('無印良品 博多運河城店')
      )
    ).toBe(true);

    // [H-04] Untrusted Web Push SSRF domain rejected (400) & cross-user active endpoint hijack blocked (409)
    const evilPush = await req('/api/push/subscribe', {
      method: 'POST',
      cookie: dad.cookie,
      body: {
        endpoint: 'https://evil-webhook.attacker.org/push/ssrf',
        keys: { p256dh: 'x'.repeat(64), auth: 'y'.repeat(24) },
      },
    });
    expect(evilPush.status).toBe(400);

    const fcmEndpoint = 'https://fcm.googleapis.com/fcm/send/dad-live-token-20';
    const dadSub = await req('/api/push/subscribe', {
      method: 'POST',
      cookie: dad.cookie,
      body: {
        endpoint: fcmEndpoint,
        keys: { p256dh: 'x'.repeat(64), auth: 'y'.repeat(24) },
      },
    });
    expect(dadSub.status).toBe(200);

    const sisHijackPush = await req('/api/push/subscribe', {
      method: 'POST',
      cookie: sis.cookie,
      body: {
        endpoint: fcmEndpoint,
        keys: { p256dh: 'z'.repeat(64), auth: 'w'.repeat(24) },
      },
    });
    expect(sisHijackPush.status).toBe(409);

    // [H-03] Atomic AI grant call reservation blocks concurrent overuse beyond maxCalls=2
    await req('/api/ai/api-key', {
      method: 'PUT',
      cookie: owner.cookie,
      body: { apiKey: 'AIzaSyAtomicGrantReservationKey999', provider: 'gemini' },
    });
    const pushGrantRes = await req('/api/ai/grants/push', {
      method: 'POST',
      cookie: owner.cookie,
      body: { borrowerUserId: sis.user.id, durationHours: 24, maxCalls: 2 },
    });
    expect(pushGrantRes.status).toBe(201);

    const concurrentCalls = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        req(`/api/trips/${owner.trip.id}/ai/translate`, {
          method: 'POST',
          cookie: sis.cookie,
          body: { text: `請給我水 ${n}`, targetLang: 'ja' },
        })
      )
    );
    const okCalls = concurrentCalls.filter((r) => r.status === 200).length;
    const exhaustedCalls = concurrentCalls.filter((r) => r.status === 403).length;
    expect(okCalls).toBe(2);
    expect(exhaustedCalls).toBe(2);

    // [AI Privacy & Anonymous Item Explainer]
    // 1) Owner creates a private personal expense ('秘密禮物私帳' / '秘密鑽戒') + sensitive note
    const secretPrivRes = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '秘密禮物私帳',
        status: 'personal',
        visibility: 'private',
        subtotalMinor: 15800,
        fxRate: 0.2,
        note: '絕不可外洩的私密備註999',
        items: [
          {
            id: 'sec-1',
            label: 'ﾋﾐﾂﾉﾕﾋﾞﾜ',
            translatedLabel: '秘密鑽戒',
            amountMinor: 15800,
            participantIds: [owner.user.id],
          },
        ],
      },
    });
    expect(secretPrivRes.status).toBe(201);
    const secretPrivBody = (await secretPrivRes.json()) as {
      expense: { id: string };
    };

    // Grant Dad temporary AI access from Owner -> Dad MUST NOT see Owner's private expense or any note via AI tool!
    const dadGrantPush = await req('/api/ai/grants/push', {
      method: 'POST',
      cookie: owner.cookie,
      body: { borrowerUserId: dad.user.id, durationHours: 48, maxCalls: 10 },
    });
    expect(dadGrantPush.status).toBe(201);
    const dadAiLedgerRes = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: dad.cookie,
      body: {
        messages: [{ role: 'user', text: '查帳測試：列出所有禮物與私帳' }],
      },
    });
    expect(dadAiLedgerRes.status).toBe(200);
    const dadAiBody = (await dadAiLedgerRes.json()) as { reply: string };
    expect(dadAiBody.reply).not.toContain('秘密禮物私帳');
    expect(dadAiBody.reply).not.toContain('秘密鑽戒');
    expect(dadAiBody.reply).not.toContain('絕不可外洩的私密備註999');
    expect(dadAiBody.reply).toContain('無印良品 博多運河城店');

    // Owner querying his own AI chat ledger tool CAN see his own personal expense (still without sensitive raw note)
    const ownerAiLedgerRes = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        messages: [{ role: 'user', text: '查帳測試：找我買的禮物' }],
      },
    });
    expect(ownerAiLedgerRes.status).toBe(200);
    const ownerAiBody = (await ownerAiLedgerRes.json()) as { reply: string };
    expect(ownerAiBody.reply).toContain('秘密禮物私帳');
    expect(ownerAiBody.reply).toContain('秘密鑽戒');
    expect(ownerAiBody.reply).not.toContain('絕不可外洩的私密備註999');

    // 2) Anonymous /ai/explain-item works for trip member (200)
    const explainRes = await req(`/api/trips/${owner.trip.id}/ai/explain-item`, {
      method: 'POST',
      cookie: dad.cookie,
      body: {
        storeName: '松本清',
        originalLabel: 'ｱﾘﾅﾐﾝEXﾌﾟﾗｽ 270T',
        translatedLabel: '合利他命 EX Plus',
        currency: 'JPY',
        amountMinor: 5980,
      },
    });
    expect(explainRes.status).toBe(200);
    const explainBody = (await explainRes.json()) as { explanation: string };
    expect(explainBody.explanation.length).toBeGreaterThan(0);

    // 3) Read-only propose_expense_edit: RBAC enforcement + Before/After diff + zero silent DB mutation
    const filmExpRes = await req(`/api/trips/${owner.trip.id}/expenses`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        title: '底片專賣店',
        category: '購物藥妝',
        status: 'settled_split',
        visibility: 'trip',
        paidBy: owner.user.id,
        splitMode: 'equal',
        participantIds: [owner.user.id, dad.user.id],
        currency: 'JPY',
        subtotalMinor: 6930,
        fxRate: 0.2,
      },
    });
    expect(filmExpRes.status).toBe(201);
    const filmExpBody = (await filmExpRes.json()) as {
      expense: { id: string };
    };
    const filmExpId = filmExpBody.expense.id;

    // 3a) Dad (regular member, neither payer nor creator) CANNOT propose edit on Owner's expense
    const dadUnauthorizedProposal = await req(
      `/api/trips/${owner.trip.id}/ai/chat`,
      {
        method: 'POST',
        cookie: dad.cookie,
        body: {
          messages: [
            {
              role: 'user',
              text: `改帳測試:${JSON.stringify({
                expenseId: filmExpId,
                subtotalMinor: 100,
              })}`,
            },
          ],
        },
      }
    );
    expect(dadUnauthorizedProposal.status).toBe(200);
    const dadUnauthJson = (await dadUnauthorizedProposal.json()) as {
      reply: string;
      proposedEdit?: unknown;
    };
    expect(dadUnauthJson.proposedEdit).toBeUndefined();
    expect(dadUnauthJson.reply).toContain('無法修改此筆消費');

    // 3b) Dad CANNOT probe or propose edit on Owner's private expense
    const dadPrivateProbe = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: dad.cookie,
      body: {
        messages: [
          {
            role: 'user',
            text: `改帳測試:${JSON.stringify({
              expenseId: secretPrivBody.expense.id,
              title: '偷改私帳',
            })}`,
          },
        ],
      },
    });
    expect(dadPrivateProbe.status).toBe(200);
    const dadPrivProbeJson = (await dadPrivateProbe.json()) as {
      reply: string;
      proposedEdit?: unknown;
    };
    expect(dadPrivProbeJson.proposedEdit).toBeUndefined();
    expect(dadPrivProbeJson.reply).not.toContain('秘密禮物私帳');

    // 3c) Owner proposes edit -> receives exact Before/After without mutating D1 until PATCH confirm
    const ownerProposalRes = await req(`/api/trips/${owner.trip.id}/ai/chat`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        messages: [
          {
            role: 'user',
            text: `改帳測試:${JSON.stringify({
              expenseId: filmExpId,
              paidByMember: dad.user.displayName,
              category: '伴手禮',
              subtotalMinor: 7200,
              summary: '改由爸爸先付並更新金額',
            })}`,
          },
        ],
      },
    });
    expect(ownerProposalRes.status).toBe(200);
    const ownerProposalJson = (await ownerProposalRes.json()) as {
      reply: string;
      proposedEdit?: {
        expenseId: string;
        summary: string;
        before: { paidBy: string | null; category: string; subtotalMinor: number };
        after: { paidBy: string | null; category: string; subtotalMinor: number };
        patchPayload: Record<string, unknown>;
      };
    };
    expect(ownerProposalJson.proposedEdit).toBeDefined();
    expect(ownerProposalJson.proposedEdit!.before.paidBy).toBe(owner.user.id);
    expect(ownerProposalJson.proposedEdit!.before.category).toBe('購物藥妝');
    expect(ownerProposalJson.proposedEdit!.before.subtotalMinor).toBe(6930);
    expect(ownerProposalJson.proposedEdit!.after.paidBy).toBe(dad.user.id);
    expect(ownerProposalJson.proposedEdit!.after.category).toBe('伴手禮');
    expect(ownerProposalJson.proposedEdit!.after.subtotalMinor).toBe(7200);

    // D1 MUST remain untouched prior to explicit user confirmation!
    const verifyUnchangedRes = await req(
      `/api/trips/${owner.trip.id}/expenses/${filmExpId}`,
      { cookie: owner.cookie }
    );
    expect(verifyUnchangedRes.status).toBe(200);
    const verifyUnchangedBody = (await verifyUnchangedRes.json()) as {
      expense: { paidBy: string | null; category: string; subtotalMinor: number };
    };
    expect(verifyUnchangedBody.expense.paidBy).toBe(owner.user.id);
    expect(verifyUnchangedBody.expense.category).toBe('購物藥妝');
    expect(verifyUnchangedBody.expense.subtotalMinor).toBe(6930);

    // User clicks Confirm -> PATCH applies patchPayload cleanly
    const applyPatchRes = await req(
      `/api/trips/${owner.trip.id}/expenses/${filmExpId}`,
      {
        method: 'PATCH',
        cookie: owner.cookie,
        body: ownerProposalJson.proposedEdit!.patchPayload,
      }
    );
    expect(applyPatchRes.status).toBe(200);
    const appliedBody = (await applyPatchRes.json()) as {
      expense: { paidBy: string | null; category: string; subtotalMinor: number };
    };
    expect(appliedBody.expense.paidBy).toBe(dad.user.id);
    expect(appliedBody.expense.category).toBe('伴手禮');
    expect(appliedBody.expense.subtotalMinor).toBe(7200);

    // [H-02] After 24h rotation, an old in-flight token returns 401 WITHOUT Set-Cookie: Max-Age=0
    advanceMs(25 * 60 * 60 * 1000);
    const winRot = await req('/api/trips', { cookie: dad.cookie });
    expect(winRot.status).toBe(200);
    const rotatedDadCookie = extractCookiePair(winRot);
    expect(rotatedDadCookie).toContain('__Host-ft_session=');

    const lateInFlight = await req('/api/trips', { cookie: dad.cookie });
    expect(lateInFlight.status).toBe(401);
    expect(lateInFlight.headers.get('set-cookie') ?? '').not.toContain(
      'Max-Age=0'
    );
    expect((await req('/api/trips', { cookie: rotatedDadCookie })).status).toBe(
      200
    );
  });
});
