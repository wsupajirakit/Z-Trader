import FileDownload from '@mui/icons-material/FileDownload';
import Button from '@mui/material/Button';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import { useState } from 'react';
import { describeError } from '../../api/client';
import { dashboardApi } from '../../api/dashboard';
import { useNotify } from '../../components/dialogs/context';
import { saveFile } from '../../lib/saveFile';
import { exportName } from './tradeExportName';

type Format = 'json' | 'csv';

/**
 * "Export" in the toolbar of the trade log: saves everything of the filter that is selected (the
 * opening days and the instruments picked), every trade of it and not the page on screen. Full
 * data = one JSON document with why each trade was opened, its reviews, what closed it, the
 * cancelled orders and the figures; spreadsheet = CSV, one row a trade.
 */
export function TradeExport({
  range,
  days,
  symbol,
}: {
  /** the opening days of the filter as times (ms); a side left out is open */
  range: { from?: number; to?: number };
  /** the same days as they were picked (`YYYY-MM-DD`, '' = open): the file is named after them */
  days: { from: string; to: string };
  /** the instruments picked, comma separated; '' = every instrument */
  symbol: string;
}) {
  const notify = useNotify();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (format: Format) => {
    setAnchor(null);
    setBusy(true);
    try {
      const file = await dashboardApi.tradesExport(format, {
        ...(range.from ? { from: range.from } : {}),
        ...(range.to ? { to: range.to } : {}),
        ...(symbol ? { symbol } : {}),
      });
      const name = `${exportName(days, symbol)}.${format}`;
      saveFile(file.blob, name);
      const rows = file.headers.get('x-export-rows');
      const cut = file.headers.get('x-export-truncated') === 'true';
      notify(
        `Exported ${rows ?? 'the'} trades to ${name}${cut ? ' · cut at the newest 5,000: narrow the days to get the rest' : ''}`,
        cut ? 'warning' : 'success',
      );
    } catch (e) {
      notify(`The export failed: ${describeError(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        size="small"
        color="inherit"
        startIcon={<FileDownload fontSize="small" />}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={anchor ? 'true' : undefined}
        onClick={(e) => {
          setAnchor(e.currentTarget);
        }}
        title="Save every trade of the selected days and symbols"
      >
        {busy ? 'Exporting…' : 'Export'}
      </Button>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => {
          setAnchor(null);
        }}
      >
        <MenuItem onClick={() => void run('json')}>
          <ListItemText
            primary="Full data (JSON)"
            secondary="Every trade with why it was opened, its reviews and what closed it"
          />
        </MenuItem>
        <MenuItem onClick={() => void run('csv')}>
          <ListItemText
            primary="Spreadsheet (CSV)"
            secondary="One row a trade"
          />
        </MenuItem>
      </Menu>
    </>
  );
}
