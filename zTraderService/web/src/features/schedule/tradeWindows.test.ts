import { describe, expect, it } from 'vitest';
import {
  TRADE_WINDOWS_AT,
  TRADE_WINDOWS_OUTSIDE_AT,
  tradeWindows,
  tradeWindowsOutside,
} from '../../test/tradeWindowsFixture';
import {
  ET,
  bkkRange,
  etDayToBkk,
  etToBkk,
  fmtAt,
  fmtIn,
  runs,
  summarize,
  symbolNow,
  tzOffsetMin,
  windowText,
} from './tradeWindows';

const NOW = new Date(TRADE_WINDOWS_AT); // Tue 03:00 ET, 15:00 BKK
const OUT = new Date(TRADE_WINDOWS_OUTSIDE_AT); // Mon 21:16 ET, Tue 09:16 BKK
const JULY = new Date('2026-07-01T12:00:00Z'); // New York on daylight time

describe('trade-window helpers', () => {
  it('converts ET clock times to Bangkok with the live New York offset', () => {
    expect(tzOffsetMin(ET, NOW)).toBe(-300); // EST in December
    expect(tzOffsetMin(ET, JULY)).toBe(-240); // EDT
    expect(etToBkk(150, NOW)).toBe('14:30'); // 02:30 ET
    expect(etToBkk(17 * 60 + 5, NOW)).toBe('05:05 +1d'); // FX Sunday open
    expect(etToBkk(150, JULY)).toBe('13:30');
    expect(bkkRange([150, 420], NOW)).toBe('14:30–19:00');
    expect(bkkRange([17 * 60, 18 * 60], NOW)).toBe('05:00–06:00'); // gold daily break
    expect(windowText([150, 420], NOW)).toBe(
      '02:30–07:00 ET (14:30–19:00 BKK)',
    );
  });

  it('turns ET weekdays into Bangkok weekdays', () => {
    expect(etDayToBkk(0, 17 * 60 + 5, NOW)).toBe('Mon 05:05'); // FX opens Sun 17:05 ET
    expect(etDayToBkk(5, 16 * 60 + 55, NOW)).toBe('Sat 04:55'); // FX closes Fri 16:55 ET
    expect(etDayToBkk(0, 18 * 60, NOW)).toBe('Mon 06:00'); // gold opens Sun 18:00 ET
    expect(etDayToBkk(5, 12 * 60, NOW)).toBe('Sat 00:00'); // Friday cutoff 12:00 ET
    expect(etDayToBkk(0, 17 * 60 + 5, JULY)).toBe('Mon 04:05');
  });

  it('formats times and durations', () => {
    expect(fmtAt('2026-12-01T12:00:00Z', NOW)).toBe('19:00');
    expect(fmtAt('2026-12-02T07:30:00Z', NOW)).toBe('Wed 14:30');
    expect(fmtAt('2026-12-01T12:00:00Z', NOW, ET)).toBe('07:00');
    expect(fmtIn(25 * 60_000)).toBe('25 min');
    expect(fmtIn(125 * 60_000)).toBe('2 h 05 min');
    expect(fmtIn(27 * 3_600_000)).toBe('1 d 3 h');
  });

  it('run-length encodes a strip', () => {
    expect(runs('XXTTTN')).toEqual([
      { ch: 'X', start: 0, len: 2 },
      { ch: 'T', start: 2, len: 3 },
      { ch: 'N', start: 5, len: 1 },
    ]);
    expect(runs('')).toEqual([]);
  });
});

describe('summarize: the trade window is the scalp/intraday windows', () => {
  it('15:00 BKK: inside the window on every symbol, until 19:00', () => {
    const s = summarize(tradeWindows(), NOW);
    expect(s.state).toBe('ok');
    expect(s.headline).toBe('In trade window · until 19:00');
    expect(s.symbols.map((x) => x.state)).toEqual(['ok', 'ok', 'ok', 'ok']);
    const gold = s.symbols.find((x) => x.key === 'XAUUSD');
    // gold may trade intraday only, so its window is intraday alone
    expect(gold?.text).toBe('in window (Intraday) until 19:00');
    expect(s.loop).toBe(
      'Loop on · selected: EURUSD Intraday/Swing, GBPUSD Intraday/Swing. May open trades now: EURUSD Intraday, EURUSD Swing, GBPUSD Intraday, GBPUSD Swing.',
    );
  });

  it('09:16 BKK with swing open: OUT of the window — the chip must not say "in window"', () => {
    const tw = tradeWindowsOutside();
    const s = summarize(tw, OUT);
    expect(s.state).toBe('warn');
    expect(s.headline).toBe(
      'Out of trade window · opens 14:00 (in 4 h 44 min)',
    );
    expect(s.symbols.map((x) => x.state)).toEqual([
      'warn',
      'warn',
      'warn',
      'warn',
    ]);
    const eurInst = tw.instruments.find((i) => i.key === 'EURUSD');
    expect(eurInst).toBeDefined();
    if (!eurInst) return;
    expect(symbolNow(eurInst, OUT).text).toBe(
      'out of window · next window 14:00 (in 4 h 44 min) · swing (no window): market open',
    );
    // GBPUSD: UK-data blackout 14:00–14:30 BKK, so its first window is 14:30
    const gbp = s.symbols.find((x) => x.key === 'GBPUSD');
    expect(gbp?.next).toBe('2026-12-01T07:30:00.000Z');
    // the loop itself (swing on EURUSD) would be allowed, and says so separately
    expect(s.loop).toBe(
      'Loop off · selected: EURUSD Swing. Would be allowed now: EURUSD Swing.',
    );
  });

  it('every market shut: market closed, the next window', () => {
    const tw = tradeWindowsOutside();
    for (const i of tw.instruments)
      i.market = { ...i.market, open: false, phase: 'weekend' };
    const s = summarize(tw, OUT);
    expect(s.state).toBe('off');
    expect(s.headline).toBe(
      'Market closed · window opens 14:00 (in 4 h 44 min)',
    );
  });
});
