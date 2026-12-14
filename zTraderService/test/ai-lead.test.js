/**
 * โหมด AI lead — AI หาไม้เองเมื่อ TA ไม่เจอ setup
 *
 * ทดสอบสองชั้นที่กันความเสี่ยง (ไม่ต้องมี API key ไม่ต่อเน็ต):
 *   1. propose()      — prompt ถูกต้อง + parse คำตอบให้ตรง contract (ผิดรูปแบบ = null)
 *   2. applyProposal() — ด่านที่แปลงข้อเสนอเป็นไม้จริง ต้องทิ้งไม้ที่ไม่ปลอดภัยทุกกรณี
 *
 * รัน: npm run build && node test/ai-lead.test.js
 */
const path = require('path');
const fs = require('fs');
const Module = require('module');

const PROJECT = path.resolve(process.env.ZTRADER_ROOT || path.join(__dirname, '..'));
if (!fs.existsSync(path.join(PROJECT, 'package.json'))) { console.error('run from the repo root'); process.exit(2); }
process.env.NODE_PATH = [path.join(PROJECT, 'node_modules'), process.env.NODE_PATH || ''].filter(Boolean).join(path.delimiter);
Module._initPaths();

const OUT = path.join(PROJECT, 'dist/gold');
if (!fs.existsSync(path.join(OUT, 'ai/gold-gemini.service.js'))) { console.error('ต้อง npm run build ก่อน'); process.exit(2); }

const { GoldGeminiService } = require(path.join(OUT, 'ai/gold-gemini.service'));
const { GoldAutomateService } = require(path.join(OUT, 'gold-automate.service'));
const { enrich } = require(path.join(OUT, 'domain/indicators'));
const { XAUUSD_PROFILE, EURUSD_PROFILE } = require(path.join(OUT, 'domain/instruments'));
const { GoogleGenAI } = require('@google/genai');

let pass = 0, fail = 0;
const t = (name, cond, extra) => {
    if (cond) { pass++; console.log('  ✓', name); }
    else { fail++; console.log('  ✗', name, extra !== undefined ? `→ ${extra}` : ''); }
};

// ---------- fixtures ----------
const NOW = Date.UTC(2026, 7, 24, 13, 7, 0);   // จันทร์ 09:07 ET = ในหน้าต่าง overlap
const env = { GEMINI_API_KEY: 'fake-key', GOLD_AI_THINKING: 'high' };
const cfgSvc = { get: (k, d) => (env[k] !== undefined ? env[k] : d) };

function bars(n, tfMs, base, step, now) {
    const out = [];
    let px = base;
    const start = now - (n - 1) * tfMs;
    for (let i = 0; i < n; i++) {
        const drift = (i % 7 - 3) * step * 0.3;
        const o = px, c = px + drift, h = Math.max(o, c) + step, l = Math.min(o, c) - step;
        out.push({ ts: start + i * tfMs, open: o, high: h, low: l, close: c, volume: 100 + (i % 13) * 10 });
        px = c;
    }
    return out;
}
const series = {
    xauusd_5m: enrich(bars(300, 5 * 60000, 4000, 0.8, NOW)),
    xauusd_15m: enrich(bars(250, 15 * 60000, 4000, 1.5, NOW)),
    xauusd_1d: enrich(bars(120, 86400000, 3900, 12, NOW)),
};
const runtime = { rrMin: 1.5, openPositions: 'ไม่มี', sizeCap: null, dailyPnlUsd: -42.5 };
const news = [{ source: 'CNBC', title: 'Gold steady ahead of CPI', pubDate: 'Mon, 24 Aug 2026 12:00:00 GMT', relevant: true }];

let captured = [], logs = [];
function makeService(reply) {
    const svc = new GoldGeminiService(cfgSvc);
    svc.logger = { log: (m) => logs.push(['log', m]), warn: (m) => logs.push(['warn', m]), error: (m) => logs.push(['error', m]) };
    const client = new GoogleGenAI({ apiKey: 'fake-key' });
    client.models.generateContent = async (args) => {
        captured.push(args);
        return {
            text: typeof reply === 'function' ? reply() : reply,
            usageMetadata: { thoughtsTokenCount: 400, promptTokenCount: 6000, candidatesTokenCount: 220 },
            candidates: [{ finishReason: 'STOP' }],
        };
    };
    svc.client = client;
    return svc;
}

const goodProposal = {
    action: 'TRADE', order_type: 'BUY_LIMIT',
    entry: 3995, sl: 3992, tp1: 4001, tp2: 4004,   // risk 3 (~1.5×ATR) · reward 6 → R:R 2.0
    size: 'half', confidence: 7, playbook_ref: 'scalp #1',
    key_levels: 'Asian low 3992 · เลขกลม 4000',
    risk_note: 'ใกล้เลขกลม 4000', reason: 'sweep ใต้ Asian low แล้วดีดกลับ (scalp #1) — TA รอแท่งปิดยืนยันจึงพลาด',
    news_risk: 'CPI 19:30 ไทย', invalidation: 'ปิดต่ำกว่า 3985',
};

// automate ปลอม — เรียกเฉพาะ private helper ที่ทดสอบ
function fakeAuto(overrides = {}, tick = { bid: 4001, ask: 4001.2, at: Date.now() }) {
    const o = Object.create(GoldAutomateService.prototype);
    o.logger = { log() { }, warn() { }, error() { } };
    o.overrides = new Map();
    o.configService = { get: (k, d) => (overrides[k] !== undefined ? overrides[k] : d) };
    o.instruments = { active: XAUUSD_PROFILE, cachedSymbolId: () => 41 };
    o.activity = { push() { } };
    // ticks เป็น Map ต่อตราสาร (key = instrument key) แทน field เดี่ยวแบบเดิม
    o.ticks = new Map();
    if (tick) o.ticks.set(XAUUSD_PROFILE.key, tick);
    return o;
}

(async () => {
    console.log('\n=== 1. propose(): prompt โหมด lead ===');
    captured = []; logs = [];
    let svc = makeService(JSON.stringify(goodProposal));
    const out = await svc.propose('scalp', series, runtime, { profile: XAUUSD_PROFILE, news, now: new Date(NOW) });
    const req = captured[0] || {};
    const sys = String(req.config?.systemInstruction || '');
    const usr = String(req.contents || '');

    t('เรียก generateContent ครั้งเดียว', captured.length === 1);
    t('ใช้ PROPOSAL_SCHEMA (มี action/order_type/playbook_ref)',
        ['action', 'order_type', 'playbook_ref'].every((k) => k in (req.config?.responseJsonSchema?.properties || {})));
    t('system: บอกว่าเป็น "นักวิเคราะห์หลัก" ไม่ใช่ผู้ตรวจ', sys.includes('lead analyst'));
    t('system: ตั้ง NO_TRADE เป็นค่าตั้งต้น', sys.includes('The default is **NO_TRADE**'));
    t('system: บังคับอธิบายว่าทำไม TA พลาด', sys.includes('why TA missed this trade'));
    t('system: ห้าม market order', sys.includes('no market order'));
    t('system: จำกัดขนาดไม้ไม่เกินครึ่ง', sys.includes('caps it at half'));
    t('system: มี playbook ครบทุกข้อของโหมด',
        XAUUSD_PROFILE.modes.scalp.playbook.every((p) => sys.includes(p.slice(0, 40))));
    t('system: ระบุ R:R ขั้นต่ำของโหมด', sys.includes(`Minimum R:R at TP1: ${XAUUSD_PROFILE.modes.scalp.rrMin}:1`));
    t('system: เตือนเลขกลมของตราสาร', sys.includes(String(XAUUSD_PROFILE.round.step)));
    t('user: บอกว่า TA ไม่เจอ setup', usr.includes('TA found no setup'));
    t('user: มีบล็อกข้อมูลราคา + ระดับที่คำนวณให้ + ตัวประกอบ + ข่าว',
        usr.includes('## Price data') && usr.includes('## Computed levels') && usr.includes('## Companions') && usr.includes('## Latest news'));
    t('user: ไม่มีบล็อก "ไม้ที่ TA เสนอมา"', !usr.includes('Trade proposed by the rule engine (TA)'));
    t('parse: คืนข้อเสนอครบ', out && out.action === 'TRADE' && out.entry === 3995 && out.playbook_ref === 'scalp #1');

    console.log('\n=== 2. propose(): คำตอบผิดรูปแบบ = null (ไม่มีไม้) ===');
    const bad = async (name, reply) => {
        logs = [];
        const s = makeService(reply);
        const r = await s.propose('scalp', series, runtime, { profile: XAUUSD_PROFILE, news: [], now: new Date(NOW) });
        t(name, r === null);
    };
    await bad('JSON พัง → null', 'ไม่ใช่ json');
    await bad('action ไม่รู้จัก → null', JSON.stringify({ ...goodProposal, action: 'MAYBE' }));
    await bad('TRADE แต่ order_type = NONE → null', JSON.stringify({ ...goodProposal, order_type: 'NONE' }));
    await bad('TRADE แต่ entry เป็น null → null', JSON.stringify({ ...goodProposal, entry: null }));
    await bad('TRADE แต่ไม่อ้าง playbook → null', JSON.stringify({ ...goodProposal, playbook_ref: '' }));
    await bad('TRADE แต่ราคาติดลบ → null', JSON.stringify({ ...goodProposal, sl: -5 }));

    logs = [];
    const noTrade = await makeService(JSON.stringify({ ...goodProposal, action: 'NO_TRADE', order_type: 'NONE', entry: null, sl: null, tp1: null, tp2: null }))
        .propose('scalp', series, runtime, { profile: XAUUSD_PROFILE, news: [], now: new Date(NOW) });
    t('NO_TRADE → คืน object ที่ action=NO_TRADE (ไม่ใช่ null)', noTrade && noTrade.action === 'NO_TRADE' && noTrade.entry === null);

    const noKey = new GoldGeminiService({ get: (k, d) => (k === 'GEMINI_API_KEY' ? '' : d) });
    noKey.logger = { log() { }, warn() { }, error() { } };
    t('ไม่มีคีย์ → null (ไม่ throw)',
        (await noKey.propose('scalp', series, runtime, { profile: XAUUSD_PROFILE, news: [] })) === null);

    const boom = makeService(() => { throw new Error('network down'); });
    t('API พัง → null (ไม่ throw)',
        (await boom.propose('scalp', series, runtime, { profile: XAUUSD_PROFILE, news: [], now: new Date(NOW) })) === null);

    console.log('\n=== 3. applyProposal(): ด่านกันไม้อันตราย ===');
    const a = fakeAuto();
    const P = (o) => ({ ...goodProposal, ...o });
    const ok = a.applyProposal(P({}), 1.5, null, XAUUSD_PROFILE, series, 'scalp');

    t('ไม้ที่ดี → ผ่านเป็น BUY_LIMIT', ok.order_type === 'BUY_LIMIT' && ok.entry === 3995);
    t('คำนวณ R:R ให้เอง ไม่เชื่อ AI', ok.rr_tp1 === 2);
    t('ติดป้ายว่ามาจาก AI ไม่ใช่ TA', ok.reason.startsWith('AI found the trade (lead)') && ok.analysis_summary.includes('🤖'));
    t('เก็บ playbook_ref ที่ AI อ้าง', ok.playbook_ref === 'scalp #1');
    t('ตั้งวันหมดอายุออเดอร์ให้', typeof ok.valid_until_utc === 'string' && ok.valid_until_utc.endsWith('Z'));

    t('ไม่มีข้อเสนอ (null) → NO_TRADE', a.applyProposal(null, 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');
    t('AI ตอบ NO_TRADE → NO_TRADE',
        a.applyProposal(P({ action: 'NO_TRADE' }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');

    // ขนาดไม้
    t('ขอ full → ถูกลดเหลือ half (ไม่มี TA ยืนยัน)',
        a.applyProposal(P({ size: 'full' }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').size === 'half');
    t('ขอ quarter → ยังเป็น quarter (ลดเองได้)',
        a.applyProposal(P({ size: 'quarter' }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').size === 'quarter');
    t('sizeCap=quarter ทับ half ที่ AI ขอ',
        a.applyProposal(P({ size: 'half' }), 1.5, 'quarter', XAUUSD_PROFILE, series, 'scalp').size === 'quarter');

    // confidence
    t('confidence 10 ถูกตัดที่เพดานของ TA (8)',
        a.applyProposal(P({ confidence: 10 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').confidence === 8);

    // ทิศทาง/ระดับผิด
    t('SL ผิดฝั่ง (BUY แต่ SL > entry) → ทิ้งไม้',
        a.applyProposal(P({ sl: 3999 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');
    t('TP ผิดฝั่ง (BUY แต่ TP < entry) → ทิ้งไม้',
        a.applyProposal(P({ tp1: 3991 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');
    t('R:R ต่ำกว่าขั้นต่ำ → ทิ้งไม้',
        a.applyProposal(P({ tp1: 3998 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');

    // SL เทียบ ATR
    const atr = series.xauusd_5m[series.xauusd_5m.length - 1].atr14;
    t(`SL แคบกว่า 0.3×ATR (${atr.toFixed(2)}) → ทิ้งไม้`,
        a.applyProposal(P({ sl: 3995 - atr * 0.1, tp1: 3995 + atr * 5 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');
    // scalp: the range-break stop is 4×ATR(5m) beyond the edge, so the ceiling is 6×ATR (swing/position: 3×)
    t('SL กว้างเกิน 6×ATR (scalp) → ทิ้งไม้',
        a.applyProposal(P({ sl: 3995 - atr * 7, tp1: 3995 + atr * 20 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');
    t('SL 4.5×ATR (scalp) = ระยะของ range break → ผ่านด่าน SL',
        !/wide SL/.test(a.applyProposal(P({ sl: 3995 - atr * 4.5, tp1: 3995 + atr * 20 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').reason));

    // entry เทียบราคาตลาด (bid 4001 / ask 4001.2)
    t('BUY_LIMIT ที่สูงกว่าราคาตลาด → ทิ้งไม้',
        a.applyProposal(P({ entry: 4010, sl: 4007.5, tp1: 4015 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');
    t('BUY_STOP ที่สูงกว่าราคาตลาด → ผ่าน',
        a.applyProposal(P({ order_type: 'BUY_STOP', entry: 4004, sl: 4001.5, tp1: 4009 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'BUY_STOP');
    t('SELL_LIMIT ที่ต่ำกว่าราคาตลาด → ทิ้งไม้',
        a.applyProposal(P({ order_type: 'SELL_LIMIT', entry: 3990, sl: 3992.5, tp1: 3985 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');
    t('SELL_STOP ที่ต่ำกว่าราคาตลาด → ผ่าน',
        a.applyProposal(P({ order_type: 'SELL_STOP', entry: 3998, sl: 4000.5, tp1: 3993 }), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'SELL_STOP');
    // เปลี่ยนสัญญาโดยตั้งใจ (2026-08-27): เดิม "ไม่มีราคาสด = ข้ามด่านไปเลย"
    // = ด่านปิดตัวเองเงียบ ๆ ตอน feed ตาย ซึ่งเป็นตอนที่ต้องการมันที่สุด
    // ไม้ lead ไม่มี TA ยืนยันอยู่แล้ว ตรวจฝั่งไม่ได้ = ทิ้งไม้
    t('ไม่มีราคาตลาด → ทิ้งไม้ (ตรวจฝั่งออเดอร์ไม่ได้)',
        fakeAuto({}, null).applyProposal(P({}), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');
    t('ราคาตลาดค้างเกิน 90 วิ → ทิ้งไม้',
        fakeAuto({}, { bid: 4000, ask: 4000.5, at: Date.now() - 5 * 60_000 })
            .applyProposal(P({}), 1.5, null, XAUUSD_PROFILE, series, 'scalp').order_type === 'NO_TRADE');

    console.log('\n=== 4. aiMode(): off | assist | lead ===');
    const mode = (o) => {
        const x = fakeAuto(o);
        x.goldGeminiService = { config: { has_key: true }, apiKey: 'k' };
        return x.aiMode();
    };
    t('ไม่ตั้งอะไร → off', mode({}) === 'off');
    t('GOLD_AI_ASSIST=true (ของเดิม) → assist', mode({ GOLD_AI_ASSIST: 'true' }) === 'assist');
    t('GOLD_AI_MODE=lead → lead', mode({ GOLD_AI_MODE: 'lead' }) === 'lead');
    t('GOLD_AI_MODE=off ทับ GOLD_AI_ASSIST=true', mode({ GOLD_AI_MODE: 'off', GOLD_AI_ASSIST: 'true' }) === 'off');
    t('ค่ามั่ว → ตกไปที่ GOLD_AI_ASSIST', mode({ GOLD_AI_MODE: 'ลุยเลย', GOLD_AI_ASSIST: 'true' }) === 'assist');
    {
        const x = fakeAuto({ GOLD_AI_MODE: 'lead' });
        x.goldGeminiService = { config: { has_key: false }, apiKey: '' };
        t('lead แต่ไม่มีคีย์ → off (ไม่เงียบ ๆ ปล่อยผ่าน)', x.aiMode() === 'off');
    }

    console.log('\n=== 5. โควตา AI ต่อวัน — ชนเพดานแล้วต้องไม่หยุดทำงาน ===');
    {
        const q = makeService(JSON.stringify(goodProposal));
        const D = new Date(Date.UTC(2026, 7, 26, 10, 0));
        t('เริ่มต้น used = 0', q.usage(10, D).used === 0);
        t('remaining = เพดาน', q.usage(10, D).remaining === 10);
        for (let i = 0; i < 10; i++) q.tryConsume(10, D);
        t('ยิงครบ 10 → used = 10', q.usage(10, D).used === 10);
        t('เต็มแล้ว remaining = 0', q.usage(10, D).remaining === 0);
        t('ครั้งที่ 11 → tryConsume คืน false (ผู้เรียกต้องข้าม AI)', q.tryConsume(10, D) === false);
        t('ถูกปฏิเสธแล้วไม่นับเพิ่ม', q.usage(10, D).used === 10);

        // ตั้งเพดานสูงขึ้นระหว่างวัน = ยิงต่อได้ทันที
        t('ขยายเพดานเป็น 15 → ยิงต่อได้', q.tryConsume(15, D) === true);
        t('used = 11 หลังขยายเพดาน', q.usage(15, D).used === 11);

        // ข้ามวัน UTC = เริ่มนับใหม่เอง
        const D2 = new Date(Date.UTC(2026, 7, 27, 0, 5));
        t('ข้ามวัน UTC → used รีเซ็ตเป็น 0 เอง', q.usage(10, D2).used === 0);
        t('ข้ามวันแล้วยิงได้อีก', q.tryConsume(10, D2) === true);

        // ปุ่มรีเซ็ต
        for (let i = 0; i < 9; i++) q.tryConsume(10, D2);
        t('ยิงจนเต็มอีกรอบ', q.usage(10, D2).remaining === 0);
        const before = q.resetUsage(D2);
        t('resetUsage คืนจำนวนเดิมที่ใช้ไป', before === 10);
        t('รีเซ็ตแล้ว used = 0', q.usage(10, D2).used === 0);
        t('รีเซ็ตแล้วยิงได้ทันที', q.tryConsume(10, D2) === true);

        // 0 = ไม่จำกัด
        const q2 = makeService(JSON.stringify(goodProposal));
        let allOk = true;
        for (let i = 0; i < 50; i++) allOk = allOk && q2.tryConsume(0, D);
        t('เพดาน 0 = ไม่จำกัด (ยิง 50 ครั้งผ่านหมด)', allOk);
        t('ไม่จำกัด → remaining = null', q2.usage(0, D).remaining === null);

        // refund เมื่อยังไม่ได้ยิงจริง
        const q3 = makeService(JSON.stringify(goodProposal));
        q3.tryConsume(10, D); q3.refund();
        t('refund คืนโควตาได้', q3.usage(10, D).used === 0);
    }

    console.log('\n=== 5b. AI quota per month — a spending cap that a restart or the reset button cannot lift ===');
    {
        const os = require('os');
        const M1 = new Date(Date.UTC(2026, 11, 30, 10, 0));
        const M1b = new Date(Date.UTC(2026, 11, 31, 9, 0));
        const M2 = new Date(Date.UTC(2027, 0, 1, 0, 5));
        const q = makeService(JSON.stringify(goodProposal));
        for (let i = 0; i < 3; i++) q.tryConsume(10, M1, 5);
        t('3 calls on day 1 → month 3/5', q.usage(10, M1, 5).used_month === 3 && q.usage(10, M1, 5).remaining === 2);
        t('the next day: daily count back to 0, month keeps 3', q.usage(10, M1b, 5).used === 0 && q.usage(10, M1b, 5).used_month === 3);
        t('remaining = the smaller of the two caps', q.usage(10, M1b, 5).remaining === 2);
        q.tryConsume(10, M1b, 5); q.tryConsume(10, M1b, 5);
        t('month full → tryConsume false although the day has room', q.tryConsume(10, M1b, 5) === false);
        const u = q.usage(10, M1b, 5);
        t('month full → remaining 0, limit_hit month', u.remaining === 0 && u.limit_hit === 'month' && u.used === 2);
        q.resetUsage(M1b);
        t('reset button clears the day only — the month stays full', q.tryConsume(10, M1b, 5) === false && q.usage(10, M1b, 5).used_month === 5);
        t('a higher monthly cap lets AI run again', q.tryConsume(10, M1b, 6) === true);
        t('a new UTC month starts at 0', q.usage(10, M2, 5).used_month === 0 && q.tryConsume(10, M2, 5) === true);
        const q0 = makeService(JSON.stringify(goodProposal));
        let ok0 = true;
        for (let i = 0; i < 40; i++) ok0 = ok0 && q0.tryConsume(0, M1, 0);
        t('both caps 0 = unlimited, remaining null', ok0 && q0.usage(0, M1, 0).remaining === null && q0.usage(0, M1, 0).limit_hit === null);
        t('monthly cap only (daily 0) still stops', (() => { const qm = makeService(JSON.stringify(goodProposal)); qm.tryConsume(0, M1, 1); return qm.tryConsume(0, M1, 1) === false && qm.usage(0, M1, 1).limit_hit === 'month'; })());
        const qr = makeService(JSON.stringify(goodProposal));
        qr.tryConsume(10, M1, 5); qr.refund();
        t('refund gives back the month too', qr.usage(10, M1, 5).used_month === 0);

        // saved counts: a restart in the same month keeps them
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-ai-usage-'));
        const file = path.join(dir, 'ai-usage.json');
        const a = makeService(JSON.stringify(goodProposal));
        a.attachStore(file, M1);
        for (let i = 0; i < 4; i++) a.tryConsume(10, M1, 5);
        t('counts written to the file', fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).used_month === 4);
        const b = makeService(JSON.stringify(goodProposal));
        b.attachStore(file, M1);
        t('after a restart the same day: day 4, month 4', b.usage(10, M1, 5).used === 4 && b.usage(10, M1, 5).used_month === 4);
        b.tryConsume(10, M1, 5);
        t('after a restart the monthly cap still holds', b.tryConsume(10, M1, 5) === false);
        const c = makeService(JSON.stringify(goodProposal));
        c.attachStore(file, M1b);
        t('restart on the next day: day 0, month kept', c.usage(10, M1b, 5).used === 0 && c.usage(10, M1b, 5).used_month === 5);
        const d = makeService(JSON.stringify(goodProposal));
        d.attachStore(file, M2);
        t('restart in a new month: both 0', d.usage(10, M2, 5).used === 0 && d.usage(10, M2, 5).used_month === 0);
        fs.writeFileSync(file, '{not json');
        const e = makeService(JSON.stringify(goodProposal));
        e.attachStore(file, M1);
        t('a broken file starts from 0 instead of failing', e.usage(10, M1, 5).used === 0);
        const nf = makeService(JSON.stringify(goodProposal));
        nf.tryConsume(10, M1, 5);
        t('a service without attachStore writes nothing (unit tests stay clean)', !fs.existsSync(path.join(dir, 'other.json')));
        fs.rmSync(dir, { recursive: true, force: true });
    }

    console.log('\n=== 6. ประตู near-miss — ถาม AI เฉพาะรอบที่คุ้ม ===');
    {
        const { classifyNoTrade, NEAR_MISS_RULES } = require(path.join(OUT, 'analysis/gold-ta.service'));
        // ข้อความจริงที่ดึงมาจาก archive (ไม่ได้แต่งขึ้น)
        const REAL = [
            ['No 15m bar has closed outside the Asian range yet — wait for a break confirmed by a closed bar first (avoid false breakout)', 'await-confirm-bar'],
            ['Structural SL too wide 1.9×ATR(1d), above the 1.5 limit — risk not worth it on this trade', 'sl-slightly-wide'],
            ['Price is in the pullback zone but no reversal bar has confirmed yet (swing #2) — wait', 'await-reversal-bar'],
            ['4H direction (up) conflicts with the 1d regime (price below EMA200(1d) 4306.48) — transition phase, no trade', 'tf-regime-conflict'],
            ['Realistic target (avoiding round numbers/magnets) gives R:R 0.78 < threshold 2 — not worth it (playbook swing #2)', 'rr-just-below'],
            ['Price already past the pullback zone by 103.22 (1.1×ATR) — structure broken, wait for a new leg', 'past-zone'],
        ];
        for (const [reason, id] of REAL) {
            const c = classifyNoTrade(reason);
            t(`เฉียด: ${id}`, c.near_miss === true && c.near_miss_rule === id, JSON.stringify(c));
        }
        const NOT_NEAR = [
            'No qualifying sweep/break-retest setup this round — NO-TRADE per scalp discipline',
            'No range-break setup this round — NO-TRADE per scalp discipline',
            'Asian range for today is not complete yet (before 14:00 BKK) — wait for London (intraday #1)',
            'Price has already run far from the range edge — the 1.5×range target is nearly used up, not chasing',
            'Price fell back deep into the range after breaking out (fake breakout) — setup cancelled per discipline',
            'Not enough 4h/1d/1h data',
        ];
        for (const r of NOT_NEAR) {
            const c = classifyNoTrade(r);
            t(`ไม่เฉียด: ${r.slice(0, 38)}…`, c.near_miss === false && c.near_miss_rule === null);
        }
        t('ปิดกฎด้วย enabled:false ได้', (() => {
            const rule = NEAR_MISS_RULES.find(x => x.id === 'rr-just-below');
            rule.enabled = false;
            const off = classifyNoTrade('Realistic target (avoiding round numbers/magnets) gives R:R 0.78 < threshold 2 — not worth it');
            rule.enabled = undefined;
            const on = classifyNoTrade('Realistic target (avoiding round numbers/magnets) gives R:R 0.78 < threshold 2 — not worth it');
            return off.near_miss === false && on.near_miss === true;
        })());
        t('ทุกกฎมี id / why_th / match ครบ',
            NEAR_MISS_RULES.every(r => r.id && r.why_th && r.match instanceof RegExp));
        t('id ไม่ซ้ำกัน', new Set(NEAR_MISS_RULES.map(r => r.id)).size === NEAR_MISS_RULES.length);

        // ประตูตัดสินถูกตามค่า GOLD_AI_GATE
        const gate = (g, dec) => {
            const x = fakeAuto(g ? { GOLD_AI_GATE: g } : {});
            x.goldGeminiService = { config: { has_key: true }, apiKey: 'k' };
            return x.shouldAskAiForSetup(dec).ask;
        };
        const near = { order_type: 'NO_TRADE', near_miss: true, near_miss_rule: 'rr-just-below' };
        const none = { order_type: 'NO_TRADE', near_miss: false };
        t('ค่าตั้งต้น = near_miss', fakeAuto({}).aiGate() === 'near_miss');
        t('ค่ามั่ว → ตกกลับเป็น near_miss', fakeAuto({ GOLD_AI_GATE: 'ลุย' }).aiGate() === 'near_miss');
        t('near_miss: รอบเฉียด → ถาม', gate('near_miss', near) === true);
        t('near_miss: รอบไม่มีอะไร → ไม่ถาม', gate('near_miss', none) === false);
        t('always: ถามหมดแม้ไม่มีอะไร', gate('always', none) === true);
        t('setup_only: ไม่ถามแม้เฉียด', gate('setup_only', near) === false);
    }

    console.log('\n=== 7. ตราสารอื่นใช้ได้ (EURUSD) ===');
    captured = [];
    const eu = makeService(JSON.stringify(goodProposal));
    await eu.propose('intraday', null, runtime, { profile: EURUSD_PROFILE, news: [], now: new Date(NOW) });
    const eusys = String(captured[0]?.config?.systemInstruction || '');
    t('system ใช้ persona/ตราสารของ EURUSD', eusys.includes('EURUSD') && !eusys.includes('XAUUSD'));
    t('system ระบุทศนิยม 5 ตำแหน่ง', eusys.includes('5 decimals'));
    t('system ใช้ playbook ของ intraday EURUSD',
        EURUSD_PROFILE.modes.intraday.playbook.every((p) => eusys.includes(p.slice(0, 40))));

    console.log('\n=== 8. รุ่นที่ไม่รับ thinking minimal → ถามซ้ำด้วย low แล้วจำไว้ ===');
    {
        const levels = [];
        const svc = new GoldGeminiService({ get: (k, d) => ({ ...env, GOLD_AI_THINKING: 'minimal', GEMINI_MODEL: 'gemini-x' })[k] ?? d });
        svc.logger = { log: () => {}, warn: (m) => logs.push(['warn', m]), error: (m) => logs.push(['error', m]) };
        const client = new GoogleGenAI({ apiKey: 'fake-key' });
        client.models.generateContent = async (args) => {
            const level = args.config.thinkingConfig.thinkingLevel;
            levels.push(level);
            if (level === 'MINIMAL') {
                throw new Error('{"error":{"code":400,"message":"Thinking level MINIMAL is not supported for this model. Please retry with other thinking level.","status":"INVALID_ARGUMENT"}}');
            }
            return { text: JSON.stringify(goodProposal), candidates: [{ finishReason: 'STOP' }] };
        };
        svc.client = client;
        const first = await svc.propose('scalp', series, runtime, { profile: XAUUSD_PROFILE, news, now: new Date(NOW) });
        t('รอบแรก: minimal โดนปฏิเสธ → ได้คำตอบจากการถามซ้ำด้วย low', first !== null && levels.join(',') === 'MINIMAL,LOW', levels.join(','));
        levels.length = 0;
        await svc.propose('scalp', series, runtime, { profile: XAUUSD_PROFILE, news, now: new Date(NOW) });
        t('รอบถัดไป: จำรุ่นไว้ ถามด้วย low ทันที (ไม่เสีย call พัง)', levels.join(',') === 'LOW', levels.join(','));
    }

    console.log(`\n${fail === 0 ? '✅ AI LEAD ผ่านหมด' : '❌ AI LEAD พัง'} ${pass}/${pass + fail}`);
    process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH', e); process.exit(1); });
