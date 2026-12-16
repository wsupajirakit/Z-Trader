import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { TradeReviewState } from '../../api/types';
import { terminalStore } from '../../shell/terminalStore';
import { baseRoutes, settings } from '../../test/fixtures';
import { json, stubFetch } from '../../test/fetchStub';
import { renderCard } from '../../test/renderWithProviders';
import { AiSettings } from './AiSettings';

const SAVE = 'POST /api/dashboard/settings';
const GET = 'GET /api/dashboard/settings';

// what is folded is a saved preference: every test starts unfolded
afterEach(() => {
  terminalStore.reset();
});

const withReview = (review: TradeReviewState) => ({
  ...baseRoutes(),
  [GET]: settings({ trade_review: review }),
});
/** a server that keeps what is saved: the page reads the settings again after every save */
function server(start: TradeReviewState) {
  let review = start;
  return {
    ...baseRoutes(),
    [GET]: () => json(settings({ trade_review: review })),
    [SAVE]: (req: { body: unknown }) => {
      const b = req.body as {
        trade_review?: TradeReviewState['mode'];
        trade_review_ai?: boolean;
        trade_review_max_per_day?: number;
      };
      review = {
        ...review,
        ...(b.trade_review ? { mode: b.trade_review } : {}),
        ...(b.trade_review_ai == null ? {} : { ai: b.trade_review_ai }),
        ...(b.trade_review_max_per_day == null
          ? {}
          : { max_per_day: b.trade_review_max_per_day }),
      };
      return json(settings({ trade_review: review }));
    },
  };
}
const posted = (calls: { method: string; body?: unknown }[]) =>
  calls.filter((c) => c.method === 'POST').map((c) => c.body);

describe('AI settings: trade review', () => {
  it('the review is enabled and runs without the AI by default; no AI cap is shown for it', async () => {
    stubFetch(baseRoutes());
    renderCard(<AiSettings />);
    const group = await screen.findByRole('group', { name: 'Trade review' });
    expect(
      within(group).getByRole('button', { name: 'Enabled' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(group).getByRole('button', { name: 'Disabled' }),
    ).toHaveAttribute('aria-pressed', 'false');
    // enabled: what an answer does
    const does = screen.getByRole('group', {
      name: 'What a review answer does',
    });
    expect(within(does).getByRole('button', { name: 'Act' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      within(does).getByRole('button', { name: 'Advise' }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.getByText(/It can only take risk off: move a stop closer/),
    ).toBeInTheDocument();
    // and whether the AI is used: without, the default
    const ai = screen.getByRole('group', { name: 'AI review mode' });
    expect(
      within(ai).getByRole('button', { name: 'Without AI' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(within(ai).getByRole('button', { name: 'With AI' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(
      screen.getByText(/No AI call\. One moment is reviewed/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/of 560 such setups 4 filled later/),
    ).toBeInTheDocument();
    // the cap of a day counts AI reviews: not shown without the AI
    expect(screen.queryByLabelText('Reviews / day')).not.toBeInTheDocument();
    expect(screen.queryByText(/AI reviews:/)).not.toBeInTheDocument();
  });

  it('disabled: only the switch is left; "AI review mode" comes after the review is enabled', async () => {
    // disabled with the AI mode on: the mode is not shown until the review is enabled
    const calls = stubFetch(
      server({ mode: 'off', max_per_day: 8, used_today: 0, ai: true }),
    );
    renderCard(<AiSettings />);
    const group = await screen.findByRole('group', { name: 'Trade review' });
    expect(
      within(group).getByRole('button', { name: 'Disabled' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/^No review\. An open trade keeps its stop/));
    expect(
      screen.queryByRole('group', { name: 'AI review mode' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'AI review mode' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'What a review answer does' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Reviews / day')).not.toBeInTheDocument();

    // enabling it saves "act", and the AI mode appears
    await userEvent.click(
      within(group).getByRole('button', { name: 'Enabled' }),
    );
    await waitFor(() => {
      expect(posted(calls)).toEqual([{ trade_review: 'act' }]);
    });
    const ai = await screen.findByRole('group', { name: 'AI review mode' });
    expect(within(ai).getByRole('button', { name: 'With AI' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(
      screen.getByRole('group', { name: 'What a review answer does' }),
    ).toBeInTheDocument();
  });

  it('an operator disables the review; pressing what is already chosen saves nothing', async () => {
    const calls = stubFetch(
      server({ mode: 'act', max_per_day: 8, used_today: 2, ai: false }),
    );
    renderCard(<AiSettings />);
    const group = await screen.findByRole('group', { name: 'Trade review' });
    await userEvent.click(
      within(group).getByRole('button', { name: 'Enabled' }),
    );
    await userEvent.click(
      within(screen.getByRole('group', { name: 'AI review mode' })).getByRole(
        'button',
        { name: 'Without AI' },
      ),
    );
    expect(posted(calls)).toEqual([]);
    await userEvent.click(
      within(group).getByRole('button', { name: 'Disabled' }),
    );
    await waitFor(() => {
      expect(posted(calls)).toEqual([{ trade_review: 'off' }]);
    });
    await waitFor(() => {
      expect(
        screen.queryByRole('group', { name: 'AI review mode' }),
      ).not.toBeInTheDocument();
    });
  });

  it('with the AI: the AI reviews of the day and their cap are shown; each change is saved on its own', async () => {
    const calls = stubFetch(
      server({ mode: 'act', max_per_day: 8, used_today: 2, ai: false }),
    );
    renderCard(<AiSettings />);
    const ai = await screen.findByRole('group', { name: 'AI review mode' });
    await userEvent.click(within(ai).getByRole('button', { name: 'With AI' }));
    await waitFor(() => {
      expect(posted(calls)).toEqual([{ trade_review_ai: true }]);
    });
    expect(await screen.findByText('AI reviews: 2 / 8 today')).toBeVisible();
    expect(
      screen.getByText(/Every moment is put to the AI with the chart/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Unmeasured: its effect on the result is not known/),
    ).toBeInTheDocument();

    const perDay = screen.getByLabelText('Reviews / day');
    await userEvent.clear(perDay);
    await userEvent.type(perDay, '3');
    await userEvent.tab();
    await waitFor(() => {
      expect(posted(calls).pop()).toEqual({ trade_review_max_per_day: 3 });
    });

    await userEvent.click(
      within(
        screen.getByRole('group', { name: 'What a review answer does' }),
      ).getByRole('button', { name: 'Advise' }),
    );
    await waitFor(() => {
      expect(posted(calls).pop()).toEqual({ trade_review: 'advise' });
    });
    expect(posted(calls)).toHaveLength(3);
    // advise is still an enabled review: the AI mode and its cap stay
    expect(await screen.findByText('AI reviews: 2 / 3 today')).toBeVisible();
    expect(
      within(screen.getByRole('group', { name: 'Trade review' })).getByRole(
        'button',
        { name: 'Enabled' },
      ),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('with the AI, switching back saves "without"; advise says nothing is changed', async () => {
    const calls = stubFetch(
      server({ mode: 'advise', max_per_day: 0, used_today: 0, ai: true }),
    );
    renderCard(<AiSettings />);
    const ai = await screen.findByRole('group', { name: 'AI review mode' });
    expect(within(ai).getByRole('button', { name: 'With AI' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('AI reviews: 0 / ∞ today')).toBeInTheDocument();
    expect(
      screen.getByText(
        /^Advise: the answer of a review is recorded and sent to Telegram\. Nothing is changed\./,
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      within(ai).getByRole('button', { name: 'Without AI' }),
    );
    await waitFor(() => {
      expect(posted(calls)).toEqual([{ trade_review_ai: false }]);
    });
    // without the AI there is no AI cap to show
    await waitFor(() => {
      expect(screen.queryByText(/AI reviews:/)).not.toBeInTheDocument();
    });
    expect(screen.queryByLabelText('Reviews / day')).not.toBeInTheDocument();
  });

  it('with the AI and no AI key on the server: says that the AI cannot be asked', async () => {
    const s = settings({
      trade_review: { mode: 'act', max_per_day: 8, used_today: 0, ai: true },
    });
    stubFetch({
      ...baseRoutes(),
      [GET]: { ...s, ai: { ...s.ai, has_key: false } },
      'GET /api/dashboard/ai/models': {
        current: '',
        models: [],
        has_gemini_key: false,
        has_claude_key: false,
      },
    });
    renderCard(<AiSettings />);
    expect(
      await screen.findByText(
        /The GEMINI_API_KEY is not set on the server, so the AI cannot be asked/,
      ),
    ).toBeInTheDocument();
  });

  it('a viewer sees the settings and cannot change them', async () => {
    const calls = stubFetch(
      withReview({ mode: 'act', max_per_day: 0, used_today: 0, ai: true }),
    );
    renderCard(<AiSettings />, 'viewer');
    const group = await screen.findByRole('group', { name: 'Trade review' });
    for (const name of ['Disabled', 'Enabled'])
      expect(within(group).getByRole('button', { name })).toBeDisabled();
    for (const name of ['Act', 'Advise'])
      expect(
        within(
          screen.getByRole('group', { name: 'What a review answer does' }),
        ).getByRole('button', { name }),
      ).toBeDisabled();
    for (const name of ['Without AI', 'With AI'])
      expect(
        within(screen.getByRole('group', { name: 'AI review mode' })).getByRole(
          'button',
          { name },
        ),
      ).toBeDisabled();
    expect(screen.getByText('AI reviews: 0 / ∞ today')).toBeInTheDocument();
    expect(screen.queryByLabelText('Reviews / day')).not.toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('a server from before "AI review mode" always asks the AI: the cap stays with the review, and no mode is offered', async () => {
    stubFetch(withReview({ mode: 'act', max_per_day: 8, used_today: 2 }));
    renderCard(<AiSettings />);
    expect(
      await screen.findByText('AI reviews: 2 / 8 today'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Reviews / day')).toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'AI review mode' }),
    ).not.toBeInTheDocument();
  });

  it('a server from before the trade review has no such setting: the sections are left out', async () => {
    const old = settings();
    delete old.trade_review;
    stubFetch({ ...baseRoutes(), [GET]: old });
    renderCard(<AiSettings />);
    expect(await screen.findByText('AI quota')).toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'Trade review' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'AI review mode' }),
    ).not.toBeInTheDocument();
  });
});

describe('AI settings: every group folds away', () => {
  const GROUPS = [
    'Decision mode',
    'Model',
    'Intelligence',
    'Strictness',
    'Trade review',
    'AI review mode',
    'Review moments',
    'AI quota',
  ];

  it('each group has its own bar; folded, its controls are gone and the others stay', async () => {
    stubFetch(baseRoutes());
    renderCard(<AiSettings />);
    await screen.findByRole('group', { name: 'Trade review' });
    for (const title of GROUPS) {
      const section = screen.getByRole('region', { name: title });
      expect(
        within(section).getByRole('button', { name: title }),
      ).toHaveAttribute('aria-expanded', 'true');
    }
    // fold the trade review: its switch is gone, the AI review mode below it is not
    await userEvent.click(
      within(screen.getByRole('region', { name: 'Trade review' })).getByRole(
        'button',
        { name: 'Trade review' },
      ),
    );
    expect(
      screen.queryByRole('group', { name: 'Trade review' }),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Trade review' })).getByRole(
        'button',
        { name: 'Trade review' },
      ),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.getByRole('group', { name: 'AI review mode' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Intelligence' })).toBeVisible();
    // and open it again
    await userEvent.click(
      within(screen.getByRole('region', { name: 'Trade review' })).getByRole(
        'button',
        { name: 'Trade review' },
      ),
    );
    expect(
      screen.getByRole('group', { name: 'Trade review' }),
    ).toBeInTheDocument();
  });

  it('every group can be folded at once, and what is folded is remembered', async () => {
    stubFetch(baseRoutes());
    const first = renderCard(<AiSettings />);
    await screen.findByRole('group', { name: 'Trade review' });
    for (const title of GROUPS)
      await userEvent.click(
        within(screen.getByRole('region', { name: title })).getByRole(
          'button',
          { name: title },
        ),
      );
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('AI model')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Max / day')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: 'AI review mode' }),
    ).not.toBeInTheDocument();
    expect(terminalStore.get().folded).toEqual([
      'ai:mode',
      'ai:model',
      'ai:intelligence',
      'ai:strictness',
      'ai:review',
      'ai:review-ai',
      'ai:review-moments',
      'ai:quota',
    ]);
    // saved with the other preferences of the terminal
    expect(
      (
        JSON.parse(localStorage.getItem('zt:terminal:v1') ?? '{}') as {
          folded?: string[];
        }
      ).folded,
    ).toContain('ai:review-ai');

    // the panel opened again: still folded
    first.unmount();
    renderCard(<AiSettings />);
    const quota = await screen.findByRole('region', { name: 'AI quota' });
    expect(
      within(quota).getByRole('button', { name: 'AI quota' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  });

  it('"When to ask the AI" folds too, in the modes that have it', async () => {
    stubFetch({
      ...baseRoutes(),
      [GET]: settings({ ai_mode: 'assist', ai_mode_selected: 'assist' }),
    });
    renderCard(<AiSettings />);
    const gate = await screen.findByRole('region', {
      name: 'When to ask the AI',
    });
    expect(
      screen.getByRole('group', { name: 'When to ask the AI' }),
    ).toBeInTheDocument();
    await userEvent.click(
      within(gate).getByRole('button', { name: 'When to ask the AI' }),
    );
    expect(
      screen.queryByRole('group', { name: 'When to ask the AI' }),
    ).not.toBeInTheDocument();
    expect(terminalStore.get().folded).toEqual(['ai:gate']);
  });
});
