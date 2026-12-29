import { buildScanResponseSchema, buildScanSchema, OCR_SYSTEM_PROMPT, repairTruncatedJson, type MenuRef } from './prompts';
import { EMPTY_RESULT, truncate, type ScanAttempt, type ScanNotaResult } from './ocr-shared';

// CommandCode Provider API memakai schema OpenAI Chat Completions.
// Model default = Gemini 3.8 Flash: satu-satunya kandidat yang lolos benchmark
// 2026-12-06 dengan akurasi terbaik (diff 2,2 dari 10 nota) DAN latency tercepat
// (3,9 dtk). Model lain 4-12x lebih murah tapi akurasi/latency lebih buruk.
const DEFAULT_MODEL = 'google/gemini-3.8-flash';
const DEFAULT_BASE_URL = 'https://api.commandcode.ai/provider/v1';

// Batas OpenAI untuk `stop`: 4. Gemini native boleh 5, tapi proxy menolak 5.
export const CMD_STOP_SEQUENCES = ['0000000', '1111111', '8888888', '9999999'];

// 3.8 dengan reasoning 'low' bisa memakai 1.100+ token thinking sebelum
// menulis konten (terukur 2026-12-06: 1.149 thinking → JSON terpotong di cap
// 1.200). Cap ini fuse, bukan budget: biaya mengikuti token yang benar-benar
// dipakai, jadi 2.048 hanya menaikkan worst case, bukan rata-rata.
export const MAX_OUTPUT_TOKENS = 2048;

const REQUEST_TIMEOUT_MS = 30_000;

export function commandCodeModel(): string {
  return process.env.CMD_OCR_MODEL ?? DEFAULT_MODEL;
}

export type CcUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  completion_tokens_details?: { reasoning_tokens?: number };
};

export type MappedUsage = {
  input_tokens?: number;
  output_tokens?: number;
  thoughts_tokens?: number;
  total_tokens?: number;
};

export function mapUsage(usage: CcUsage | null | undefined): MappedUsage {
  if (!usage) return {};
  return {
    input_tokens: usage.prompt_tokens,
    output_tokens: usage.completion_tokens,
    thoughts_tokens: usage.completion_tokens_details?.reasoning_tokens ?? 0,
    total_tokens: usage.total_tokens,
  };
}

export function mapFinishReason(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const normalized = raw.toLowerCase();
  if (normalized === 'stop' || normalized === 'end_turn') return 'STOP';
  if (normalized === 'length' || normalized === 'max_tokens') return 'MAX_TOKENS';
  return raw.toUpperCase();
}

/**
 * Model lewat proxy kadang membungkus JSON dengan code fence. Hanya strip
 * kalau seluruh string memang satu blok fence, supaya JSON yang sah tidak
 * ikut diubah.
 */
export function stripJsonFences(text: string): string {
  const match = text.match(/^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/);
  return match ? match[1] : text;
}

export type CommandCodeBody = {
  model: string;
  messages: Array<{
    role: 'user';
    content: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
  }>;
  response_format: {
    type: 'json_schema';
    json_schema: { name: string; schema: Record<string, unknown>; strict: boolean };
  };
  reasoning_effort: 'low';
  stop: string[];
  max_tokens: number;
};

export function buildCommandCodeBody(args: {
  base64Image: string;
  mimeType: string;
  menus: MenuRef[];
  model?: string;
}): CommandCodeBody {
  return {
    model: args.model ?? commandCodeModel(),
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: OCR_SYSTEM_PROMPT },
          { type: 'image_url', image_url: { url: `data:${args.mimeType};base64,${args.base64Image}` } },
        ],
      },
    ],
    response_format: {
      type: 'json_schema',
      // `strict: true` mensyaratkan semua properti required + additionalProperties
      // false; schema kita punya field opsional, jadi pakai false.
      json_schema: { name: 'nota_scan', schema: buildScanResponseSchema(args.menus), strict: false },
    },
    // 'minimal' dan 'off' ditolak model ini; 'low' level terendah yang diterima
    // dan pada benchmark thinking-nya 0 untuk mayoritas nota.
    reasoning_effort: 'low',
    stop: CMD_STOP_SEQUENCES,
    max_tokens: MAX_OUTPUT_TOKENS,
  };
}

type CcResponse = {
  choices?: Array<{ finish_reason?: string; message?: { content?: string } }>;
  usage?: CcUsage;
  error?: { message?: string; type?: string };
};

export async function scanNotaCommandCode(
  base64Image: string,
  mimeType: string,
  menus: MenuRef[]
): Promise<ScanNotaResult> {
  const schema = buildScanSchema(menus);
  const model = commandCodeModel();
  const attempts: ScanAttempt[] = [];
  const t0 = Date.now();
  const attempt: ScanAttempt = { model, duration_ms: 0, outcome: 'success' };

  const apiKey = process.env.CMD_API_KEY;
  if (!apiKey) {
    attempt.duration_ms = Date.now() - t0;
    attempt.outcome = 'api_error';
    attempt.error_message = 'CMD_API_KEY belum di-set';
    attempts.push(attempt);
    return { result: EMPTY_RESULT, meta: { attempts, final_model: null, fell_back: false } };
  }

  const endpoint = `${(process.env.CMD_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '')}/chat/completions`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        // Provider API mewajibkan session ID per percakapan (sejak 23 Des 2026).
        // Satu scan = satu percakapan baru, jadi UUID baru tiap request.
        'CommandCode-Session-Id': crypto.randomUUID(),
      },
      body: JSON.stringify(buildCommandCodeBody({ base64Image, mimeType, menus, model })),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    attempt.duration_ms = Date.now() - t0;
    attempt.outcome = 'api_error';
    attempt.error_message = err instanceof Error ? err.message : String(err);
    attempts.push(attempt);
    return { result: EMPTY_RESULT, meta: { attempts, final_model: null, fell_back: false } };
  }

  let rawBody: string;
  try {
    rawBody = await response.text();
  } catch (err) {
    attempt.duration_ms = Date.now() - t0;
    attempt.outcome = 'api_error';
    attempt.error_message = err instanceof Error ? err.message : String(err);
    attempts.push(attempt);
    return { result: EMPTY_RESULT, meta: { attempts, final_model: null, fell_back: false } };
  }

  attempt.duration_ms = Date.now() - t0;

  let payload: CcResponse | null = null;
  try {
    payload = JSON.parse(rawBody) as CcResponse;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload) {
    attempt.outcome = 'api_error';
    attempt.error_message = truncate(payload?.error?.message ?? (rawBody || `HTTP ${response.status}`));
    attempts.push(attempt);
    return { result: EMPTY_RESULT, meta: { attempts, final_model: null, fell_back: false } };
  }

  const choice = payload.choices?.[0];
  attempt.finish_reason = mapFinishReason(choice?.finish_reason);
  Object.assign(attempt, mapUsage(payload.usage));

  const content = choice?.message?.content;
  if (!content) {
    attempt.outcome = 'empty_response';
    attempts.push(attempt);
    return { result: EMPTY_RESULT, meta: { attempts, final_model: null, fell_back: false } };
  }

  const text = stripJsonFences(content);
  attempt.raw_text_preview = truncate(text);

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch (err) {
    const repaired = repairTruncatedJson(text);
    if (repaired) {
      try {
        parsedJson = JSON.parse(repaired);
        attempt.recovered_from_truncation = true;
      } catch {
        attempt.outcome = 'invalid_json';
        attempt.error_message = err instanceof Error ? err.message : String(err);
        attempts.push(attempt);
        return { result: EMPTY_RESULT, meta: { attempts, final_model: null, fell_back: false } };
      }
    } else {
      attempt.outcome = 'invalid_json';
      attempt.error_message = err instanceof Error ? err.message : String(err);
      attempts.push(attempt);
      return { result: EMPTY_RESULT, meta: { attempts, final_model: null, fell_back: false } };
    }
  }

  const parsed = schema.safeParse(parsedJson);
  if (!parsed.success) {
    attempt.outcome = 'schema_mismatch';
    attempt.schema_issues = parsed.error.issues.slice(0, 6);
    attempts.push(attempt);
    return { result: EMPTY_RESULT, meta: { attempts, final_model: null, fell_back: false } };
  }

  attempt.items_count = parsed.data.items.length;
  attempt.handwritten_total = parsed.data.handwritten_total;
  attempts.push(attempt);

  return { result: parsed.data, meta: { attempts, final_model: model, fell_back: false } };
}
