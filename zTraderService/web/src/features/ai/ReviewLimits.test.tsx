import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReviewOptionsState, TradeReviewState } from '../../api/types';
import { terminalStore } from '../../shell/terminalStore';
import { baseRoutes, settings } from '../../test/fixtures';
import { json, stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { AiSettings } from './AiSettings';
import { ORDER_MOMENTS, POSITION_MOMENTS } from './aiOptions';

const SAVE = 'POST /api/dashboard/settings';
const GET = 'GET /api/dashboard/settings';
const WITH_AI: TradeReviewState = {
  mode: 'act',
  max_per_day: 8,
  used_today: 0,
  ai: true,
};
const WITHOUT_AI: TradeReviewState = { ...WITH_AI, ai: false };
const DEFAULTS: ReviewOptionsState = settings().review_options!;

afterEach(() => {
  terminalStore.reset();
});

/** a server that keeps what is saved: the panel reads the settings again after every save */
function server(review: TradeReviewState, start: Partial<ReviewOptionsState>) {
  let options: ReviewOptionsState = { ...DEFAULTS, ...start };
  const body = () =>
    settings({ trade_review: review, review_options: options });
  return {
    ...baseRoutes(),
    [GET]: () => json(body()),
    [SAVE]: (req: { body: unknown }) => {
      const b = req.body as {
        review_position_moments?: string[];
        review_order_moments?: string[];
        review_actions?: ReviewOptionsState['actions'];
        review_min_confidence?: number;
        review_min_stop_gap_r?: number;
      };
      options = {
        position_moments: b.review_position_moments ?? options.position_moments,
        order_moments: b.review_order_moments ?? options.order_moments,
        actions: b.review_actions ?? options.actions,
        min_confidence: b.review_min_confidence ?? options.min_confidence,
        min_stop_gap_r: b.review_min_stop_gap_r ?? options.min_stop_gap_r,
      };
      return json(body());
    },
  };
}
const posted = (calls: { method: string; body?: unknown }[]) =>
  calls.filter((c) => c.method === 'POST').map((c) => c.body);
const box = (group: HTMLElement, name: RegExp) =>
  within(group).getByRole('checkbox', { name });
const pressed = (group: HTMLElement, name: string) =>
  within(group).getByRole('button', { name }).getAttribute('aria-pressed');

describe('AI settings: review moments', () => {
  it('without the AI: the one moment the record answers can be switched; the others wait for the AI, and positions are not reviewed', async () => {
    const calls = stubFetch(server(WITHOUT_AI, {}));
    renderCard(<AiSettings />);
    const orders = await screen.findByRole('group', { name: 'Waiting order' });
    expect(within(orders).getAllByRole('checkbox')).toHaveLength(4);
    const reach = box(orders, /^Out of reach/);
    expect(reach).toBeChecked();
    expect(reach).toBeEnabled();
    for (const name of [/^Target first/, /^About to fill/, /^New session/]) {
      expect(box(orders, name)).toBeDisabled();
      expect(box(orders, name)).toBeChecked();
    }
    expect(within(orders).getAllByText(/With the AI only\./)).toHaveLength(3);
    // the measured record is in view where the moment is switched
    expect(
      within(orders).getByText(
        /Of 560 such setups 4 filled later, and those lost 2\.97R together/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Not reviewed without the AI: no fixed answer/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'Open position' }),
    ).not.toBeInTheDocument();
    // the limits are limits on the AI's answers: without the AI there is nothing to limit
    expect(
      screen.queryByRole('region', { name: 'Review limits' }),
    ).not.toBeInTheDocument();

    await userEvent.click(reach);
    await waitFor(() => {
      expect(posted(calls)).toEqual([
        {
          review_order_moments: [
            'target_first',
            'about_to_fill',
            'session_change',
          ],
        },
      ]);
    });
    await waitFor(() => {
      expect(
        box(
          screen.getByRole('group', { name: 'Waiting order' }),
          /^Out of reach/,
        ),
      ).not.toBeChecked();
    });
  });

  it('with the AI: every moment of an order and of a position has its own switch, with what the replay said', async () => {
    const calls = stubFetch(server(WITH_AI, {}));
    renderCard(<AiSettings />);
    const positions = await screen.findByRole('group', {
      name: 'Open position',
    });
    const orders = screen.getByRole('group', { name: 'Waiting order' });
    expect(within(positions).getAllByRole('checkbox')).toHaveLength(
      POSITION_MOMENTS.length,
    );
    expect(POSITION_MOMENTS).toHaveLength(8);
    expect(ORDER_MOMENTS).toHaveLength(4);
    for (const c of [
      ...within(positions).getAllByRole('checkbox'),
      ...within(orders).getAllByRole('checkbox'),
    ]) {
      expect(c).toBeChecked();
      expect(c).toBeEnabled();
    }
    expect(screen.queryByText(/With the AI only\./)).not.toBeInTheDocument();
    expect(
      within(positions).getByText(
        /Closing every time: −55\.9R intraday, −3\.9R swing\. It pays only when it is right in 89% \/ 87% of the trades\./,
      ),
    ).toBeInTheDocument();
    expect(within(positions).getAllByText('Not replayed.')).toHaveLength(4);
    expect(
      screen.getByText(
        /none beat leaving the trade alone in both the training and the validation years/,
      ),
    ).toBeInTheDocument();

    // one switch off: the list goes out whole, in the order of the list
    await userEvent.click(box(positions, /^Stalled/));
    await waitFor(() => {
      expect(posted(calls)).toEqual([
        {
          review_position_moments: [
            'near_stop',
            'weekend',
            'day_end',
            'near_target',
            'gave_back',
            'profit_1r',
            'opposite_signal',
          ],
        },
      ]);
    });
    await waitFor(() => {
      expect(
        box(screen.getByRole('group', { name: 'Open position' }), /^Stalled/),
      ).not.toBeChecked();
    });
    // and on again
    await userEvent.click(
      box(screen.getByRole('group', { name: 'Open position' }), /^Stalled/),
    );
    await waitFor(() => {
      expect(
        (posted(calls)[1] as { review_position_moments: string[] })
          .review_position_moments,
      ).toHaveLength(8);
    });
    // an order's moment does not touch the positions' list
    await userEvent.click(
      box(screen.getByRole('group', { name: 'Waiting order' }), /^New session/),
    );
    await waitFor(() => {
      expect(posted(calls)[2]).toEqual({
        review_order_moments: ['out_of_reach', 'target_first', 'about_to_fill'],
      });
    });
  });

  it('what was saved is what is shown: some moments off, none at all', async () => {
    stubFetch(
      server(WITH_AI, {
        position_moments: ['near_stop', 'gave_back'],
        order_moments: [],
      }),
    );
    renderCard(<AiSettings />);
    const positions = await screen.findByRole('group', {
      name: 'Open position',
    });
    expect(box(positions, /^Near the stop/)).toBeChecked();
    expect(box(positions, /^Gave back half/)).toBeChecked();
    expect(box(positions, /^\+1R shown/)).not.toBeChecked();
    expect(box(positions, /^Other side proposed/)).not.toBeChecked();
    for (const c of within(
      screen.getByRole('group', { name: 'Waiting order' }),
    ).getAllByRole('checkbox'))
      expect(c).not.toBeChecked();
  });

  it('the review disabled, or a server from before these settings: the groups are left out', async () => {
    stubFetch(server({ ...WITH_AI, mode: 'off' }, {}));
    const off = renderCard(<AiSettings />);
    await screen.findByRole('group', { name: 'Trade review' });
    expect(
      screen.queryByRole('region', { name: 'Review moments' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Review limits' }),
    ).not.toBeInTheDocument();
    off.unmount();

    const old = settings({ trade_review: WITH_AI });
    delete old.review_options;
    stubFetch({ ...baseRoutes(), [GET]: old });
    renderCard(<AiSettings />);
    await screen.findByRole('group', { name: 'AI review mode' });
    expect(
      screen.queryByRole('region', { name: 'Review moments' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Review limits' }),
    ).not.toBeInTheDocument();
  });
});

describe('AI settings: review limits', () => {
  it('with the AI: both answers, any confidence and 0.25R by default; each is saved on its own', async () => {
    const calls = stubFetch(server(WITH_AI, {}));
    renderCard(<AiSettings />);
    const may = await screen.findByRole('group', {
      name: 'What a review may do to an open position',
    });
    expect(pressed(may, 'Tighten the stop')).toBe('true');
    expect(pressed(may, 'Close the position')).toBe('true');
    const conf = screen.getByRole('group', { name: 'Minimum AI confidence' });
    expect(pressed(conf, 'Any')).toBe('true');
    const room = screen.getByRole('group', {
      name: 'Room a tightened stop keeps',
    });
    expect(pressed(room, '0.25R')).toBe('true');
    expect(
      screen.getByText(/Both answers are offered to the AI\./),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Unmeasured: what these limits do to the result is not known/,
      ),
    ).toBeInTheDocument();

    // a review may no longer close
    await userEvent.click(
      within(may).getByRole('button', { name: 'Close the position' }),
    );
    await waitFor(() => {
      expect(posted(calls)).toEqual([{ review_actions: ['tighten'] }]);
    });
    expect(
      await screen.findByText(/Only "Tighten the stop" is offered to the AI\./),
    ).toBeInTheDocument();
    // nor tighten: nothing is left for a review of a position to do
    await userEvent.click(
      within(
        screen.getByRole('group', {
          name: 'What a review may do to an open position',
        }),
      ).getByRole('button', { name: 'Tighten the stop' }),
    );
    await waitFor(() => {
      expect(posted(calls)[1]).toEqual({ review_actions: [] });
    });
    expect(
      await screen.findByText(/Neither: open positions are not reviewed/),
    ).toBeInTheDocument();

    await userEvent.click(
      within(
        screen.getByRole('group', { name: 'Minimum AI confidence' }),
      ).getByRole('button', { name: '7+' }),
    );
    await waitFor(() => {
      expect(posted(calls)[2]).toEqual({ review_min_confidence: 7 });
    });
    await userEvent.click(
      within(
        screen.getByRole('group', { name: 'Room a tightened stop keeps' }),
      ).getByRole('button', { name: '1R' }),
    );
    await waitFor(() => {
      expect(posted(calls)[3]).toEqual({ review_min_stop_gap_r: 1 });
    });
    await waitFor(() => {
      expect(
        pressed(
          screen.getByRole('group', { name: 'Room a tightened stop keeps' }),
          '1R',
        ),
      ).toBe('true');
    });
    expect(
      pressed(
        screen.getByRole('group', { name: 'Minimum AI confidence' }),
        '7+',
      ),
    ).toBe('true');
    // pressing what is already chosen saves nothing
    await userEvent.click(
      within(
        screen.getByRole('group', { name: 'Minimum AI confidence' }),
      ).getByRole('button', { name: '7+' }),
    );
    expect(posted(calls)).toHaveLength(4);
  });

  it('a saved value that is not one of the choices is shown as a choice of its own', async () => {
    stubFetch(
      server(WITH_AI, {
        min_confidence: 3,
        min_stop_gap_r: 2.5,
        actions: ['close'],
      }),
    );
    renderCard(<AiSettings />);
    const conf = await screen.findByRole('group', {
      name: 'Minimum AI confidence',
    });
    expect(pressed(conf, '3+')).toBe('true');
    expect(
      within(conf)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Any', '3+', '5+', '6+', '7+', '8+', '9+']);
    const room = screen.getByRole('group', {
      name: 'Room a tightened stop keeps',
    });
    expect(pressed(room, '2.5R')).toBe('true');
    const may = screen.getByRole('group', {
      name: 'What a review may do to an open position',
    });
    expect(pressed(may, 'Tighten the stop')).toBe('false');
    expect(pressed(may, 'Close the position')).toBe('true');
    expect(
      screen.getByText(/Only "Close the position" is offered to the AI\./),
    ).toBeInTheDocument();
  });

  it('a viewer sees the moments and the limits and cannot change them', async () => {
    const calls = stubFetch(server(WITH_AI, {}));
    renderCard(<AiSettings />, 'viewer');
    const positions = await screen.findByRole('group', {
      name: 'Open position',
    });
    for (const c of [
      ...within(positions).getAllByRole('checkbox'),
      ...within(
        screen.getByRole('group', { name: 'Waiting order' }),
      ).getAllByRole('checkbox'),
    ])
      expect(c).toBeDisabled();
    for (const name of [
      'What a review may do to an open position',
      'Minimum AI confidence',
      'Room a tightened stop keeps',
    ])
      for (const b of within(screen.getByRole('group', { name })).getAllByRole(
        'button',
      ))
        expect(b).toBeDisabled();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('the two groups fold away like the others', async () => {
    stubFetch(server(WITH_AI, {}));
    renderCard(<AiSettings />);
    await screen.findByRole('group', { name: 'Open position' });
    for (const title of ['Review moments', 'Review limits'])
      await userEvent.click(
        within(screen.getByRole('region', { name: title })).getByRole(
          'button',
          { name: title },
        ),
      );
    expect(
      screen.queryByRole('group', { name: 'Open position' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'Minimum AI confidence' }),
    ).not.toBeInTheDocument();
    expect(terminalStore.get().folded).toEqual([
      'ai:review-moments',
      'ai:review-limits',
    ]);
    // the AI review mode above them is still there
    expect(
      screen.getByRole('group', { name: 'AI review mode' }),
    ).toBeInTheDocument();
  });
});
