// A/B — Google direct (native SDK) vs CommandCode (OpenAI-compatible) untuk OCR nota.
//
// Yang diukur:
//   Fase 1  parameter: response_format, stop, reasoning_effort (tanpa gambar, murah)
//   Fase 2  isolasi selisih input token: native vs Google-compat vs CommandCode
//   Fase 3  akurasi + token + latency pada N nota asli, dibanding item transaksi
//           yang sudah dikonfirmasi kasir (ground truth di DB)
//
// Run: node --env-file=.env.local scripts/verify-commandcode-ocr.mjs
// Env opsional: NOTES=5 IMAGE=/tmp/nota-test.jpg CMD_MODEL=... GEMINI_TEST_MODEL=...
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { createClient } from '@supabase/supabase-js';
import { buildScanSchema, buildScanResponseSchema, OCR_SYSTEM_PROMPT } from '../lib/prompts.ts';

const CMD_BASE = process.env.CMD_BASE_URL ?? 'https://api.commandcode.ai/provider/v1';
const G_OPENAI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';
const CMD_MODEL = process.env.CMD_MODEL ?? 'google/gemini-3.8-flash';
const G_MODEL = process.env.GEMINI_TEST_MODEL ?? 'gemini-3.8-flash';
const NOTES = Number(process.env.NOTES ?? 5);
const CACHE = '/tmp/nota-bench';

const ccKey = process.env.CMD_API_KEY;
const gKey = process.env.GEMINI_API_KEY;
if (!ccKey) throw new Error('CMD_API_KEY kosong — isi di .env.local');
if (!gKey) throw new Error('GEMINI_API_KEY kosong');

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
const { data: menuRows, error: menuErr } = await sb
  .from('menus')
  .select('name')
  .eq('is_active', true)
  .order('name');
if (menuErr) throw new Error(`menus: ${menuErr.message}`);
const menus = menuRows.map((m) => m.name);
const menuSet = new Set(menus);
console.log(`menus=${menus.length} | CC=${CMD_MODEL} | Google=${G_MODEL}\n`);

const responseSchema = buildScanResponseSchema(menus.map((name) => ({ name })));
const zodSchema = buildScanSchema(menus.map((name) => ({ name })));

const preview = (s, n = 300) => (!s ? '(kosong)' : s.length > n ? s.slice(0, n) + '…' : s);
const stripFences = (s) => s?.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1].trim() ?? s;

function parseScan(text) {
  let json;
  try {
    json = JSON.parse(stripFences(text));
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
  const zod = zodSchema.safeParse(json);
  if (!zod.success) return { ok: false, reason: 'schema_mismatch' };
  const items = zod.data.items;
  return {
    ok: true,
    result: zod.data,
    menusOk: items.every((i) => menuSet.has(i.menu_name)),
    badMenus: items.filter((i) => !menuSet.has(i.menu_name)).map((i) => i.menu_name),
  };
}

async function post(label, url, key, body) {
  const t0 = Date.now();
  let res, text;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...(url.startsWith('https://api.commandcode.ai')
          ? { 'CommandCode-Session-Id': crypto.randomUUID() }
          : {}),
      },
      body: JSON.stringify(body),
    });
    text = await res.text();
  } catch (err) {
    return { label, ok: false, ms: Date.now() - t0, error: err.message };
  }
  const ms = Date.now() - t0;
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  if (!res.ok || !json) return { label, ok: false, status: res.status, ms, text };
  return { label, ok: true, status: res.status, ms, json };
}

// --- Fase 1: probe parameter ------------------------------------------------
console.log('--- FASE 1: parameter ---');
const probeBody = (extra) => ({
  model: CMD_MODEL,
  messages: [{ role: 'user', content: 'Balas dengan JSON satu field color berisi biru.' }],
  response_format: {
    type: 'json_schema',
    json_schema: {
      name: 'probe',
      strict: true,
      schema: {
        type: 'object',
        properties: { color: { type: 'string', enum: ['merah', 'hijau'] } },
        required: ['color'],
        additionalProperties: false,
      },
    },
  },
  // 'low' wajib: tanpa ini model berpikir panjang lalu kena max_tokens,
  // dan hasilnya bukan bukti schema diabaikan.
  reasoning_effort: 'low',
  max_tokens: 1000,
  ...extra,
});
const pCC = await post('cc', `${CMD_BASE}/chat/completions`, ccKey, probeBody({}));
const pG = await post('google-compat', `${G_OPENAI_BASE}/chat/completions`, gKey, {
  ...probeBody({}),
  model: G_MODEL,
});
const pStop = await post('stop4', `${CMD_BASE}/chat/completions`, ccKey, {
  model: CMD_MODEL,
  messages: [{ role: 'user', content: 'Balas: ok' }],
  stop: ['0000000', '1111111', '8888888', '9999999'],
  max_tokens: 20,
});
const pOff = await post('effort-off', `${CMD_BASE}/chat/completions`, ccKey, {
  model: CMD_MODEL,
  messages: [{ role: 'user', content: 'Balas: ok' }],
  reasoning_effort: 'off',
  max_tokens: 20,
});
const verdict = (p) => (p?.ok ? 'DITERIMA' : `DITOLAK ${p?.status ?? 'network'}`);
const enumOn = (p) => {
  if (!p?.ok) return false;
  const c = p.json.choices?.[0]?.message?.content ?? '';
  const finish = p.json.choices?.[0]?.finish_reason;
  if (finish === 'length') return false; // terpotong, bukan bukti schema
  try {
    return ['merah', 'hijau'].includes(JSON.parse(c).color);
  } catch {
    return false;
  }
};
console.log(`  json_schema   CC=${verdict(pCC)} google-compat=${verdict(pG)}`);
console.log(`  enum enforced CC=${enumOn(pCC) ? 'YA' : 'TIDAK'} google-compat=${enumOn(pG) ? 'YA' : 'TIDAK'} (raw: ${preview(pCC?.json?.choices?.[0]?.message?.content, 80)})`);
console.log(`  stop[] x4     ${verdict(pStop)}`);
console.log(`  effort "off"  ${verdict(pOff)}${pOff?.ok ? '' : ` — ${preview(JSON.parse(pOff.text ?? '{}').error?.message, 120)}`}\n`);

// --- Fase 2/3: nota asli ----------------------------------------------------
mkdirSync(CACHE, { recursive: true });

async function download(path) {
  const file = `${CACHE}/${path.replace(/\//g, '_')}`;
  if (existsSync(file)) return readFileSync(file);
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/notas/${path}`;
  const r = await fetch(url, {
    headers: { Authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}`, apikey: process.env.SUPABASE_SECRET_KEY },
  });
  if (!r.ok) throw new Error(`download ${path}: ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  writeFileSync(file, buf);
  return buf;
}

async function googleNative(label, b64) {
  const genai = new GoogleGenAI({ apiKey: gKey });
  const t0 = Date.now();
  try {
    const r = await genai.models.generateContent({
      model: G_MODEL,
      contents: [
        { role: 'user', parts: [{ text: OCR_SYSTEM_PROMPT }, { inlineData: { mimeType: 'image/jpeg', data: b64 } }] },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema,
        maxOutputTokens: 700,
        stopSequences: ['0000000', '1111111', '8888888', '9999999', '2222222'],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    const u = r.usageMetadata ?? {};
    const out = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
    return {
      label,
      ok: true,
      ms: Date.now() - t0,
      scan: parseScan(r.text ?? ''),
      inTok: u.promptTokenCount ?? 0,
      outTok: out,
      think: u.thoughtsTokenCount ?? 0,
      finish: r.candidates?.[0]?.finishReason,
      raw: r.text ?? '',
    };
  } catch (err) {
    return { label, ok: false, ms: Date.now() - t0, error: err.message };
  }
}

function ccBody(b64, { schema = true, effort = 'low', maxTokens = 700 } = {}) {
  return {
    model: CMD_MODEL,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: OCR_SYSTEM_PROMPT },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
        ],
      },
    ],
    ...(schema
      ? {
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'nota_scan', schema: responseSchema, strict: false },
          },
        }
      : {}),
    ...(effort ? { reasoning_effort: effort } : {}),
    max_tokens: maxTokens,
  };
}

async function ccScan(label, b64, opts) {
  const r = await post(label, `${CMD_BASE}/chat/completions`, ccKey, ccBody(b64, opts));
  if (!r.ok) return { label, ok: false, status: r.status, ms: r.ms, error: preview(r.text, 200) };
  const u = r.json.usage ?? {};
  return {
    label,
    ok: true,
    ms: r.ms,
    scan: parseScan(r.json.choices?.[0]?.message?.content ?? ''),
    inTok: u.prompt_tokens ?? 0,
    outTok: u.completion_tokens ?? 0,
    think: u.completion_tokens_details?.reasoning_tokens ?? 0,
    finish: r.json.choices?.[0]?.finish_reason,
    raw: r.json.choices?.[0]?.message?.content ?? '',
  };
}

const multiset = (items) => {
  const m = new Map();
  for (const i of items) {
    const k = `${i.menu_name} x${i.qty}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
};
function diffCount(a, b) {
  const ma = multiset(a);
  const mb = multiset(b);
  let n = 0;
  for (const k of new Set([...ma.keys(), ...mb.keys()])) n += Math.abs((ma.get(k) ?? 0) - (mb.get(k) ?? 0));
  return n;
}

const { data: txs, error: txErr } = await sb
  .from('transactions')
  .select('id, scan_image_path, created_at, customer_name, table_no, transaction_items(menu_name_snapshot, qty)')
  .not('scan_image_path', 'is', null)
  .is('deleted_at', null)
  .eq('status', 'confirmed')
  .order('created_at', { ascending: false })
  .limit(NOTES);
if (txErr) throw new Error(`transactions: ${txErr.message}`);

console.log(`--- FASE 3: ${txs.length} nota asli (ground truth = item transaksi) ---\n`);
const rows = [];
const tokenRuns = [];

for (const [idx, tx] of txs.entries()) {
  const b64 = (await download(tx.scan_image_path)).toString('base64');
  const truth = tx.transaction_items.map((i) => ({ menu_name: i.menu_name_snapshot, qty: i.qty }));
  const g = await googleNative('google', b64);
  const c = await ccScan('cc', b64, {});
  console.log(
    `[${idx}] ${tx.created_at.slice(0, 16)} truth=${truth.length} item | google ${g.ms}ms in=${g.inTok} out=${g.outTok} think=${g.think} diff=${g.scan.ok ? diffCount(truth, g.scan.result.items) : 'parse:' + g.scan.reason} | cc ${c.ms}ms in=${c.inTok} out=${c.outTok} think=${c.think} diff=${c.scan?.ok ? diffCount(truth, c.scan.result.items) : 'parse:' + c.scan?.reason}`
  );
  if (g.scan.ok && diffCount(truth, g.scan.result.items) > 0) {
    console.log(`     google: ${g.scan.result.items.map((i) => `${i.menu_name} x${i.qty}`).join(', ')}`);
    console.log(`     truth : ${truth.map((i) => `${i.menu_name} x${i.qty}`).join(', ')}`);
  }
  if (c.scan?.ok && diffCount(truth, c.scan.result.items) > 0) {
    console.log(`     cc    : ${c.scan.result.items.map((i) => `${i.menu_name} x${i.qty}`).join(', ')}`);
  }
  rows.push({ g, c, truth });
  if (idx === 0) {
    tokenRuns.push(await ccScan('cc_noschema', b64, { schema: false }));
    const gc = await post('google_compat', `${G_OPENAI_BASE}/chat/completions`, gKey, {
      ...ccBody(b64, {}),
      model: G_MODEL,
    });
    if (gc.ok) {
      const u = gc.json.usage ?? {};
      tokenRuns.push({
        label: 'google_compat',
        ok: true,
        ms: gc.ms,
        inTok: u.prompt_tokens,
        outTok: u.completion_tokens,
        raw: gc.json.choices?.[0]?.message?.content ?? '',
        scan: parseScan(gc.json.choices?.[0]?.message?.content ?? ''),
      });
    }
  }
}

// --- Ringkasan --------------------------------------------------------------
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const cost = (inTok, outTok) => (inTok * 1.5 + outTok * 7.5) / 1e6;
const gRuns = rows.map((r) => r.g);
const cRuns = rows.map((r) => r.c);

console.log('\n' + '='.repeat(72));
console.log('RINGKASAN');
console.log('='.repeat(72));
console.log(`parameter     : schema ${verdict(pCC)} (enum ${enumOn(pCC) ? 'ditegakkan' : 'TIDAK ditegakkan'}), stop[] ${verdict(pStop)}, effort-off ${verdict(pOff)}`);
console.log(`nota diuji    : ${rows.length}`);
console.log(`parse ok      : google ${gRuns.filter((r) => r.scan?.ok).length}/${rows.length} | cc ${cRuns.filter((r) => r.scan?.ok).length}/${rows.length}`);
console.log(`tepat (diff 0): google ${rows.filter((r) => r.g.scan.ok && diffCount(r.truth, r.g.scan.result.items) === 0).length}/${rows.length} | cc ${rows.filter((r) => r.c.scan?.ok && diffCount(r.truth, r.c.scan.result.items) === 0).length}/${rows.length}`);
console.log(`rata input    : google ${avg(gRuns.map((r) => r.inTok)).toFixed(0)} | cc ${avg(cRuns.map((r) => r.inTok)).toFixed(0)} tok`);
console.log(`rata output   : google ${avg(gRuns.map((r) => r.outTok)).toFixed(0)} | cc ${avg(cRuns.map((r) => r.outTok)).toFixed(0)} tok (think google ${avg(gRuns.map((r) => r.think)).toFixed(0)} / cc ${avg(cRuns.map((r) => r.think)).toFixed(0)})`);
console.log(`rata latency  : google ${avg(gRuns.map((r) => r.ms)).toFixed(0)}ms | cc ${avg(cRuns.map((r) => r.ms)).toFixed(0)}ms`);
const gCost = avg(gRuns.map((r) => cost(r.inTok, r.outTok)));
const cCost = avg(cRuns.map((r) => cost(r.inTok, r.outTok)));
console.log(`biaya/nota    : google $${gCost.toFixed(5)} | cc $${cCost.toFixed(5)} (${(((cCost - gCost) / gCost) * 100).toFixed(0)}%)`);
console.log(`proyeksi/bln  : google $${(gCost * 4128).toFixed(2)} | cc $${(cCost * 4128).toFixed(2)} (4.128 nota)`);
console.log(`bucket $40 CC : ${Math.floor(40 / cCost)} nota/bulan`);
if (tokenRuns.length) {
  console.log('\nisolasi token (nota #0):');
  for (const r of tokenRuns) console.log(`  ${r.label.padEnd(14)} in=${r.inTok} out=${r.outTok} parse=${r.scan?.ok ? 'ok' : r.scan?.reason}`);
}
