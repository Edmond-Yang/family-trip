import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { WebAuthnAdapter } from './types';

export function createDefaultWebAuthnAdapter(): WebAuthnAdapter {
  return {
    async generateRegistrationOptions(params) {
      return generateRegistrationOptions({
        rpName: params.rpName,
        rpID: params.rpID,
        userID: params.userIdBytes,
        userName: params.userName,
        userDisplayName: params.userDisplayName,
        attestationType: 'none',
        excludeCredentials: (params.excludeCredentialIds ?? []).map((id) => ({
          id,
        })),
        authenticatorSelection: {
          residentKey: 'required',
          userVerification: 'required',
        },
      });
    },

    async verifyRegistrationResponse(params) {
      const result = await verifyRegistrationResponse({
        response: params.response,
        expectedChallenge: params.expectedChallenge,
        expectedOrigin: params.expectedOrigin,
        expectedRPID: params.expectedRPID,
        requireUserVerification: true,
      });
      if (!result.verified || !result.registrationInfo) {
        return { verified: false };
      }
      return {
        verified: true,
        credential: {
          id: result.registrationInfo.credential.id,
          publicKey: result.registrationInfo.credential.publicKey,
          counter: result.registrationInfo.credential.counter,
          transports: result.registrationInfo.credential.transports ?? [],
        },
      };
    },

    async generateAuthenticationOptions(params) {
      return generateAuthenticationOptions({
        rpID: params.rpID,
        userVerification: 'required',
        allowCredentials: params.allowCredentials,
      });
    },

    async verifyAuthenticationResponse(params) {
      const result = await verifyAuthenticationResponse({
        response: params.response,
        expectedChallenge: params.expectedChallenge,
        expectedOrigin: params.expectedOrigin,
        expectedRPID: params.expectedRPID,
        requireUserVerification: true,
        credential: {
          id: params.credential.id,
          publicKey: params.credential.publicKey,
          counter: params.credential.counter,
          transports: params.credential.transports,
        },
      });
      if (!result.verified) {
        return { verified: false };
      }
      return {
        verified: true,
        newCounter: result.authenticationInfo.newCounter,
      };
    },
  };
}
