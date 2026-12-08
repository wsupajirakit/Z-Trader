import HelpOutlineOutlined from '@mui/icons-material/HelpOutlineOutlined';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import { useState } from 'react';
import { RiskGuideDialog } from './RiskGuideDialog';

/** the question mark in the top bar: opens the guide to setting risk */
export function RiskGuideButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip title="How to set risk · วิธีตั้งค่าความเสี่ยง">
        <IconButton
          aria-label="How to set risk"
          onClick={() => {
            setOpen(true);
          }}
        >
          <HelpOutlineOutlined fontSize="small" />
        </IconButton>
      </Tooltip>
      {open ? (
        <RiskGuideDialog
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
