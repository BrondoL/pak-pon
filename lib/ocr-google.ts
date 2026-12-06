import { GoogleGenAI, ThinkingLevel, type Schema } from '@google/genai';
import { buildScanSchema, buildScanResponseSchema, OCR_SYSTEM_PROMPT, repairTruncatedJson, type MenuRef } from './prompts';
import { EMPTY_RESULT, truncate, type ScanAttempt, type ScanNotaResult } from './ocr-shared';

// Single model only — fallback Pro dihapus per plan 2026-06-30.
const MODEL = process.env.GEMINI_FAST_MODEL ?? 'gemini-3.5-flash';

export async function scanNotaGoogle(
  base64Image: string,
  mimeType: string,
  menus: MenuRef[]
): Promise<ScanNotaResult> {
  // Dibuat di dalam fungsi supaya deployment yang hanya memakai provider
  // CommandCode tidak butuh GEMINI_API_KEY sama sekali.
  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  const schema = buildScanSchema(menus);
  const responseSchema = buildScanResponseSchema(menus);
  const attempts: ScanAttempt[] = [];

  const t0 = Date.now();
  const attempt: ScanAttempt = {
    model: MODEL,
    duration_ms: 0,
    outcome: 'success',
  };

  let response;
  try {
    response = await client.models.generateContent({
      model: MODEL,
      contents: [
        {
          role: 'user',
          parts: [
            { text: OCR_SYSTEM_PROMPT },
            { inlineData: { mimeType, data: base64Image } },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        // SDK's Schema type is narrower than our plain JSON object; the shape is
        // validated by buildScanSchema + Zod on the response side.
        responseSchema: responseSchema as unknown as Schema,
        // Hard cap output — safety fuse buat runaway generation (2026-07-11 anomaly:
        // model degenerate loop di field `tn` sampai 65k tok, bill 40× normal).
        // Dinaikkan 700 → 2048 per 2026-12-06: Gemini 3.8 dengan thinking LOW
        // bisa memakai 1.100+ token thinking sebelum menulis konten, sehingga cap
        // kecil memotong JSON dan seluruh scan hilang. Cap = fuse, bukan budget;
        // biaya mengikuti token yang benar-benar dipakai.
        maxOutputTokens: 2048,
        // Emergency brake untuk degenerate loop: begitu model print 7 digit sama
        // berturut, generation langsung STOP (bukan MAX_TOKENS) — bill terpotong
        // di ~50 tok bukan 685. Real content ga akan pernah punya 7 run (total
        // rupiah max 6 digit, nomor meja max 3 char, qty single digit).
        // ⚠️ Gemini API hard limit: max 5 stopSequences.
        stopSequences: ['0000000', '1111111', '8888888', '9999999', '2222222'],
        // Gemini 3.8 MENOLAK `minimal` (400 INVALID_ARGUMENT); LOW adalah level
        // terendah yang diterima. Pada 3.5 LOW juga valid, hanya lebih mahal
        // sedikit — jalur ini sekarang fallback, bukan default.
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
  } catch (err) {
    attempt.duration_ms = Date.now() - t0;
    attempt.outcome = 'api_error';
    attempt.error_message = err instanceof Error ? err.message : String(err);
    attempts.push(attempt);
    return { result: EMPTY_RESULT, meta: { attempts, final_model: null, fell_back: false } };
  }

  attempt.duration_ms = Date.now() - t0;
  attempt.finish_reason = response.candidates?.[0]?.finishReason;

  const usage = response.usageMetadata;
  if (usage) {
    // Gemini 3.x menagih thoughtsTokenCount di tarif output. Roll ke
    // output_tokens supaya cocok dengan dashboard Google; simpan mentahnya
    // di thoughts_tokens untuk visibilitas.
    const candidates = usage.candidatesTokenCount ?? 0;
    const thoughts = usage.thoughtsTokenCount ?? 0;
    attempt.input_tokens = usage.promptTokenCount;
    attempt.output_tokens = candidates + thoughts;
    attempt.thoughts_tokens = thoughts;
    attempt.total_tokens = usage.totalTokenCount;
  }

  const text = response.text;
  if (!text) {
    attempt.outcome = 'empty_response';
    attempts.push(attempt);
    return { result: EMPTY_RESULT, meta: { attempts, final_model: null, fell_back: false } };
  }

  attempt.raw_text_preview = truncate(text);

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch (err) {
    // MAX_TOKENS truncation di string field yg looping → coba salvage sebelum
    // pass EMPTY_RESULT.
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

  return {
    result: parsed.data,
    meta: { attempts, final_model: MODEL, fell_back: false },
  };
}
