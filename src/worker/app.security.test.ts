import { describe, expect, it } from 'vitest';
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { createApp } from './app';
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

  return { req, raw, r2Store: r2.store, advanceMs, initOwner, performStepUp };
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

  it('4. enforces 5-minute Step-Up Face ID for sensitive admin actions', async () => {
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

    // Only recipient (Owner) can mark received (201)
    const markRes = await req(`/api/trips/${owner.trip.id}/settlement/marks`, {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        fromUserId: dadUserId,
        toUserId: owner.user.id,
        amountBaseMinor: 1100,
      },
    });
    expect(markRes.status).toBe(201);
    const { id: markId } = (await markRes.json()) as { id: string };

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
});
