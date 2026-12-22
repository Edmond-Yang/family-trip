import type {
  AiThinkingLevel,
  GeminiClient,
  GeminiGenerateParams,
  GeminiGenerateResult,
} from './types';

interface GeminiApiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
    finishReason?: string;
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
  error?: {
    message?: string;
  };
}

/**
 * Maps Owner-configured thinkingLevel ('off' | 'low' | 'medium' | 'high')
 * to the exact thinkingConfig supported by each Gemini model family.
 * Defaults to 'off' (disabled / minimal latency).
 */
function buildThinkingConfig(
  model: string,
  level: AiThinkingLevel = 'off'
): Record<string, unknown> | undefined {
  const m = model.toLowerCase();

  // Legacy Gemini 1.5 / 2.0 do not support thinkingConfig
  if (m.includes('1.5') || m.includes('2.0')) {
    return undefined;
  }

  // Gemini 2.5 uses integer thinkingBudget (0 disables thinking on Flash)
  if (m.includes('2.5')) {
    const budgetMap: Record<AiThinkingLevel, number> = {
      off: 0,
      low: 512,
      medium: 2048,
      high: 8192,
    };
    return {
      thinkingBudget: budgetMap[level],
      includeThoughts: false,
    };
  }

  // Gemini 3.x Flash supports MINIMAL / LOW / MEDIUM / HIGH
  if (m.includes('gemini-3')) {
    const levelMap: Record<AiThinkingLevel, string> = {
      off: 'MINIMAL',
      low: 'LOW',
      medium: 'MEDIUM',
      high: 'HIGH',
    };
    return {
      thinkingLevel: levelMap[level],
      includeThoughts: false,
    };
  }

  // Gemini 4.x / Helium / Hydrogen / Neon support LOW / MEDIUM / HIGH
  const gen4Map: Record<AiThinkingLevel, string> = {
    off: 'LOW',
    low: 'LOW',
    medium: 'MEDIUM',
    high: 'HIGH',
  };
  return {
    thinkingLevel: gen4Map[level],
    includeThoughts: false,
  };
}

/**
 * Official Google Gemini REST client for Cloudflare Workers.
 * Passes API key via x-goog-api-key header (never in URL query params).
 */
export function createDefaultGeminiClient(): GeminiClient {
  return {
    async generate(params: GeminiGenerateParams): Promise<GeminiGenerateResult> {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent`;

      async function callOnce(
        thinkingConfig: Record<string, unknown> | undefined
      ): Promise<{ ok: boolean; status: number; data: GeminiApiResponse }> {
        const body: Record<string, unknown> = {
          systemInstruction: {
            parts: [{ text: params.systemInstruction }],
          },
          contents: [
            {
              role: 'user',
              parts: params.parts,
            },
          ],
          generationConfig: {
            temperature: params.expectJson ? 0.1 : 0.6,
            maxOutputTokens: params.expectJson ? 2048 : 4096,
            ...(params.expectJson
              ? { responseMimeType: 'application/json' }
              : {}),
            ...(thinkingConfig ? { thinkingConfig } : {}),
          },
        };

        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': params.apiKey,
          },
          body: JSON.stringify(body),
        });
        const data = (await res.json()) as GeminiApiResponse;
        return { ok: res.ok, status: res.status, data };
      }

      const initialThinking = buildThinkingConfig(
        params.model,
        params.thinkingLevel ?? 'off'
      );
      let attempt = await callOnce(initialThinking);

      // Automatic safe fallback if a specific model variant rejects MINIMAL or thinkingConfig
      if (
        !attempt.ok &&
        attempt.status === 400 &&
        initialThinking &&
        /thinking/i.test(attempt.data.error?.message ?? '')
      ) {
        if (initialThinking.thinkingLevel === 'MINIMAL') {
          attempt = await callOnce({
            thinkingLevel: 'LOW',
            includeThoughts: false,
          });
        }
        if (
          !attempt.ok &&
          attempt.status === 400 &&
          /thinking/i.test(attempt.data.error?.message ?? '')
        ) {
          attempt = await callOnce(undefined);
        }
      }

      if (!attempt.ok) {
        throw new Error(
          attempt.data.error?.message || `Gemini API 錯誤 (${attempt.status})`
        );
      }

      const text =
        attempt.data.candidates?.[0]?.content?.parts
          ?.filter((p) => !p.thought)
          .map((p) => p.text ?? '')
          .join('')
          .trim() ?? '';

      if (!text) {
        const candidate = attempt.data.candidates?.[0];
        const finishReason = candidate?.finishReason ?? 'UNKNOWN';
        const blockReason = attempt.data.promptFeedback?.blockReason;
        const thoughtsTokens = attempt.data.usageMetadata?.thoughtsTokenCount;
        console.error('Gemini empty text:', {
          model: params.model,
          finishReason,
          blockReason,
          thoughtsTokens,
        });
        throw new Error(
          `Gemini 未回傳有效內容 (model=${params.model}, finishReason=${finishReason}${blockReason ? `, block=${blockReason}` : ''})`
        );
      }

      return {
        text,
        promptTokens: attempt.data.usageMetadata?.promptTokenCount ?? 0,
        outputTokens:
          (attempt.data.usageMetadata?.candidatesTokenCount ?? 0) +
          (attempt.data.usageMetadata?.thoughtsTokenCount ?? 0),
      };
    },
  };
}
