import { describe, it, expect, vi, afterEach } from 'vitest';
import type { MenuRef } from './prompts';
import {
  CMD_STOP_SEQUENCES,
  MAX_OUTPUT_TOKENS,
  buildCommandCodeBody,
  mapFinishReason,
  mapUsage,
  scanNotaCommandCode,
  stripJsonFences,
} from './ocr-commandcode';

const menus: MenuRef[] = [{ id: 'a', name: 'Pecel Lele', category: 'makanan', price: 16000 }];

function fetchReturning(payload: unknown, status = 200) {
  return vi.fn(
    async () =>
      ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => JSON.stringify(payload),
      }) as unknown as Response
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('buildCommandCodeBody', () => {
  it('mengirim schema produksi, gambar, effort low, dan stop maksimal 4', () => {
    const body = buildCommandCodeBody({
      base64Image: 'AAA',
      mimeType: 'image/jpeg',
      menus,
      model: 'test/model',
    });

    expect(body.model).toBe('test/model');
    expect(body.messages[0].content[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/jpeg;base64,AAA' },
    });
    expect(body.reasoning_effort).toBe('low');
    expect(body.stop).toEqual(CMD_STOP_SEQUENCES);
    expect(body.stop.length).toBeLessThanOrEqual(4);
    expect(body.max_tokens).toBe(MAX_OUTPUT_TOKENS);

    const schema = body.response_format.json_schema.schema as {
      properties: { i: { items: { properties: { m: { enum: string[] } } } } };
    };
    expect(schema.properties.i.items.properties.m.enum).toEqual(['Pecel Lele']);
  });

  it('memakai model default saat model tidak diberikan', () => {
    vi.stubEnv('CMD_OCR_MODEL', 'google/gemini-3.8-flash');
    const body = buildCommandCodeBody({ base64Image: 'AAA', mimeType: 'image/jpeg', menus });
    expect(body.model).toBe('google/gemini-3.8-flash');
  });
});

describe('mapFinishReason', () => {
  it('menormalkan finish_reason OpenAI ke bentuk Gemini', () => {
    expect(mapFinishReason('stop')).toBe('STOP');
    expect(mapFinishReason('length')).toBe('MAX_TOKENS');
    expect(mapFinishReason(undefined)).toBeUndefined();
    expect(mapFinishReason('content_filter')).toBe('CONTENT_FILTER');
  });
});

describe('mapUsage', () => {
  it('memetakan token termasuk reasoning', () => {
    expect(
      mapUsage({
        prompt_tokens: 1500,
        completion_tokens: 40,
        total_tokens: 1540,
        completion_tokens_details: { reasoning_tokens: 5 },
      })
    ).toEqual({ input_tokens: 1500, output_tokens: 40, thoughts_tokens: 5, total_tokens: 1540 });
  });

  it('mengembalikan objek kosong tanpa usage', () => {
    expect(mapUsage(undefined)).toEqual({});
  });
});

describe('stripJsonFences', () => {
  it('membuka blok json lengkap', () => {
    expect(stripJsonFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it('membiarkan JSON mentah apa adanya', () => {
    expect(stripJsonFences('{"a":1}')).toBe('{"a":1}');
  });
});

describe('scanNotaCommandCode', () => {
  it('memetakan response sukses ke ScanResult + meta', async () => {
    vi.stubEnv('CMD_API_KEY', 'test-key');
    const fetchMock = fetchReturning({
      choices: [
        {
          finish_reason: 'stop',
          message: { content: '{"i":[{"m":"Pecel Lele","q":2}],"t":32000}' },
        },
      ],
      usage: {
        prompt_tokens: 1500,
        completion_tokens: 40,
        total_tokens: 1540,
        completion_tokens_details: { reasoning_tokens: 5 },
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await scanNotaCommandCode('AAA', 'image/jpeg', menus);

    expect(res.result.items).toMatchObject([{ menu_name: 'Pecel Lele', qty: 2 }]);
    expect(res.result.handwritten_total).toBe(32000);
    expect(res.meta.final_model).toBe('google/gemini-3.8-flash');
    expect(res.meta.attempts[0]).toMatchObject({
      outcome: 'success',
      finish_reason: 'STOP',
      input_tokens: 1500,
      output_tokens: 40,
      thoughts_tokens: 5,
      total_tokens: 1540,
      items_count: 1,
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/chat/completions');
    expect(JSON.parse(String(init.body)).reasoning_effort).toBe('low');
    const headers = init.headers as Record<string, string>;
    expect(headers['CommandCode-Session-Id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
  });

  it('memakai session id baru untuk tiap scan', async () => {
    vi.stubEnv('CMD_API_KEY', 'test-key');
    const payload = {
      choices: [{ finish_reason: 'stop', message: { content: '{"i":[],"t":0}' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    };
    const fetchMock = fetchReturning(payload);
    vi.stubGlobal('fetch', fetchMock);

    await scanNotaCommandCode('AAA', 'image/jpeg', menus);
    await scanNotaCommandCode('BBB', 'image/jpeg', menus);

    const first = (
      fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    )[1].headers as Record<string, string>;
    const second = (
      fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    )[1].headers as Record<string, string>;
    expect(first['CommandCode-Session-Id']).toBeTruthy();
    expect(second['CommandCode-Session-Id']).toBeTruthy();
    expect(first['CommandCode-Session-Id']).not.toBe(second['CommandCode-Session-Id']);
  });

  it('mengembalikan api_error (bukan throw) saat HTTP gagal', async () => {
    vi.stubEnv('CMD_API_KEY', 'test-key');
    vi.stubGlobal('fetch', fetchReturning({ error: { message: 'boom' } }, 500));

    const res = await scanNotaCommandCode('AAA', 'image/jpeg', menus);

    expect(res.result.items).toEqual([]);
    expect(res.meta.final_model).toBeNull();
    expect(res.meta.attempts[0].outcome).toBe('api_error');
    expect(res.meta.attempts[0].error_message).toContain('boom');
  });

  it('menandai menu di luar enum sebagai schema_mismatch', async () => {
    vi.stubEnv('CMD_API_KEY', 'test-key');
    vi.stubGlobal(
      'fetch',
      fetchReturning({
        choices: [{ finish_reason: 'stop', message: { content: '{"i":[{"m":"Menu Hantu","q":1}],"t":1000}' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      })
    );

    const res = await scanNotaCommandCode('AAA', 'image/jpeg', menus);

    expect(res.meta.attempts[0].outcome).toBe('schema_mismatch');
    expect(res.meta.final_model).toBeNull();
  });

  it('tidak memanggil API tanpa CMD_API_KEY', async () => {
    vi.stubEnv('CMD_API_KEY', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await scanNotaCommandCode('AAA', 'image/jpeg', menus);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.meta.attempts[0].outcome).toBe('api_error');
  });
});
