import Box from '@mui/material/Box';
import LinearProgress from '@mui/material/LinearProgress';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TablePagination from '@mui/material/TablePagination';
import TableRow from '@mui/material/TableRow';
import TableSortLabel from '@mui/material/TableSortLabel';
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_basic,
  tableFeatures,
  useTable,
  type RowData,
  type SortingState,
} from '@tanstack/react-table';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { PAGE_SIZES } from '../lib/paging';
import { EmptyState } from './States';

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { basic: sortFn_basic },
});

export interface Column<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** value used for sorting; columns without it are not sortable */
  sortValue?: (row: T) => number | string;
  align?: 'left' | 'right' | 'center';
  width?: number | string;
  /** muted text colour */
  muted?: boolean;
}

/** pages for a table: the caller keeps the rows-a-page choice, the table keeps the page it is on */
export interface TablePaging {
  pageSize: number;
  onPageSizeChange: (n: number) => void;
  /**
   * How many rows there are in all, when `data` holds only the first of them. A page that reaches
   * past `data` asks for more with `onNeedMore` (not while `loading`); the caller adds them to `data`.
   */
  total?: number;
  /** keep its identity between renders (useCallback): a new one asks again */
  onNeedMore?: () => void;
  loading?: boolean;
}

const pagerSx = {
  '& .MuiTablePagination-toolbar': { minHeight: 30, pl: 1, pr: 0.5 },
  '& .MuiTablePagination-selectLabel, & .MuiTablePagination-displayedRows': {
    m: 0,
    fontSize: 11,
  },
  '& .MuiTablePagination-input': { fontSize: 11, mr: 2, ml: 0.5 },
  '& .MuiTablePagination-actions': { ml: 1, flexShrink: 0 },
  '& .MuiTablePagination-actions .MuiIconButton-root': { p: 0.25 },
} as const;

/**
 * TanStack Table (row model + sorting) rendered with MUI's table: sticky header, compact rows,
 * click a sortable header to sort. With `pagination` the rows come a page at a time, with the same
 * pager above and under the table (`toolbar` sits at the left of the one above); sorting or another
 * rows-a-page choice goes back to where the first row shown is.
 */
export function DataTable<T extends RowData>({
  columns,
  data,
  getRowId,
  caption,
  empty = 'No rows',
  maxHeight,
  initialSort,
  rowSx,
  pagination,
  toolbar,
}: {
  columns: readonly Column<T>[];
  data: readonly T[];
  getRowId: (row: T, index: number) => string;
  caption?: string;
  empty?: ReactNode;
  maxHeight?: number | string;
  initialSort?: SortingState;
  rowSx?: (row: T) => object | undefined;
  pagination?: TablePaging;
  /** shown left of the pager above the table (with `pagination` only), also when there is no row */
  toolbar?: ReactNode;
}) {
  const [sorting, setSorting] = useState<SortingState>(initialSort ?? []);
  const [pageIndex, setPageIndex] = useState(0);
  const defs = useMemo(() => {
    const helper = createColumnHelper<typeof features, T>();
    return helper.columns(
      columns.map((c) =>
        helper.accessor((row: T) => (c.sortValue ? c.sortValue(row) : ''), {
          id: c.id,
          header: () => c.header,
          cell: (ctx) => c.cell(ctx.row.original),
          enableSorting: !!c.sortValue,
          sortFn: 'basic',
        }),
      ),
    );
  }, [columns]);
  const byId = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);
  const table = useTable({
    features,
    columns: defs,
    // useTable wants a mutable array; it never writes to it
    data: data,
    getRowId,
    state: { sorting },
    onSortingChange: (next) => {
      setSorting(next);
      // another order: back to its first rows
      setPageIndex(0);
    },
  });

  const sorted = table.getRowModel().rows;
  const size = pagination?.pageSize ?? Math.max(1, sorted.length);
  const count = pagination
    ? Math.max(pagination.total ?? 0, data.length)
    : data.length;
  // rows went away (another filter, a shorter list): the last page there is
  const page = Math.min(pageIndex, Math.max(0, Math.ceil(count / size) - 1));
  const first = page * size;
  const shown = pagination ? sorted.slice(first, first + size) : sorted;
  // the page reaches past the rows that are here
  const short =
    !!pagination && data.length < count && first + size > data.length;
  const loading = pagination?.loading ?? false;
  const needMore = pagination?.onNeedMore;
  useEffect(() => {
    if (short && !loading) needMore?.();
  }, [short, loading, needMore, data.length]);

  const pager = (where: 'top' | 'bottom') =>
    pagination ? (
      <Box
        component="nav"
        aria-label={`${caption ?? 'Table'} pages, ${where}`}
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          flexShrink: 0,
          minWidth: 0,
          borderColor: 'divider',
          ...(where === 'top' ? { borderBottom: 1 } : { borderTop: 1 }),
        }}
      >
        {where === 'top' && toolbar ? (
          <Box sx={{ minWidth: 0, pl: 1 }}>{toolbar}</Box>
        ) : null}
        <TablePagination
          component="div"
          count={count}
          page={page}
          rowsPerPage={size}
          rowsPerPageOptions={[...PAGE_SIZES]}
          labelRowsPerPage="Rows"
          showFirstButton
          showLastButton
          onPageChange={(_e, next) => {
            setPageIndex(next);
          }}
          onRowsPerPageChange={(e) => {
            const next = Number(e.target.value);
            pagination.onPageSizeChange(next);
            // stay where the first row shown is
            setPageIndex(Math.floor(first / next));
          }}
          slotProps={{
            select: {
              native: true,
              inputProps: { 'aria-label': 'Rows a page' },
            },
          }}
          // next to the toolbar while there is room for it, under it when there is not
          sx={[pagerSx, { flex: '1 1 320px', minWidth: 0 }]}
        />
      </Box>
    ) : null;

  if (!data.length)
    return pagination && toolbar ? (
      // nothing to page, but what the toolbar switches has to stay within reach
      <Box>
        <Box sx={{ pl: 1, borderBottom: 1, borderColor: 'divider' }}>
          {toolbar}
        </Box>
        <EmptyState>{empty}</EmptyState>
      </Box>
    ) : (
      <EmptyState>{empty}</EmptyState>
    );

  const body = (
    <TableContainer
      sx={
        pagination
          ? { flex: '1 1 auto', minHeight: 0, maxHeight }
          : { maxHeight, height: maxHeight ? undefined : '100%' }
      }
    >
      <Table stickyHeader size="small" aria-label={caption}>
        <TableHead>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const col = byId.get(header.column.id);
                const sorted = header.column.getIsSorted();
                return (
                  <TableCell
                    key={header.id}
                    align={col?.align}
                    sx={{ width: col?.width }}
                    sortDirection={sorted === false ? false : sorted}
                  >
                    {header.isPlaceholder ? null : header.column.getCanSort() ? (
                      <TableSortLabel
                        active={sorted !== false}
                        direction={sorted === false ? 'asc' : sorted}
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        <table.FlexRender header={header} />
                      </TableSortLabel>
                    ) : (
                      <table.FlexRender header={header} />
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableHead>
        <TableBody>
          {shown.map((row) => (
            <TableRow key={row.id} hover sx={rowSx?.(row.original)}>
              {row.getAllCells().map((cell) => {
                const col = byId.get(cell.column.id);
                return (
                  <TableCell
                    key={cell.id}
                    align={col?.align}
                    sx={col?.muted ? { color: 'text.secondary' } : undefined}
                  >
                    <table.FlexRender cell={cell} />
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Box sx={{ height: 2 }} />
    </TableContainer>
  );
  if (!pagination) return body;
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        height: maxHeight ? undefined : '100%',
        minHeight: 0,
      }}
    >
      {pager('top')}
      {loading ? (
        <LinearProgress aria-label="Loading more rows" sx={{ height: 2 }} />
      ) : null}
      {body}
      {pager('bottom')}
    </Box>
  );
}
