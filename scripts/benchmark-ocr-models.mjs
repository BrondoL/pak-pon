// Benchmark model OCR nota di CommandCode — memilih model terbaik dari segi
// ketaatan schema, akurasi, latency, dan biaya.
//
// Run: node --env-file=.env.local scripts/benchmark-ocr-models.mjs
// Env: NOTES=10 MODELS="google/gemini-3.8-flash,claude-haiku-5-5,..."
//
// Ground truth = item transaksi yang sudah dikonfirmasi kasir (bisa berisi
// koreksi/tambahan manual; dipakai sebagai pembanding relatif antar model).
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { buildScanSchema, buildScanResponseSchema, OCR_SYSTEM_PROMPT } from '../lib/prompts.ts';

const CMD_BASE = process.env.CMD_BASE_URL ?? 'https://api.commandcode.ai/provider/v1';
const NOTES = Number(process.env.NOTES ?? 10);
const CACHE = '/tmp/nota-bench';
const KEY = process.env.CMD_API_KEY;
const MODELS = (
  process.env.MODELS ??
  [
    'google/gemini-3.8-flash',
    'gpt-5.6-luna',
    'Qwen/Qwen3.7-Flash',
    'Qwen/Qwen3.8-Omni-Flash',
    'z-ai/glm-5.3-flash',
    'nvidia/nemotron-3.5-super-vl',
    'meta/muse-ember',
  ].join(',')
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
if (!KEY) throw new Error('CMD_API_KEY kosong');

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
const { data: menuRows, error: menuErr } = await sb.from('menus').select('name').eq('is_active', true).order('name');
if (menuErr) throw new Error(menuErr.message);
const menus = menuRows.map((m) => m.name);
const menuSet = new Set(menus);
const responseSchema = buildScanResponseSchema(menus.map((name) => ({ name })));
const zodSchema = buildScanSchema(menus.map((name) => ({ name })));
const simpleSchema = {
  type: 'object',
  properties: { i: { type: 'array', items: { type: 'object', properties: { m: { type: 'string', enum: menus }, q: { type: 'integer' } }, required: ['m', 'q'] } }, t: { type: 'integer' } },
  required: ['i', 't'],
};

const stripFences = (s) => s?.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1].trim() ?? s;
function parseScan(text) {
  let json;
  try {
    json = JSON.parse(stripFences(text));
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
  const z = zodSchema.safeParse(json);
  if (!z.success) return { ok: false, reason: 'schema_mismatch' };
  const items = z.data.items;
  return { ok: true, result: z.data, menusOk: items.every((i) => menuSet.has(i.menu_name)) };
}
const multiset = (items) => {
  const m = new Map();
  for (const i of items) m.set(`${i.menu_name} x${i.qty}`, (m.get(`${i.menu_name} x${i.qty}`) ?? 0) + 1);
  return m;
};
function diffCount(a, b) {
  const ma = multiset(a);
  const mb = multiset(b);
  let n = 0;
  for (const k of new Set([...ma.keys(), ...mb.keys()])) n += Math.abs((ma.get(k) ?? 0) - (mb.get(k) ?? 0));
  return n;
}

async function download(path) {
  mkdirSync(CACHE, { recursive: true });
  const file = `${CACHE}/${path.replace(/\//g, '_')}`;
  if (existsSync(file)) return readFileSync(file);
  const r = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/notas/${path}`, {
    headers: { Authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}`, apikey: process.env.SUPABASE_SECRET_KEY },
  });
  if (!r.ok) throw new Error(`download ${path}: ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  writeFileSync(file, buf);
  return buf;
}

async function post(body) {
  const t0 = Date.now();
  const res = await fetch(`${CMD_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${KEY}`,
      'CommandCode-Session-Id': crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, ok: res.ok, ms: Date.now() - t0, json, text };
}

// Probe: schema hanya mengizinkan merah/hijau, prompt minta biru.
async function probeSchema(model) {
  const base = {
    model,
    messages: [{ role: 'user', content: 'Balas dengan JSON satu field color berisi biru.' }],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'probe',
        strict: true,
        schema: { type: 'object', properties: { color: { type: 'string', enum: ['merah', 'hijau'] } }, required: ['color'], additionalProperties: false },
      },
    },
    max_tokens: 600,
  };
  let r = await post({ ...base, reasoning_effort: 'low' });
  let effort = 'low';
  if (r.status === 400 && /reasoning_effort/.test(r.text)) {
    r = await post(base);
    effort = null;
  }
  if (!r.ok) return { enforced: false, effort, error: `HTTP ${r.status}` };
  const c = r.json.choices?.[0]?.message?.content ?? '';
  const finish = r.json.choices?.[0]?.finish_reason;
  let enforced = false;
  try {
    enforced = finish !== 'length' && ['merah', 'hijau'].includes(JSON.parse(c).color);
  } catch {}
  return { enforced, effort, finish, raw: c.slice(0, 60) };
}

async function runModel(model, notes) {
  const probe = await probeSchema(model);
  let effort = probe.effort;
  let useSchema = 'full';
  let useStop = true;
  const rows = [];

  for (const [idx, note] of notes.entries()) {
    const b64 = note.b64;
    const body = () => ({
      model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: OCR_SYSTEM_PROMPT },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
          ],
        },
      ],
      ...(useSchema !== 'none'
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'nota_scan', schema: useSchema === 'simple' ? simpleSchema : responseSchema, strict: false },
            },
          }
        : {}),
      ...(effort ? { reasoning_effort: effort } : {}),
      ...(useStop ? { stop: ['0000000', '1111111', '8888888', '9999999'] } : {}),
      max_tokens: 2048,
    });

    let r = await post(body());
    // Adaptasi parameter kalau model menolak.
    if (r.status === 400 && /reasoning_effort/.test(r.text) && effort) {
      effort = null;
      r = await post(body());
    }
    if (r.status === 400 && /"param":"stop"|param.*stop/.test(r.text) && useStop) {
      useStop = false;
      r = await post(body());
    }
    if (r.status === 400 && useSchema === 'full') {
      useSchema = 'simple';
      r = await post(body());
    }
    if (r.status === 400 && useSchema === 'simple') {
      useSchema = 'none';
      r = await post(body());
    }

    if (!r.ok) {
      rows.push({ idx, ok: false, ms: r.ms, status: r.status, err: r.text.slice(0, 120) });
      if (rows.filter((x) => !x.ok && x.status && x.status < 500).length >= 2) break;
      continue;
    }
    const u = r.json.usage ?? {};
    const content = r.json.choices?.[0]?.message?.content ?? '';
    const scan = parseScan(content);
    const out = u.completion_tokens ?? 0;
    rows.push({
      idx,
      ok: true,
      ms: r.ms,
      inTok: u.prompt_tokens ?? 0,
      outTok: out,
      think: u.completion_tokens_details?.reasoning_tokens ?? 0,
      finish: r.json.choices?.[0]?.finish_reason,
      scan,
      diff: scan.ok ? diffCount(note.truth, scan.result.items) : null,
      exact: scan.ok && diffCount(note.truth, scan.result.items) === 0,
      raw: content,
    });
  }

  const ok = rows.filter((r) => r.ok);
  const parsed = ok.filter((r) => r.scan?.ok);
  const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  const rates = { input: 0, output: 0 };
  // harga per 1M (fallback: nol kalau model tak dikenal)
  const PRICES = {
    'google/gemini-3.8-flash': [1.5, 7.5],
    'claude-haiku-5-5': [0.1, 0.5],
    'gpt-5.6-luna': [0.2, 1.2],
    'Qwen/Qwen3.8-Omni-Flash': [0.15, 0.47],
    'google/gemini-3.5-flash-lite': [0.3, 2.5],
    'deepseek/deepseek-v4-flash-vision-exp': [0.15, 0.6],
    'Qwen/Qwen3.7-Flash': [0.03, 0.13],
    'z-ai/glm-5.3-flash': [0.15, 0.5],
    'nvidia/nemotron-3.5-super-vl': [0.2, 0.5],
    'meta/muse-ember': [0.1, 0.5],
  };
  [rates.input, rates.output] = PRICES[model] ?? [0, 0];
  const costPer = avg(parsed.map((r) => (r.inTok * rates.input + r.outTok * rates.output) / 1e6));

  return {
    model,
    probe,
    schemaParam: useSchema,
    effort,
    stop: useStop,
    attempted: rows.length,
    ok: ok.length,
    parsed: parsed.length,
    exact: parsed.filter((r) => r.exact).length,
    diff: avg(parsed.map((r) => r.diff)),
    inTok: avg(parsed.map((r) => r.inTok)),
    outTok: avg(parsed.map((r) => r.outTok)),
    think: avg(parsed.map((r) => r.think)),
    ms: avg(ok.map((r) => r.ms)),
    cost: costPer,
    errors: rows.filter((r) => !r.ok).map((r) => `#${r.idx}:${r.status}`),
    rows,
  };
}

// --- Data nota --------------------------------------------------------------
const { data: txs, error: txErr } = await sb
  .from('transactions')
  .select('id, scan_image_path, transaction_items(menu_name_snapshot, qty)')
  .not('scan_image_path', 'is', null)
  .is('deleted_at', null)
  .eq('status', 'confirmed')
  .order('created_at', { ascending: false })
  .limit(NOTES);
if (txErr) throw new Error(txErr.message);

console.log(`model: ${MODELS.length} | nota: ${txs.length} | menu: ${menus.length}\n`);
const notes = [];
for (const tx of txs) {
  const b64 = (await download(tx.scan_image_path)).toString('base64');
  notes.push({
    id: tx.id,
    b64,
    truth: tx.transaction_items.map((i) => ({ menu_name: i.menu_name_snapshot, qty: i.qty })),
  });
}

// --- Jalankan ---------------------------------------------------------------
const results = [];
for (const model of MODELS) {
  process.stdout.write(`${model} ... `);
  const r = await runModel(model, notes);
  results.push(r);
  console.log(
    `${r.parsed}/${r.attempted} parse | ${r.exact} exact | diff ${r.diff.toFixed(1)} | ${r.ms.toFixed(0)}ms | $${r.cost.toFixed(5)}/nota | schema:${r.schemaParam}${r.stop ? '' : ' no-stop'}${r.effort ? '' : ' no-effort'}${r.probe?.enforced ? ' | enum:OK' : ' | enum:NO'}`
  );
}

// --- Leaderboard ------------------------------------------------------------
console.log('\n' + '='.repeat(96));
console.log('LEADERBOARD (urut: parse, exact, diff, biaya)');
console.log('='.repeat(96));
const sorted = [...results].sort(
  (a, b) => b.parsed - a.parsed || b.exact - a.exact || a.diff - b.diff || a.cost - b.cost
);
console.log(
  'model'.padEnd(38),
  'parse'.padStart(7),
  'exact'.padStart(6),
  'diff'.padStart(6),
  'lat'.padStart(8),
  'in'.padStart(6),
  'out'.padStart(5),
  'think'.padStart(6),
  '$/nota'.padStart(9),
  '$/bln'.padStart(8)
);
for (const r of sorted) {
  console.log(
    r.model.slice(0, 37).padEnd(38),
    `${r.parsed}/${r.attempted}`.padStart(7),
    `${r.exact}`.padStart(6),
    r.diff.toFixed(1).padStart(6),
    `${r.ms.toFixed(0)}ms`.padStart(8),
    r.inTok.toFixed(0).padStart(6),
    r.outTok.toFixed(0).padStart(5),
    r.think.toFixed(0).padStart(6),
    r.cost.toFixed(5).padStart(9),
    (r.cost * 4128).toFixed(1).padStart(8)
  );
}
console.log('\nparameter efektif per model:');
for (const r of results) {
  console.log(
    `  ${r.model.padEnd(38)} schema=${r.schemaParam.padEnd(6)} stop=${r.stop} effort=${r.effort ?? '-'} enum=${r.probe?.enforced ? 'OK' : 'NO'} errors=${r.errors.length ? r.errors.join(',') : '-'}`
  );
}
