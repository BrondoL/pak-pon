import type { MenuRef } from './prompts';
import type { ScanNotaResult } from './ocr-shared';
import { scanNotaGoogle } from './ocr-google';
import { scanNotaCommandCode } from './ocr-commandcode';

export type { ScanAttempt, ScanMeta, ScanNotaResult } from './ocr-shared';

export type OcrProvider = 'google' | 'commandcode';

/**
 * Provider dipilih lewat env supaya rollback cukup ganti env + deploy, tanpa
 * ubah kode. Default `google` = jalur lama, jadi deploy pertama tidak
 * mengubah perilaku sampai `OCR_PROVIDER=commandcode` dipasang.
 */
export function activeProvider(): OcrProvider {
  return process.env.OCR_PROVIDER === 'commandcode' ? 'commandcode' : 'google';
}

export async function scanNota(
  base64Image: string,
  mimeType: string,
  menus: MenuRef[]
): Promise<ScanNotaResult> {
  return activeProvider() === 'commandcode'
    ? scanNotaCommandCode(base64Image, mimeType, menus)
    : scanNotaGoogle(base64Image, mimeType, menus);
}
