function num(envKey: string, fallback: string): number {
  const raw = process.env[envKey] ?? fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : Number(fallback);
}

/**
 * Tarif OCR tergantung provider. Key generik `OCR_*` menang; `GEMINI_*` tetap
 * dibaca sebagai fallback supaya deployment yang masih memakai nama lama tidak
 * tiba-tiba menghitung biaya dengan tarif default.
 */
function rate(primary: string, legacy: string, fallback: string): number {
  return num(primary, process.env[legacy] ?? fallback);
}

export function estimateCostIdr(inputTokens: number, outputTokens: number): number {
  const inputUsdPer1M = rate('OCR_INPUT_RATE_USD_PER_1M', 'GEMINI_INPUT_RATE_USD_PER_1M', '1.50');
  const outputUsdPer1M = rate('OCR_OUTPUT_RATE_USD_PER_1M', 'GEMINI_OUTPUT_RATE_USD_PER_1M', '7.50');
  const usdIdr = num('USD_IDR_RATE', '18000');
  const usd = (inputTokens * inputUsdPer1M + outputTokens * outputUsdPer1M) / 1_000_000;
  return Math.round(usd * usdIdr);
}

export function pricingSnapshot() {
  return {
    inputUsdPer1M: rate('OCR_INPUT_RATE_USD_PER_1M', 'GEMINI_INPUT_RATE_USD_PER_1M', '1.50'),
    outputUsdPer1M: rate('OCR_OUTPUT_RATE_USD_PER_1M', 'GEMINI_OUTPUT_RATE_USD_PER_1M', '7.50'),
    usdIdr: num('USD_IDR_RATE', '18000'),
  };
}
