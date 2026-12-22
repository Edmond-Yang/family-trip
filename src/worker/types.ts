import type {
  AuthenticationResponseJSON,
  AuthenticatorTransportFuture,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';

export interface Env {
  ASSETS?: Fetcher;
  DB: D1Database;
  RECEIPTS_BUCKET?: R2Bucket;
  RP_NAME: string;
  RP_ID?: string;
  RP_ORIGIN?: string;
  GEMINI_MODEL: string;
  DEFAULT_FX_FEE_BPS?: string;
  GEMINI_API_KEY?: string;
  SESSION_SECRET?: string;
  DATA_ENCRYPTION_KEY?: string;
}

export interface AuthUser {
  id: string;
  displayName: string;
  isOwner: boolean;
  status: 'active' | 'pending_approval' | 'disabled';
}

export interface AuthSession {
  id: string;
  userId: string;
  deviceLabel: string;
  rotatedAt: string;
  stepUpVerifiedAt: string | null;
  expiresAt: string;
}

export interface AppVariables {
  authUser: AuthUser | null;
  authSession: AuthSession | null;
}

export interface WebAuthnAdapter {
  generateRegistrationOptions(params: {
    rpName: string;
    rpID: string;
    userIdBytes: Uint8Array<ArrayBuffer>;
    userName: string;
    userDisplayName: string;
    excludeCredentialIds?: string[];
  }): Promise<PublicKeyCredentialCreationOptionsJSON>;

  verifyRegistrationResponse(params: {
    response: RegistrationResponseJSON;
    expectedChallenge: string;
    expectedOrigin: string;
    expectedRPID: string;
  }): Promise<{
    verified: boolean;
    credential?: {
      id: string;
      publicKey: Uint8Array;
      counter: number;
      transports: AuthenticatorTransportFuture[];
    };
  }>;

  generateAuthenticationOptions(params: {
    rpID: string;
    allowCredentials?: Array<{
      id: string;
      transports?: AuthenticatorTransportFuture[];
    }>;
  }): Promise<PublicKeyCredentialRequestOptionsJSON>;

  verifyAuthenticationResponse(params: {
    response: AuthenticationResponseJSON;
    expectedChallenge: string;
    expectedOrigin: string;
    expectedRPID: string;
    credential: {
      id: string;
      publicKey: Uint8Array<ArrayBuffer>;
      counter: number;
      transports: AuthenticatorTransportFuture[];
    };
  }): Promise<{
    verified: boolean;
    newCounter?: number;
  }>;
}

export type AiThinkingLevel = 'off' | 'low' | 'medium' | 'high';

export interface GeminiGenerateParams {
  model: string;
  apiKey: string;
  systemInstruction: string;
  parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
  >;
  expectJson?: boolean;
  thinkingLevel?: AiThinkingLevel;
}

export interface GeminiGenerateResult {
  text: string;
  promptTokens: number;
  outputTokens: number;
}

export interface GeminiClient {
  generate(params: GeminiGenerateParams): Promise<GeminiGenerateResult>;
}

import type { FxClient } from './fx';

export interface AppDeps {
  now: () => Date;
  webauthn: WebAuthnAdapter;
  gemini: GeminiClient;
  fx?: FxClient;
}
