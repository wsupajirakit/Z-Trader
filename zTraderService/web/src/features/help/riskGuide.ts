import { RISK_FIELDS } from '../risk/riskFields';

/**
 * The words of the "How to set risk" guide (the question mark in the top bar), in English and Thai.
 *
 * The guide is the one place in the dashboard with a second language, at the owner's request. Names
 * of things on the screen stay as the screen shows them in both languages, so they can be found;
 * `**name**` marks one. Field labels come from RISK_FIELDS: a renamed field renames itself here.
 */
export type GuideLang = 'en' | 'th';

export const GUIDE_LANG_KEY = 'zt:help-lang';
export const GUIDE_LANGS: readonly { id: GuideLang; label: string }[] = [
  { id: 'en', label: 'EN' },
  { id: 'th', label: 'ไทย' },
];

/** the language chosen before; else Thai for a Thai browser; else English */
export function loadGuideLang(): GuideLang {
  try {
    const saved = localStorage.getItem(GUIDE_LANG_KEY);
    if (saved === 'en' || saved === 'th') return saved;
  } catch {
    // storage blocked: fall through to the browser's language
  }
  return typeof navigator !== 'undefined' &&
    navigator.language.toLowerCase().startsWith('th')
    ? 'th'
    : 'en';
}

export function saveGuideLang(lang: GuideLang): void {
  try {
    localStorage.setItem(GUIDE_LANG_KEY, lang);
  } catch {
    // storage blocked: the choice lasts until the page is closed
  }
}

// ───────────── the fields of Settings → Risk limits ─────────────

/** one row per field of the form; the four lot caps share a row */
export const GUIDE_FIELD_KEYS = [
  'risk_usd_per_trade',
  'daily_max_loss_usd',
  'min_balance_usd',
  'max_open_positions',
  'max_open_positions_total',
  'min_confidence',
  'loss_cooldown_bars',
  'scalp_max_per_day',
  'max_lot',
] as const;
export type GuideFieldKey = (typeof GUIDE_FIELD_KEYS)[number];

/** the label as the form shows it */
export function guideFieldLabel(key: GuideFieldKey): string {
  if (key === 'max_lot') return 'Max lot XAUUSD · EURUSD · GBPUSD · USDJPY';
  return RISK_FIELDS.find((f) => f.key === key)?.label ?? key;
}

// ───────────── the worked example ─────────────

/** EURUSD: one pip of one lot is worth $10 */
const USD_PER_PIP_PER_LOT = 10;
const LOT_STEP = 0.01;
/** a trade may risk this many times the budget once its lot is rounded (GOLD_RISK_TOLERANCE) */
const TOLERANCE = 1.2;
const toStep = (lot: number) => Math.round(lot * 100) / 100;

export const GUIDE_EXAMPLE = {
  stopPips: 17.1,
  targetPips: 29.8,
  risks: [2, 6, 12, 20],
} as const;

/** the lot the bot sends: the nearest step, one step less while rounding up breaks the tolerance */
export function exampleLot(riskUsd: number, stopPips: number): number {
  const perLot = stopPips * USD_PER_PIP_PER_LOT;
  let lot = Math.max(LOT_STEP, toStep(riskUsd / perLot));
  while (lot > LOT_STEP && lot * perLot > riskUsd * TOLERANCE)
    lot = toStep(lot - LOT_STEP);
  return lot;
}

export interface ExampleRow {
  risk: number;
  lot: number;
  atStop: number;
  atTarget: number;
}

export function exampleRows(): ExampleRow[] {
  return GUIDE_EXAMPLE.risks.map((risk) => {
    const lot = exampleLot(risk, GUIDE_EXAMPLE.stopPips);
    return {
      risk,
      lot,
      atStop: lot * GUIDE_EXAMPLE.stopPips * USD_PER_PIP_PER_LOT,
      atTarget: lot * GUIDE_EXAMPLE.targetPips * USD_PER_PIP_PER_LOT,
    };
  });
}

// ───────────── the words ─────────────

export interface RiskGuideText {
  title: string;
  intro: string;
  ways: { title: string; items: string[] };
  fields: { title: string; text: Record<GuideFieldKey, string> };
  raise: {
    title: string;
    text: string;
    example: string;
    head: { risk: string; lot: string; atStop: string; atTarget: string };
    tip: string;
  };
  notes: { title: string; items: string[] };
}

const EXAMPLE_TRADE = `EURUSD, stop ${GUIDE_EXAMPLE.stopPips} pips, target ${GUIDE_EXAMPLE.targetPips} pips`;

export const RISK_GUIDE: Record<GuideLang, RiskGuideText> = {
  en: {
    title: 'How to set risk',
    intro:
      'Risk is set on the **Settings** page. What you save is used from the bot’s next round: no restart.',
    ways: {
      title: 'Two ways to set it',
      items: [
        '**Settings → Risk limits**: change a number and press **Save risk settings**.',
        '**Settings → Risk profiles**: **Apply** sets every limit at once, with what the bot trades, the AI check and the order rules. Applying never starts the bot.',
        '**Save current as profile** keeps your own numbers as a profile. A built-in profile cannot be edited here.',
        'Saving needs the operator role.',
      ],
    },
    fields: {
      title: 'What each number does',
      text: {
        risk_usd_per_trade:
          'The money lost when one trade hits its stop. The lot is worked out from it: a wider stop gets a smaller lot.',
        daily_max_loss_usd:
          'After losing this much in one day (UTC) the bot opens nothing new until the next day. Usually 3 × Risk per trade. 0 = off.',
        min_balance_usd:
          'While the account balance is below this the bot opens nothing new. 0 = no floor.',
        max_open_positions:
          'How many trades one instrument may have at once. An order still waiting for its price counts. 0 = no cap.',
        max_open_positions_total:
          'The same, across every instrument together. 0 = no extra cap.',
        min_confidence:
          'The rule scores each trade from 0 to 8. A trade below this is skipped: a higher number means fewer trades.',
        loss_cooldown_bars:
          'Bars to wait on an instrument after a losing trade before it may enter again.',
        scalp_max_per_day: 'The most scalp trades in one day.',
        max_lot:
          'The largest lot for that instrument, whatever Risk per trade says. If the lot stays small after you raise the risk, look here.',
      },
    },
    raise: {
      title: 'What changes when you raise Risk per trade',
      text: 'The entry, the stop and the target come from the trading rule and stay where they are. Only the lot grows, so the loss at the stop and the profit at the target grow together.',
      example: `Example: ${EXAMPLE_TRADE}`,
      head: {
        risk: 'Risk per trade',
        lot: 'Lot',
        atStop: 'At the stop',
        atTarget: 'At the target',
      },
      tip: 'To make every trade twice as large: double **Risk per trade**, and **Daily stop** with it.',
    },
    notes: {
      title: 'Good to know',
      items: [
        'The smallest lot is 0.01. A trade whose stop costs more than 1.2 × Risk per trade at 0.01 lot is skipped, so a low Risk per trade means fewer trades, not smaller ones.',
        'A trade the rule or the AI check is less sure of is sent at half or a quarter of the size.',
        '**Risk per trade × Open trades total** is what can be lost at one time.',
        'More risk makes the wins and the losses larger alike. It does not make the bot win more often: the rules have no measured edge.',
      ],
    },
  },
  th: {
    title: 'วิธีตั้งค่าความเสี่ยง',
    intro:
      'ตั้งค่าความเสี่ยงได้ที่หน้า **Settings** ค่าที่บันทึกจะถูกใช้ตั้งแต่รอบถัดไปของบอท ไม่ต้อง restart',
    ways: {
      title: 'ตั้งได้สองทาง',
      items: [
        '**Settings → Risk limits**: แก้ตัวเลข แล้วกด **Save risk settings**',
        '**Settings → Risk profiles**: กด **Apply** เพื่อตั้งทุกค่าพร้อมกัน รวมถึงคู่ที่เทรด AI check และกฎของออเดอร์ การ Apply ไม่ทำให้บอทเริ่มเทรดเอง',
        '**Save current as profile** เก็บตัวเลขของคุณไว้เป็นโปรไฟล์ ส่วนโปรไฟล์ built-in แก้ที่หน้านี้ไม่ได้',
        'ต้องมีสิทธิ์ operator จึงบันทึกได้',
      ],
    },
    fields: {
      title: 'แต่ละช่องคืออะไร',
      text: {
        risk_usd_per_trade:
          'เงินที่เสียเมื่อไม้หนึ่งโดน stop ขนาด lot คำนวณจากค่านี้ ถ้า stop กว้าง lot จะเล็กลง',
        daily_max_loss_usd:
          'ขาดทุนถึงยอดนี้ในหนึ่งวัน (เวลา UTC) บอทจะไม่เปิดไม้ใหม่จนถึงวันถัดไป ปกติใช้ 3 เท่าของ Risk per trade ใส่ 0 = ปิด',
        min_balance_usd: 'ถ้ายอดเงินในบัญชีต่ำกว่าค่านี้ บอทจะไม่เปิดไม้ใหม่ ใส่ 0 = ไม่มี',
        max_open_positions: 'จำนวนไม้ที่เปิดพร้อมกันได้ต่อหนึ่งคู่ ออเดอร์ที่ยังรอราคาก็นับด้วย ใส่ 0 = ไม่จำกัด',
        max_open_positions_total: 'จำนวนไม้ที่เปิดพร้อมกันได้รวมทุกคู่ ใส่ 0 = ไม่จำกัดเพิ่ม',
        min_confidence:
          'สูตรให้คะแนนแต่ละไม้ 0 ถึง 8 ไม้ที่คะแนนต่ำกว่าค่านี้จะถูกข้าม ยิ่งตั้งสูง ไม้ยิ่งน้อย',
        loss_cooldown_bars: 'จำนวนแท่งที่ต้องรอ ก่อนเข้าคู่เดิมได้อีกหลังไม้ที่ขาดทุน',
        scalp_max_per_day: 'จำนวนไม้ scalp สูงสุดในหนึ่งวัน',
        max_lot:
          'lot สูงสุดของคู่นั้น ไม่ว่า Risk per trade จะเป็นเท่าไร ถ้าเพิ่มความเสี่ยงแล้ว lot ยังเล็ก ให้ดูช่องนี้',
      },
    },
    raise: {
      title: 'เพิ่ม Risk per trade แล้วอะไรเปลี่ยน',
      text: 'จุดเข้า stop และ target มาจากสูตรเทรดและอยู่ที่เดิม สิ่งที่โตขึ้นคือ lot เท่านั้น ขาดทุนที่ stop กับกำไรที่ target จึงโตขึ้นพร้อมกัน',
      example: `ตัวอย่าง: ${EXAMPLE_TRADE}`,
      head: {
        risk: 'Risk per trade',
        lot: 'Lot',
        atStop: 'โดน stop',
        atTarget: 'ถึง target',
      },
      tip: 'อยากให้ทุกไม้ใหญ่ขึ้นสองเท่า: คูณสองทั้ง **Risk per trade** และ **Daily stop**',
    },
    notes: {
      title: 'ควรรู้',
      items: [
        'lot เล็กสุดคือ 0.01 ถ้า stop ของไม้นั้นที่ 0.01 lot แพงกว่า 1.2 เท่าของ Risk per trade ไม้นั้นจะถูกข้าม ตั้ง Risk per trade ต่ำจึงได้ไม้น้อยลง ไม่ใช่ไม้เล็กลง',
        'ไม้ที่สูตรหรือ AI check ไม่มั่นใจ จะส่งขนาดครึ่งหนึ่งหรือหนึ่งในสี่',
        '**Risk per trade × Open trades total** คือเงินที่เสียได้พร้อมกันในคราวเดียว',
        'ความเสี่ยงที่มากขึ้นทำให้ทั้งกำไรและขาดทุนใหญ่ขึ้นเท่ากัน ไม่ได้ทำให้บอทชนะบ่อยขึ้น: สูตรยังวัดไม่พบความได้เปรียบ',
      ],
    },
  },
};
