import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppThemeProvider } from '../theme/AppThemeProvider';
import { rowColumns } from './deckLayout';
import { PanelDeck, type DeckPanel } from './PanelDeck';

const ROWS: DeckPanel[][] = [
  [
    { id: 'a', title: 'Alpha', col: '400px', render: () => 'alpha body' },
    { id: 'b', title: 'Beta', render: () => 'beta body' },
  ],
  [{ id: 'c', title: 'Gamma', height: 320, render: () => 'gamma body' }],
];

describe('a deck of panels', () => {
  it('the open panels of a row share its width; one left alone has all of it, whatever width it names', () => {
    const [alpha, beta] = ROWS[0]!;
    expect(rowColumns([alpha!, beta!])).toBe('400px minmax(0, 1fr)');
    // its neighbour was minimized: the 400 px panel takes the row
    expect(rowColumns([alpha!])).toBe('minmax(0, 1fr)');
    expect(rowColumns([beta!])).toBe('minmax(0, 1fr)');
  });

  it('a minimized panel is not rendered, and a row with none open is not there', () => {
    render(
      <AppThemeProvider>
        <PanelDeck
          rows={ROWS}
          minimized={['a', 'c']}
          onToggle={() => undefined}
        />
      </AppThemeProvider>,
    );
    expect(screen.queryByText('alpha body')).toBeNull();
    expect(screen.queryByText('gamma body')).toBeNull();
    expect(screen.getByText('beta body')).toBeInTheDocument();
    expect(screen.getAllByRole('region')).toHaveLength(1);
    // both are in the bar, to be brought back
    expect(
      screen.getByRole('button', { name: 'Expand Alpha' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Expand Gamma' }),
    ).toBeInTheDocument();
  });
});
