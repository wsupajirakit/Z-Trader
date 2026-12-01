import type { TradeWindows } from '../api/types';

/**
 * GET /api/dashboard/trade-windows, generated from dist/gold/domain/trade-schedule (all four modes,
 * flagged selected/allowed as GoldAutomateService.tradeWindows does).
 * INSIDE: Tue 2026-12-01 08:00 UTC (03:00 ET, 15:00 BKK), EURUSD + GBPUSD in the loop, intraday + swing, loop on.
 * OUTSIDE: Tue 2026-12-01 02:16 UTC (Mon 21:16 ET, 09:16 BKK), EURUSD only, swing only, loop off —
 * outside every scalp/intraday window while swing may trade (the state after a restart, 1 Dec 2026).
 */
export const TRADE_WINDOWS_AT = '2026-12-01T08:00:00.000Z';
export const TRADE_WINDOWS_OUTSIDE_AT = '2026-12-01T02:16:00.000Z';

export function tradeWindows(over: Partial<TradeWindows> = {}): TradeWindows {
  return {
    ...(structuredClone({
      now: '2026-12-01T08:00:00.000Z',
      loop_enabled: true,
      from: '2026-12-01T08:00:00.000Z',
      step_min: 5,
      slots: 288,
      instruments: [
        {
          key: 'XAUUSD',
          name: 'Gold',
          emoji: '🥇',
          in_loop: false,
          market: {
            open: true,
            reason: 'Gold market open (03:00 ET)',
            phase: 'open',
            et_time: '03:00',
            next_open_utc: null,
            minutes_to_open: null,
            minutes_to_close: 840,
          },
          hours: {
            open_et: 1080,
            close_et: 1020,
            daily_break_et: [1020, 1080],
            open_text: 'Sun 18:00 ET / Mon 06:00 BKK',
          },
          session: {
            scalp: [[120, 300]],
            intraday: [150, 420],
            blackouts: [
              {
                from: 480,
                to: 540,
                label: 'news blackout 08:00-09:00 ET (US data 08:30)',
              },
            ],
            friday_cutoff: 720,
          },
          modes: [
            {
              mode: 'scalp',
              kind: 'window',
              bar_min: 5,
              open: true,
              reason: null,
              until: '2026-12-01T10:00:00.000Z',
              next: null,
              selected: false,
              allowed: false,
            },
            {
              mode: 'intraday',
              kind: 'window',
              bar_min: 15,
              open: true,
              reason: null,
              until: '2026-12-01T12:00:00.000Z',
              next: null,
              selected: true,
              allowed: true,
            },
            {
              mode: 'swing',
              kind: 'any',
              bar_min: 60,
              open: true,
              reason: null,
              until: '2026-12-01T22:00:00.000Z',
              next: null,
              selected: true,
              allowed: false,
            },
            {
              mode: 'position',
              kind: 'daily',
              bar_min: 1440,
              open: true,
              reason: null,
              until: '2026-12-01T22:00:00.000Z',
              next: null,
              run_utc_hours: [22],
              next_run: null,
              selected: false,
              allowed: false,
            },
          ],
          blocked_modes: ['swing'],
          strip: {
            market:
              'OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOBBBBBBBBBBBBOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO',
            modes: {
              scalp:
                'TTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXCCCCCCCCCCCCXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTTTTTTTT',
              intraday:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXCCCCCCCCCCCCXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTT',
              swing:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTCCCCCCCCCCCCTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
              position:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTCCCCCCCCCCCCTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
            },
          },
        },
        {
          key: 'EURUSD',
          name: 'Euro/US Dollar',
          emoji: '🇪🇺',
          in_loop: true,
          market: {
            open: true,
            reason: 'FX market open (03:00 ET)',
            phase: 'open',
            et_time: '03:00',
            next_open_utc: null,
            minutes_to_open: null,
            minutes_to_close: 5155,
          },
          hours: {
            open_et: 1025,
            close_et: 1015,
            daily_break_et: null,
            open_text: 'Sun 17:05 ET / Mon 05:05 BKK',
          },
          session: {
            scalp: [[120, 300]],
            intraday: [150, 420],
            blackouts: [
              {
                from: 480,
                to: 540,
                label:
                  'news blackout 08:00-09:00 ET (US data 08:30 / ECB 08:15)',
              },
            ],
            friday_cutoff: 720,
          },
          modes: [
            {
              mode: 'scalp',
              kind: 'window',
              bar_min: 5,
              open: true,
              reason: null,
              until: '2026-12-01T10:00:00.000Z',
              next: null,
              selected: false,
              allowed: true,
            },
            {
              mode: 'intraday',
              kind: 'window',
              bar_min: 15,
              open: true,
              reason: null,
              until: '2026-12-01T12:00:00.000Z',
              next: null,
              selected: true,
              allowed: true,
            },
            {
              mode: 'swing',
              kind: 'any',
              bar_min: 60,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              selected: true,
              allowed: true,
            },
            {
              mode: 'position',
              kind: 'daily',
              bar_min: 1440,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              run_utc_hours: [22],
              next_run: '2026-12-01T22:10:00.000Z',
              selected: false,
              allowed: true,
            },
          ],
          blocked_modes: [],
          strip: {
            market:
              'OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO',
            modes: {
              scalp:
                'TTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTTTTTTTT',
              intraday:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTT',
              swing:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
              position:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
            },
          },
        },
        {
          key: 'GBPUSD',
          name: 'Pound/US Dollar',
          emoji: '🇬🇧',
          in_loop: true,
          market: {
            open: true,
            reason: 'FX market open (03:00 ET)',
            phase: 'open',
            et_time: '03:00',
            next_open_utc: null,
            minutes_to_open: null,
            minutes_to_close: 5155,
          },
          hours: {
            open_et: 1025,
            close_et: 1015,
            daily_break_et: null,
            open_text: 'Sun 17:05 ET / Mon 05:05 BKK',
          },
          session: {
            scalp: [[120, 300]],
            intraday: [150, 420],
            blackouts: [
              {
                from: 120,
                to: 150,
                label: 'news blackout 02:00-02:30 ET (UK data 07:00 London)',
              },
              {
                from: 480,
                to: 540,
                label: 'news blackout 08:00-09:00 ET (US data 08:30)',
              },
            ],
            friday_cutoff: 720,
          },
          modes: [
            {
              mode: 'scalp',
              kind: 'window',
              bar_min: 5,
              open: true,
              reason: null,
              until: '2026-12-01T10:00:00.000Z',
              next: null,
              selected: false,
              allowed: true,
            },
            {
              mode: 'intraday',
              kind: 'window',
              bar_min: 15,
              open: true,
              reason: null,
              until: '2026-12-01T12:00:00.000Z',
              next: null,
              selected: true,
              allowed: true,
            },
            {
              mode: 'swing',
              kind: 'any',
              bar_min: 60,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              selected: true,
              allowed: true,
            },
            {
              mode: 'position',
              kind: 'daily',
              bar_min: 1440,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              run_utc_hours: [22],
              next_run: '2026-12-01T22:10:00.000Z',
              selected: false,
              allowed: true,
            },
          ],
          blocked_modes: [],
          strip: {
            market:
              'OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO',
            modes: {
              scalp:
                'TTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNTTTTTT',
              intraday:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNTTTTTT',
              swing:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
              position:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
            },
          },
        },
        {
          key: 'USDJPY',
          name: 'US Dollar/Yen',
          emoji: '🇯🇵',
          in_loop: false,
          market: {
            open: true,
            reason: 'FX market open (03:00 ET)',
            phase: 'open',
            et_time: '03:00',
            next_open_utc: null,
            minutes_to_open: null,
            minutes_to_close: 5155,
          },
          hours: {
            open_et: 1025,
            close_et: 1015,
            daily_break_et: null,
            open_text: 'Sun 17:05 ET / Mon 05:05 BKK',
          },
          session: {
            scalp: [[120, 300]],
            intraday: [150, 420],
            blackouts: [
              {
                from: 480,
                to: 540,
                label: 'news blackout 08:00-09:00 ET (US data 08:30)',
              },
            ],
            friday_cutoff: 720,
          },
          modes: [
            {
              mode: 'scalp',
              kind: 'window',
              bar_min: 5,
              open: true,
              reason: null,
              until: '2026-12-01T10:00:00.000Z',
              next: null,
              selected: false,
              allowed: true,
            },
            {
              mode: 'intraday',
              kind: 'window',
              bar_min: 15,
              open: true,
              reason: null,
              until: '2026-12-01T12:00:00.000Z',
              next: null,
              selected: true,
              allowed: true,
            },
            {
              mode: 'swing',
              kind: 'any',
              bar_min: 60,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              selected: true,
              allowed: true,
            },
            {
              mode: 'position',
              kind: 'daily',
              bar_min: 1440,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              run_utc_hours: [22],
              next_run: '2026-12-01T22:10:00.000Z',
              selected: false,
              allowed: true,
            },
          ],
          blocked_modes: [],
          strip: {
            market:
              'OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO',
            modes: {
              scalp:
                'TTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTTTTTTTT',
              intraday:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTT',
              swing:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
              position:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
            },
          },
        },
      ],
    }) as TradeWindows),
    ...over,
  };
}

export function tradeWindowsOutside(
  over: Partial<TradeWindows> = {},
): TradeWindows {
  return {
    ...(structuredClone({
      now: '2026-12-01T02:16:00.000Z',
      loop_enabled: false,
      from: '2026-12-01T02:00:00.000Z',
      step_min: 5,
      slots: 288,
      instruments: [
        {
          key: 'XAUUSD',
          name: 'Gold',
          emoji: '🥇',
          in_loop: false,
          market: {
            open: true,
            reason: 'Gold market open (21:16 ET)',
            phase: 'open',
            et_time: '21:16',
            next_open_utc: null,
            minutes_to_open: null,
            minutes_to_close: 1184,
          },
          hours: {
            open_et: 1080,
            close_et: 1020,
            daily_break_et: [1020, 1080],
            open_text: 'Sun 18:00 ET / Mon 06:00 BKK',
          },
          session: {
            scalp: [[120, 300]],
            intraday: [150, 420],
            blackouts: [
              {
                from: 480,
                to: 540,
                label: 'news blackout 08:00-09:00 ET (US data 08:30)',
              },
            ],
            friday_cutoff: 720,
          },
          modes: [
            {
              mode: 'scalp',
              kind: 'window',
              bar_min: 5,
              open: false,
              reason: 'outside the scalp window (02:00-05:00 ET)',
              until: null,
              next: '2026-12-01T07:00:00.000Z',
              selected: false,
              allowed: false,
            },
            {
              mode: 'intraday',
              kind: 'window',
              bar_min: 15,
              open: false,
              reason: 'outside the intraday window (02:30–07:00 ET)',
              until: null,
              next: '2026-12-01T07:30:00.000Z',
              selected: false,
              allowed: true,
            },
            {
              mode: 'swing',
              kind: 'any',
              bar_min: 60,
              open: true,
              reason: null,
              until: '2026-12-01T22:00:00.000Z',
              next: null,
              selected: true,
              allowed: false,
            },
            {
              mode: 'position',
              kind: 'daily',
              bar_min: 1440,
              open: true,
              reason: null,
              until: '2026-12-01T22:00:00.000Z',
              next: null,
              run_utc_hours: [22],
              next_run: null,
              selected: false,
              allowed: false,
            },
          ],
          blocked_modes: ['swing'],
          strip: {
            market:
              'OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOBBBBBBBBBBBBOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO',
            modes: {
              scalp:
                'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXCCCCCCCCCCCCXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
              intraday:
                'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXCCCCCCCCCCCCXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
              swing:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTCCCCCCCCCCCCTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
              position:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTCCCCCCCCCCCCTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
            },
          },
        },
        {
          key: 'EURUSD',
          name: 'Euro/US Dollar',
          emoji: '🇪🇺',
          in_loop: true,
          market: {
            open: true,
            reason: 'FX market open (21:16 ET)',
            phase: 'open',
            et_time: '21:16',
            next_open_utc: null,
            minutes_to_open: null,
            minutes_to_close: 5499,
          },
          hours: {
            open_et: 1025,
            close_et: 1015,
            daily_break_et: null,
            open_text: 'Sun 17:05 ET / Mon 05:05 BKK',
          },
          session: {
            scalp: [[120, 300]],
            intraday: [150, 420],
            blackouts: [
              {
                from: 480,
                to: 540,
                label:
                  'news blackout 08:00-09:00 ET (US data 08:30 / ECB 08:15)',
              },
            ],
            friday_cutoff: 720,
          },
          modes: [
            {
              mode: 'scalp',
              kind: 'window',
              bar_min: 5,
              open: false,
              reason: 'outside the scalp window (02:00-05:00 ET)',
              until: null,
              next: '2026-12-01T07:00:00.000Z',
              selected: false,
              allowed: true,
            },
            {
              mode: 'intraday',
              kind: 'window',
              bar_min: 15,
              open: false,
              reason: 'outside the intraday window (02:30–07:00 ET)',
              until: null,
              next: '2026-12-01T07:30:00.000Z',
              selected: false,
              allowed: true,
            },
            {
              mode: 'swing',
              kind: 'any',
              bar_min: 60,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              selected: true,
              allowed: true,
            },
            {
              mode: 'position',
              kind: 'daily',
              bar_min: 1440,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              run_utc_hours: [22],
              next_run: '2026-12-01T22:10:00.000Z',
              selected: false,
              allowed: true,
            },
          ],
          blocked_modes: [],
          strip: {
            market:
              'OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO',
            modes: {
              scalp:
                'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
              intraday:
                'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
              swing:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
              position:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
            },
          },
        },
        {
          key: 'GBPUSD',
          name: 'Pound/US Dollar',
          emoji: '🇬🇧',
          in_loop: false,
          market: {
            open: true,
            reason: 'FX market open (21:16 ET)',
            phase: 'open',
            et_time: '21:16',
            next_open_utc: null,
            minutes_to_open: null,
            minutes_to_close: 5499,
          },
          hours: {
            open_et: 1025,
            close_et: 1015,
            daily_break_et: null,
            open_text: 'Sun 17:05 ET / Mon 05:05 BKK',
          },
          session: {
            scalp: [[120, 300]],
            intraday: [150, 420],
            blackouts: [
              {
                from: 120,
                to: 150,
                label: 'news blackout 02:00-02:30 ET (UK data 07:00 London)',
              },
              {
                from: 480,
                to: 540,
                label: 'news blackout 08:00-09:00 ET (US data 08:30)',
              },
            ],
            friday_cutoff: 720,
          },
          modes: [
            {
              mode: 'scalp',
              kind: 'window',
              bar_min: 5,
              open: false,
              reason: 'outside the scalp window (02:00-05:00 ET)',
              until: null,
              next: '2026-12-01T07:30:00.000Z',
              selected: false,
              allowed: true,
            },
            {
              mode: 'intraday',
              kind: 'window',
              bar_min: 15,
              open: false,
              reason: 'outside the intraday window (02:30–07:00 ET)',
              until: null,
              next: '2026-12-01T07:30:00.000Z',
              selected: false,
              allowed: true,
            },
            {
              mode: 'swing',
              kind: 'any',
              bar_min: 60,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              selected: true,
              allowed: true,
            },
            {
              mode: 'position',
              kind: 'daily',
              bar_min: 1440,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              run_utc_hours: [22],
              next_run: '2026-12-01T22:10:00.000Z',
              selected: false,
              allowed: true,
            },
          ],
          blocked_modes: [],
          strip: {
            market:
              'OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO',
            modes: {
              scalp:
                'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
              intraday:
                'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
              swing:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
              position:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
            },
          },
        },
        {
          key: 'USDJPY',
          name: 'US Dollar/Yen',
          emoji: '🇯🇵',
          in_loop: false,
          market: {
            open: true,
            reason: 'FX market open (21:16 ET)',
            phase: 'open',
            et_time: '21:16',
            next_open_utc: null,
            minutes_to_open: null,
            minutes_to_close: 5499,
          },
          hours: {
            open_et: 1025,
            close_et: 1015,
            daily_break_et: null,
            open_text: 'Sun 17:05 ET / Mon 05:05 BKK',
          },
          session: {
            scalp: [[120, 300]],
            intraday: [150, 420],
            blackouts: [
              {
                from: 480,
                to: 540,
                label: 'news blackout 08:00-09:00 ET (US data 08:30)',
              },
            ],
            friday_cutoff: 720,
          },
          modes: [
            {
              mode: 'scalp',
              kind: 'window',
              bar_min: 5,
              open: false,
              reason: 'outside the scalp window (02:00-05:00 ET)',
              until: null,
              next: '2026-12-01T07:00:00.000Z',
              selected: false,
              allowed: true,
            },
            {
              mode: 'intraday',
              kind: 'window',
              bar_min: 15,
              open: false,
              reason: 'outside the intraday window (02:30–07:00 ET)',
              until: null,
              next: '2026-12-01T07:30:00.000Z',
              selected: false,
              allowed: true,
            },
            {
              mode: 'swing',
              kind: 'any',
              bar_min: 60,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              selected: true,
              allowed: true,
            },
            {
              mode: 'position',
              kind: 'daily',
              bar_min: 1440,
              open: true,
              reason: null,
              until: '2026-12-04T21:55:00.000Z',
              next: null,
              run_utc_hours: [22],
              next_run: '2026-12-01T22:10:00.000Z',
              selected: false,
              allowed: true,
            },
          ],
          blocked_modes: [],
          strip: {
            market:
              'OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO',
            modes: {
              scalp:
                'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
              intraday:
                'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTXXXXXXXXXXXXNNNNNNNNNNNNXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
              swing:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
              position:
                'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
            },
          },
        },
      ],
    }) as TradeWindows),
    ...over,
  };
}
