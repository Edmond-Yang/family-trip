import type {
  AiProvider,
  AiThinkingLevel,
  AiToolHandler,
  GeminiClient,
  GeminiGenerateParams,
  GeminiGenerateResult,
} from './types';

interface GeminiResponsePart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
  [key: string]: unknown;
}

interface GeminiApiResponse {
  candidates?: Array<{
    content?: {
      role?: string;
      parts?: GeminiResponsePart[];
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

interface OpenAiToolCall {
  id?: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

interface OpenAiApiResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: OpenAiToolCall[];
    };
    finish_reason?: string;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
  error?: {
    message?: string;
  };
}

interface AnthropicContentBlock {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  [key: string]: unknown;
}

interface AnthropicApiResponse {
  content?: AnthropicContentBlock[];
  stop_reason?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
  };
  error?: {
    message?: string;
  };
}

export const AI_PROVIDER_DEFAULT_MODEL: Record<AiProvider, string> = {
  gemini: 'gemini-helium',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-haiku-latest',
};

export function normalizeAiProvider(raw: unknown): AiProvider {
  if (raw === 'openai' || raw === 'anthropic') return raw;
  return 'gemini';
}

function clampMaxToolRounds(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 4;
  return Math.max(0, Math.min(8, Math.round(raw)));
}

const AI_FETCH_TIMEOUT_MS = 45_000;

async function fetchWithAiTimeout(
  url: string,
  init: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('AI 服務回應逾時，請稍後再試');
    }
    throw new Error('AI 服務連線失敗，請檢查網路或稍後再試');
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeAiProviderError(
  providerLabel: string,
  status: number,
  rawMsg?: string
): string {
  const msg = (rawMsg || '').trim();
  if (status === 401 || status === 403 || /api.?key|permission|unauthorized|invalid_api_key|authentication/i.test(msg)) {
    return `${providerLabel} API Key 無效或權限不足，請至「個人設定 → 個人 AI 金鑰」檢查`;
  }
  if (status === 429 || /quota|rate.?limit|resource_exhausted|overloaded/i.test(msg)) {
    return `${providerLabel} API 額度或速率已達上限，請稍候再試`;
  }
  if (status === 404 || /not found|does not exist/i.test(msg)) {
    return `找不到指定的 ${providerLabel} 模型，請於行程設定切換其他模型`;
  }
  if (status === 400) {
    return `${providerLabel} 請求格式或媒體內容無法處理 (400)，請重試或更換模型`;
  }
  return `${providerLabel} 服務暫時無法回應 (${status})，請稍後再試`;
}

async function invokeToolSafely(
  handler: AiToolHandler,
  name: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  try {
    const result = await handler(name, args);
    if (result && typeof result === 'object' && !Array.isArray(result)) {
      return result;
    }
    return { result };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Tool execution failed',
    };
  }
}

function parseToolJsonArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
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

  if (m.includes('1.5') || m.includes('2.0')) {
    return undefined;
  }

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

async function generateWithGemini(
  params: GeminiGenerateParams
): Promise<GeminiGenerateResult> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent`;

  let activeThinking = buildThinkingConfig(
    params.model,
    params.thinkingLevel ?? 'off'
  );

  async function callOnce(
    contents: Array<Record<string, unknown>>,
    thinkingConfig: Record<string, unknown> | undefined,
    includeTools: boolean,
    disableToolCalls: boolean
  ): Promise<{ ok: boolean; status: number; data: GeminiApiResponse }> {
    const body: Record<string, unknown> = {
      systemInstruction: {
        parts: [{ text: params.systemInstruction }],
      },
      contents,
      generationConfig: {
        temperature: params.expectJson ? 0.1 : 0.6,
        maxOutputTokens: params.expectJson ? 8192 : 4096,
        // Gemini v1beta rejects tools + responseMimeType: 'application/json' on many models with HTTP 400
        ...(params.expectJson && !includeTools
          ? { responseMimeType: 'application/json' }
          : {}),
        ...(thinkingConfig ? { thinkingConfig } : {}),
      },
      ...(includeTools && params.tools && params.tools.length > 0
        ? {
            tools: [{ functionDeclarations: params.tools }],
            ...(disableToolCalls
              ? {
                  toolConfig: {
                    functionCallingConfig: { mode: 'NONE' },
                  },
                }
              : {}),
          }
        : {}),
    };

    const res = await fetchWithAiTimeout(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as GeminiApiResponse;
    return { ok: res.ok, status: res.status, data };
  }

  async function callWithThinkingFallback(
    contents: Array<Record<string, unknown>>,
    includeTools: boolean,
    disableToolCalls: boolean
  ): Promise<{ ok: boolean; status: number; data: GeminiApiResponse }> {
    let attempt = await callOnce(
      contents,
      activeThinking,
      includeTools,
      disableToolCalls
    );

    if (
      !attempt.ok &&
      attempt.status === 400 &&
      activeThinking &&
      /thinking/i.test(attempt.data.error?.message ?? '')
    ) {
      if (activeThinking.thinkingLevel === 'MINIMAL') {
        activeThinking = {
          thinkingLevel: 'LOW',
          includeThoughts: false,
        };
        attempt = await callOnce(
          contents,
          activeThinking,
          includeTools,
          disableToolCalls
        );
      }
      if (
        !attempt.ok &&
        attempt.status === 400 &&
        /thinking/i.test(attempt.data.error?.message ?? '')
      ) {
        activeThinking = undefined;
        attempt = await callOnce(
          contents,
          undefined,
          includeTools,
          disableToolCalls
        );
      }
    }

    return attempt;
  }

  let useTools = Boolean(
    params.tools && params.tools.length > 0 && params.onToolCall
  );
  const maxRounds = useTools ? clampMaxToolRounds(params.maxToolRounds) : 0;
  const contents: Array<Record<string, unknown>> = [
    {
      role: 'user',
      parts: params.parts,
    },
  ];

  let totalPromptTokens = 0;
  let totalOutputTokens = 0;
  let round = 0;

  while (round <= maxRounds) {
    const disableToolCalls = useTools && round >= maxRounds;
    let attempt = await callWithThinkingFallback(
      contents,
      useTools,
      disableToolCalls
    );

    // Graceful 1-time fallback without tools if Gemini rejects tools/functions with HTTP 400
    if (
      !attempt.ok &&
      attempt.status === 400 &&
      useTools &&
      round === 0 &&
      /tool|function|declaration|calling|schema|mime/i.test(
        attempt.data.error?.message ?? ''
      )
    ) {
      useTools = false;
      attempt = await callWithThinkingFallback(contents, false, false);
    } else if (
      !attempt.ok &&
      attempt.status === 400 &&
      useTools &&
      disableToolCalls &&
      /tool.?config|function.?calling/i.test(attempt.data.error?.message ?? '')
    ) {
      attempt = await callWithThinkingFallback(contents, useTools, false);
    }

    if (!attempt.ok) {
      throw new Error(
        sanitizeAiProviderError('Gemini', attempt.status, attempt.data.error?.message)
      );
    }

    totalPromptTokens += attempt.data.usageMetadata?.promptTokenCount ?? 0;
    totalOutputTokens +=
      (attempt.data.usageMetadata?.candidatesTokenCount ?? 0) +
      (attempt.data.usageMetadata?.thoughtsTokenCount ?? 0);

    const parts = attempt.data.candidates?.[0]?.content?.parts ?? [];
    const functionCalls = parts.filter(
      (p) => p.functionCall && typeof p.functionCall.name === 'string'
    );

    if (
      useTools &&
      params.onToolCall &&
      functionCalls.length > 0 &&
      round < maxRounds
    ) {
      // Preserve exact raw model parts (including thoughtSignature for Gemini 2.5/3/4)
      contents.push({
        role: 'model',
        parts,
      });

      const responseParts: Array<Record<string, unknown>> = [];
      const exhaustedNotice =
        round + 1 >= maxRounds
          ? {
              toolBudgetExhausted: true,
              instruction: params.expectJson
                ? '工具驗算已達上限，請依目前已確認結果直接輸出最終嚴格 JSON，不要再呼叫工具。'
                : '工具查詢已完成，請直接依查詢結果用自然台灣繁體中文回答旅客，不要再呼叫工具。',
            }
          : null;
      for (const part of functionCalls) {
        const fc = part.functionCall!;
        const toolName = fc.name!;
        const toolArgs =
          fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args)
            ? fc.args
            : {};
        const toolResult = await invokeToolSafely(
          params.onToolCall,
          toolName,
          toolArgs
        );
        responseParts.push({
          functionResponse: {
            ...(fc.id ? { id: fc.id } : {}),
            name: toolName,
            response: exhaustedNotice
              ? { ...toolResult, ...exhaustedNotice }
              : toolResult,
          },
        });
      }

      contents.push({
        role: 'user',
        parts: responseParts,
      });
      round += 1;
      continue;
    }

    const text = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text ?? '')
      .join('')
      .trim();

    // If tool budget exhausted and model still only emitted a functionCall with no text, fall back cleanly without tools
    if (!text && functionCalls.length > 0 && useTools) {
      useTools = false;
      const fallbackAttempt = await callWithThinkingFallback(
        [{ role: 'user', parts: params.parts }],
        false,
        false
      );
      if (fallbackAttempt.ok) {
        totalPromptTokens +=
          fallbackAttempt.data.usageMetadata?.promptTokenCount ?? 0;
        totalOutputTokens +=
          (fallbackAttempt.data.usageMetadata?.candidatesTokenCount ?? 0) +
          (fallbackAttempt.data.usageMetadata?.thoughtsTokenCount ?? 0);
        const fallbackText =
          fallbackAttempt.data.candidates?.[0]?.content?.parts
            ?.filter((p) => !p.thought && typeof p.text === 'string')
            .map((p) => p.text ?? '')
            .join('')
            .trim() ?? '';
        if (fallbackText) {
          return {
            text: fallbackText,
            promptTokens: totalPromptTokens,
            outputTokens: totalOutputTokens,
          };
        }
      }
    }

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
      promptTokens: totalPromptTokens,
      outputTokens: totalOutputTokens,
    };
  }

  throw new Error(`Gemini 工具驗算未回傳最終結果 (model=${params.model})`);
}

async function generateWithOpenAi(
  params: GeminiGenerateParams
): Promise<GeminiGenerateResult> {
  const content: Array<Record<string, unknown>> = [];
  for (const part of params.parts) {
    if ('text' in part) {
      content.push({ type: 'text', text: part.text });
    } else if (part.inlineData.mimeType.startsWith('audio/')) {
      throw new Error(
        'OpenAI 模型目前不支援直接語音輸入，請改用文字或拍照，或切換至 Gemini'
      );
    } else {
      content.push({
        type: 'image_url',
        image_url: {
          url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`,
        },
      });
    }
  }

  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: params.systemInstruction },
    { role: 'user', content },
  ];

  async function callOnce(
    currentMessages: Array<Record<string, unknown>>,
    includeTools: boolean,
    disableToolCalls: boolean
  ): Promise<{ ok: boolean; status: number; data: OpenAiApiResponse }> {
    const body: Record<string, unknown> = {
      model: params.model,
      temperature: params.expectJson ? 0.1 : 0.6,
      max_tokens: params.expectJson ? 4096 : 2048,
      messages: currentMessages,
      ...(params.expectJson && !includeTools
        ? { response_format: { type: 'json_object' } }
        : {}),
      ...(includeTools && params.tools && params.tools.length > 0
        ? {
            tools: params.tools.map((t) => ({
              type: 'function',
              function: {
                name: t.name,
                description: t.description,
                parameters: t.parameters,
              },
            })),
            ...(disableToolCalls ? { tool_choice: 'none' } : {}),
          }
        : {}),
    };

    const res = await fetchWithAiTimeout('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as OpenAiApiResponse;
    return { ok: res.ok, status: res.status, data };
  }

  let useTools = Boolean(
    params.tools && params.tools.length > 0 && params.onToolCall
  );
  const maxRounds = useTools ? clampMaxToolRounds(params.maxToolRounds) : 0;
  let totalPromptTokens = 0;
  let totalOutputTokens = 0;
  let round = 0;

  while (round <= maxRounds) {
    const disableToolCalls = useTools && round >= maxRounds;
    let attempt = await callOnce(messages, useTools, disableToolCalls);

    if (
      !attempt.ok &&
      attempt.status === 400 &&
      useTools &&
      round === 0 &&
      /tool|function|response_format|unsupported|schema/i.test(
        attempt.data.error?.message ?? ''
      )
    ) {
      useTools = false;
      attempt = await callOnce(messages, false, false);
    } else if (
      !attempt.ok &&
      attempt.status === 400 &&
      useTools &&
      disableToolCalls &&
      /tool_choice/i.test(attempt.data.error?.message ?? '')
    ) {
      attempt = await callOnce(messages, useTools, false);
    }

    if (!attempt.ok) {
      throw new Error(
        sanitizeAiProviderError('OpenAI', attempt.status, attempt.data.error?.message)
      );
    }

    totalPromptTokens += attempt.data.usage?.prompt_tokens ?? 0;
    totalOutputTokens += attempt.data.usage?.completion_tokens ?? 0;

    const msg = attempt.data.choices?.[0]?.message;
    const toolCalls = (msg?.tool_calls ?? []).filter(
      (tc) => tc.function && typeof tc.function.name === 'string'
    );

    if (
      useTools &&
      params.onToolCall &&
      toolCalls.length > 0 &&
      round < maxRounds
    ) {
      messages.push({
        role: 'assistant',
        content: msg?.content ?? null,
        tool_calls: toolCalls,
      });

      for (let i = 0; i < toolCalls.length; i += 1) {
        const tc = toolCalls[i]!;
        const toolName = tc.function!.name!;
        const toolArgs = parseToolJsonArgs(tc.function!.arguments);
        const toolResult = await invokeToolSafely(
          params.onToolCall,
          toolName,
          toolArgs
        );
        messages.push({
          role: 'tool',
          tool_call_id: tc.id || `call_${round}_${i}`,
          content: JSON.stringify(toolResult),
        });
      }

      if (round + 1 >= maxRounds) {
        messages.push({
          role: 'user',
          content: params.expectJson
            ? '工具驗算已達上限，請依目前已確認結果直接輸出最終嚴格 JSON，不要再呼叫工具。'
            : '工具查詢已完成，請直接依查詢結果用自然台灣繁體中文回答旅客，不要再呼叫工具。',
        });
      }

      round += 1;
      continue;
    }

    const text = (msg?.content ?? '').trim();
    if (!text && toolCalls.length > 0 && useTools) {
      useTools = false;
      const fallbackAttempt = await callOnce(
        [
          { role: 'system', content: params.systemInstruction },
          { role: 'user', content },
        ],
        false,
        false
      );
      if (fallbackAttempt.ok) {
        totalPromptTokens += fallbackAttempt.data.usage?.prompt_tokens ?? 0;
        totalOutputTokens +=
          fallbackAttempt.data.usage?.completion_tokens ?? 0;
        const fallbackText = (
          fallbackAttempt.data.choices?.[0]?.message?.content ?? ''
        ).trim();
        if (fallbackText) {
          return {
            text: fallbackText,
            promptTokens: totalPromptTokens,
            outputTokens: totalOutputTokens,
          };
        }
      }
    }
    if (!text) {
      throw new Error(`OpenAI 未回傳有效內容 (model=${params.model})`);
    }
    return {
      text,
      promptTokens: totalPromptTokens,
      outputTokens: totalOutputTokens,
    };
  }

  throw new Error(`OpenAI 工具驗算未回傳最終結果 (model=${params.model})`);
}

async function generateWithAnthropic(
  params: GeminiGenerateParams
): Promise<GeminiGenerateResult> {
  const content: Array<Record<string, unknown>> = [];
  for (const part of params.parts) {
    if ('text' in part) {
      content.push({ type: 'text', text: part.text });
    } else if (part.inlineData.mimeType.startsWith('audio/')) {
      throw new Error(
        'Claude 模型目前不支援直接語音輸入，請改用文字或拍照，或切換至 Gemini'
      );
    } else {
      content.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: part.inlineData.mimeType,
          data: part.inlineData.data,
        },
      });
    }
  }

  const messages: Array<Record<string, unknown>> = [{ role: 'user', content }];

  async function callOnce(
    currentMessages: Array<Record<string, unknown>>,
    includeTools: boolean,
    disableToolCalls: boolean
  ): Promise<{ ok: boolean; status: number; data: AnthropicApiResponse }> {
    const body: Record<string, unknown> = {
      model: params.model,
      max_tokens: params.expectJson ? 4096 : 2048,
      temperature: params.expectJson ? 0.1 : 0.6,
      system: params.systemInstruction,
      messages: currentMessages,
      ...(includeTools && params.tools && params.tools.length > 0
        ? {
            tools: params.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters,
            })),
            ...(disableToolCalls ? { tool_choice: { type: 'none' } } : {}),
          }
        : {}),
    };

    const res = await fetchWithAiTimeout('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': params.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as AnthropicApiResponse;
    return { ok: res.ok, status: res.status, data };
  }

  let useTools = Boolean(
    params.tools && params.tools.length > 0 && params.onToolCall
  );
  const maxRounds = useTools ? clampMaxToolRounds(params.maxToolRounds) : 0;
  let totalPromptTokens = 0;
  let totalOutputTokens = 0;
  let round = 0;

  while (round <= maxRounds) {
    const disableToolCalls = useTools && round >= maxRounds;
    let attempt = await callOnce(messages, useTools, disableToolCalls);

    if (
      !attempt.ok &&
      attempt.status === 400 &&
      useTools &&
      round === 0 &&
      /tool|input_schema|unsupported|schema/i.test(
        attempt.data.error?.message ?? ''
      )
    ) {
      useTools = false;
      attempt = await callOnce(messages, false, false);
    } else if (
      !attempt.ok &&
      attempt.status === 400 &&
      useTools &&
      disableToolCalls &&
      /tool_choice/i.test(attempt.data.error?.message ?? '')
    ) {
      attempt = await callOnce(messages, useTools, false);
    }

    if (!attempt.ok) {
      throw new Error(
        sanitizeAiProviderError('Anthropic', attempt.status, attempt.data.error?.message)
      );
    }

    totalPromptTokens += attempt.data.usage?.input_tokens ?? 0;
    totalOutputTokens += attempt.data.usage?.output_tokens ?? 0;

    const blocks = attempt.data.content ?? [];
    const toolUses = blocks.filter(
      (b) => b.type === 'tool_use' && typeof b.name === 'string'
    );

    if (
      useTools &&
      params.onToolCall &&
      toolUses.length > 0 &&
      round < maxRounds
    ) {
      messages.push({
        role: 'assistant',
        content: blocks,
      });

      const toolResultBlocks: Array<Record<string, unknown>> = [];
      for (const tu of toolUses) {
        const toolName = tu.name!;
        const toolArgs =
          tu.input && typeof tu.input === 'object' && !Array.isArray(tu.input)
            ? tu.input
            : {};
        const toolResult = await invokeToolSafely(
          params.onToolCall,
          toolName,
          toolArgs
        );
        toolResultBlocks.push({
          type: 'tool_result',
          tool_use_id: tu.id ?? '',
          content: JSON.stringify(toolResult),
        });
      }

      if (round + 1 >= maxRounds) {
        toolResultBlocks.push({
          type: 'text',
          text: params.expectJson
            ? '工具驗算已達上限，請依目前已確認結果直接輸出最終嚴格 JSON，不要再呼叫工具。'
            : '工具查詢已完成，請直接依查詢結果用自然台灣繁體中文回答旅客，不要再呼叫工具。',
        });
      }

      messages.push({
        role: 'user',
        content: toolResultBlocks,
      });
      round += 1;
      continue;
    }

    const text = blocks
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text ?? '')
      .join('')
      .trim();

    if (!text && toolUses.length > 0 && useTools) {
      useTools = false;
      const fallbackAttempt = await callOnce(
        [{ role: 'user', content }],
        false,
        false
      );
      if (fallbackAttempt.ok) {
        totalPromptTokens += fallbackAttempt.data.usage?.input_tokens ?? 0;
        totalOutputTokens += fallbackAttempt.data.usage?.output_tokens ?? 0;
        const fallbackText = (fallbackAttempt.data.content ?? [])
          .filter((b) => b.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text ?? '')
          .join('')
          .trim();
        if (fallbackText) {
          return {
            text: fallbackText,
            promptTokens: totalPromptTokens,
            outputTokens: totalOutputTokens,
          };
        }
      }
    }

    if (!text) {
      throw new Error(`Claude 未回傳有效內容 (model=${params.model})`);
    }
    return {
      text,
      promptTokens: totalPromptTokens,
      outputTokens: totalOutputTokens,
    };
  }

  throw new Error(`Claude 工具驗算未回傳最終結果 (model=${params.model})`);
}

/**
 * Multi-provider AI REST client for Cloudflare Workers (Gemini / OpenAI / Anthropic).
 * Keys are sent strictly via provider headers and never logged or placed in URLs.
 */
export function createDefaultGeminiClient(): GeminiClient {
  return {
    async generate(params: GeminiGenerateParams): Promise<GeminiGenerateResult> {
      const provider = normalizeAiProvider(params.provider);
      if (provider === 'openai') return generateWithOpenAi(params);
      if (provider === 'anthropic') return generateWithAnthropic(params);
      return generateWithGemini(params);
    },
  };
}
