import type { ScanResult } from './prompts';

export type ScanAttempt = {
  model: string;
  duration_ms: number;
  outcome: 'success' | 'api_error' | 'empty_response' | 'invalid_json' | 'schema_mismatch';

  error_message?: string;
  raw_text_preview?: string;
  schema_issues?: unknown[];
  items_count?: number;
  handwritten_total?: number;

  input_tokens?: number;
  output_tokens?: number;
  thoughts_tokens?: number;
  total_tokens?: number;

  // Dinormalisasi ke 'STOP' / 'MAX_TOKENS' oleh tiap provider. `lib/ai-usage.ts`
  // menganggap apa pun selain STOP = anomali.
  finish_reason?: string;

  // True kalau JSON asli invalid (biasanya MAX_TOKENS truncation) tapi berhasil
  // di-salvage via repairTruncatedJson.
  recovered_from_truncation?: boolean;
};

export type ScanMeta = {
  attempts: ScanAttempt[];
  final_model: string | null;
  fell_back: boolean; // selalu false — dipertahankan supaya log shape backward-compat
};

export type ScanNotaResult = {
  result: ScanResult;
  meta: ScanMeta;
};

export const EMPTY_RESULT: ScanResult = {
  items: [],
  handwritten_total: 0,
  customer_name: null,
  table_no: null,
};

export function truncate(s: string, n = 400): string {
  return s.length > n ? s.slice(0, n) + `… [+${s.length - n} chars]` : s;
}
