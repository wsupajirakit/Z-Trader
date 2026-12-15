import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AppThemeProvider } from '../theme/AppThemeProvider';
import { DataTable, type Column, type TablePaging } from './DataTable';

interface Row {
  n: number;
}
const COLUMNS: Column<Row>[] = [
  {
    id: 'n',
    header: 'N',
    cell: (r) => `row ${String(r.n)}`,
    sortValue: (r) => r.n,
  },
];
const rowsOf = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ n: i + 1 }));

function Paged({
  data,
  more,
  toolbar = false,
}: {
  data: Row[];
  more?: Pick<TablePaging, 'total' | 'onNeedMore' | 'loading'>;
  toolbar?: boolean;
}) {
  const [pageSize, setPageSize] = useState(10);
  return (
    <AppThemeProvider>
      <DataTable
        columns={COLUMNS}
        data={data}
        getRowId={(r) => String(r.n)}
        caption="Numbers"
        empty="Nothing"
        pagination={{ pageSize, onPageSizeChange: setPageSize, ...more }}
        toolbar={toolbar ? <button type="button">Tool</button> : undefined}
      />
    </AppThemeProvider>
  );
}

/** the rows on screen, top to bottom */
const shown = () =>
  within(screen.getByRole('table', { name: 'Numbers' }))
    .getAllByRole('row')
    .slice(1)
    .map((r) => r.textContent);
const top = () =>
  within(screen.getByRole('navigation', { name: 'Numbers pages, top' }));
const bottom = () =>
  within(screen.getByRole('navigation', { name: 'Numbers pages, bottom' }));

describe('a table in pages', () => {
  it('shows a page of rows with the same pager above and under it; either one turns the page', async () => {
    render(<Paged data={rowsOf(25)} />);
    expect(shown()).toEqual(rowsOf(10).map((r) => `row ${String(r.n)}`));
    expect(top().getByText('1–10 of 25')).toBeInTheDocument();
    expect(bottom().getByText('1–10 of 25')).toBeInTheDocument();
    expect(
      top().getByRole('button', { name: 'Go to previous page' }),
    ).toBeDisabled();

    await userEvent.click(
      bottom().getByRole('button', { name: 'Go to next page' }),
    );
    expect(shown()[0]).toBe('row 11');
    expect(shown()).toHaveLength(10);
    expect(top().getByText('11–20 of 25')).toBeInTheDocument();

    await userEvent.click(
      top().getByRole('button', { name: 'Go to last page' }),
    );
    expect(shown()).toEqual(['row 21', 'row 22', 'row 23', 'row 24', 'row 25']);
    expect(bottom().getByText('21–25 of 25')).toBeInTheDocument();
    expect(
      bottom().getByRole('button', { name: 'Go to next page' }),
    ).toBeDisabled();

    await userEvent.click(
      bottom().getByRole('button', { name: 'Go to first page' }),
    );
    expect(shown()[0]).toBe('row 1');
  });

  it('another rows-a-page choice keeps the first row shown in view; sorting goes back to the first page', async () => {
    render(<Paged data={rowsOf(60)} />);
    await userEvent.click(
      top().getByRole('button', { name: 'Go to next page' }),
    );
    await userEvent.click(
      top().getByRole('button', { name: 'Go to next page' }),
    );
    expect(shown()[0]).toBe('row 21');
    // 25 a page: row 21 is on the first of those pages
    await userEvent.selectOptions(
      bottom().getByRole('combobox', { name: 'Rows a page' }),
      '25',
    );
    expect(shown()).toHaveLength(25);
    expect(shown()[0]).toBe('row 1');
    expect(top().getByText('1–25 of 60')).toBeInTheDocument();
    expect(top().getByRole('combobox', { name: 'Rows a page' })).toHaveValue(
      '25',
    );

    await userEvent.click(
      top().getByRole('button', { name: 'Go to next page' }),
    );
    expect(shown()[0]).toBe('row 26');
    const sort = within(
      screen.getByRole('table', { name: 'Numbers' }),
    ).getByText('N');
    await userEvent.click(sort);
    const first = shown()[0];
    expect(top().getByText('1–25 of 60')).toBeInTheDocument();
    // the other direction: the other end of the list, still its first page
    await userEvent.click(sort);
    expect(top().getByText('1–25 of 60')).toBeInTheDocument();
    expect(new Set([first, shown()[0]])).toEqual(new Set(['row 1', 'row 60']));
  });

  it('a list that got shorter shows its last page, not an empty one', async () => {
    const view = render(<Paged data={rowsOf(25)} />);
    await userEvent.click(
      top().getByRole('button', { name: 'Go to last page' }),
    );
    expect(shown()[0]).toBe('row 21');
    view.rerender(<Paged data={rowsOf(12)} />);
    expect(shown()).toEqual(['row 11', 'row 12']);
    expect(top().getByText('11–12 of 12')).toBeInTheDocument();
  });

  it('rows that are not here yet are asked for when a page reaches past them, once, and not while they load', async () => {
    const onNeedMore = vi.fn();
    const view = render(
      <Paged data={rowsOf(20)} more={{ total: 45, onNeedMore }} />,
    );
    expect(top().getByText('1–10 of 45')).toBeInTheDocument();
    expect(onNeedMore).not.toHaveBeenCalled();
    await userEvent.click(
      top().getByRole('button', { name: 'Go to next page' }),
    );
    // rows 11-20 are here
    expect(onNeedMore).not.toHaveBeenCalled();
    await userEvent.click(
      top().getByRole('button', { name: 'Go to next page' }),
    );
    expect(onNeedMore).toHaveBeenCalledTimes(1);
    expect(top().getByText('21–30 of 45')).toBeInTheDocument();

    view.rerender(
      <Paged
        data={rowsOf(20)}
        more={{ total: 45, onNeedMore, loading: true }}
      />,
    );
    expect(onNeedMore).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('progressbar', { name: 'Loading more rows' }),
    ).toBeInTheDocument();

    // they came: the page fills and nothing more is asked for
    view.rerender(<Paged data={rowsOf(40)} more={{ total: 45, onNeedMore }} />);
    expect(shown()[0]).toBe('row 21');
    expect(shown()).toHaveLength(10);
    expect(onNeedMore).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('the toolbar sits in the pager above, and stays when there is no row', () => {
    const view = render(<Paged data={rowsOf(3)} toolbar />);
    expect(top().getByRole('button', { name: 'Tool' })).toBeInTheDocument();
    expect(bottom().queryByRole('button', { name: 'Tool' })).toBeNull();
    view.rerender(<Paged data={[]} toolbar />);
    expect(screen.getByText('Nothing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tool' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('without pagination every row is shown and there is no pager', () => {
    render(
      <AppThemeProvider>
        <DataTable
          columns={COLUMNS}
          data={rowsOf(40)}
          getRowId={(r) => String(r.n)}
          caption="Numbers"
        />
      </AppThemeProvider>,
    );
    expect(shown()).toHaveLength(40);
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});
