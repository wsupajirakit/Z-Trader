import CloseIcon from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import {
  exampleRows,
  GUIDE_FIELD_KEYS,
  GUIDE_LANGS,
  guideFieldLabel,
  loadGuideLang,
  RISK_GUIDE,
  saveGuideLang,
} from './riskGuide';
import type { GuideLang } from './riskGuide';

/** `**name**` in the guide's words = a name as the screen shows it */
function rich(text: string): ReactNode {
  return text.split('**').map((part, i) =>
    i % 2 ? (
      // the parts never reorder: the index is their identity
      <Box key={i} component="b" sx={{ color: 'text.primary' }}>
        {part}
      </Box>
    ) : (
      part
    ),
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box component="section">
      <Box
        component="h3"
        sx={{
          m: 0,
          mb: 1,
          fontSize: 14,
          fontWeight: 700,
          color: 'primary.main',
        }}
      >
        {title}
      </Box>
      {children}
    </Box>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <Box component="ul" sx={{ m: 0, pl: 2.5, display: 'grid', gap: 0.75 }}>
      {items.map((item) => (
        <li key={item}>{rich(item)}</li>
      ))}
    </Box>
  );
}

const usd = (n: number) => `$${n.toFixed(2)}`;

/** how to set risk, in plain words, English or Thai (the choice is kept on this browser) */
export function RiskGuideDialog({ onClose }: { onClose: () => void }) {
  const [lang, setLang] = useState<GuideLang>(loadGuideLang);
  const t = RISK_GUIDE[lang];
  const cell = { py: 0.75, px: 1.5, borderBottom: 1, borderColor: 'divider' };

  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth="md"
      fullWidth
      aria-labelledby="risk-guide-title"
    >
      {/* its own id: without one MUI gives the heading the dialog's label id, and the dialog would be
          named by the title, the language buttons and Close together */}
      <DialogTitle
        id="risk-guide-heading"
        sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}
      >
        <Box
          component="span"
          id="risk-guide-title"
          lang={lang}
          sx={{ flex: 1, minWidth: 0 }}
        >
          {t.title}
        </Box>
        <ToggleButtonGroup
          exclusive
          value={lang}
          onChange={(_e, v: GuideLang | null) => {
            if (!v) return;
            setLang(v);
            saveGuideLang(v);
          }}
          aria-label="Language"
          sx={{
            flexShrink: 0,
            // larger than the terminal's compact toggles: these two are the way in for a reader
            '& .MuiToggleButton-root': {
              minWidth: 56,
              minHeight: 36,
              px: 2,
              fontSize: 12.5,
            },
          }}
        >
          {GUIDE_LANGS.map((l) => (
            <ToggleButton key={l.id} value={l.id} lang={l.id}>
              {l.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        {/* in the row, after the language buttons and clear of them. Placed in the corner by
            position: absolute it sat on top of the Thai button (the title's padding did not
            keep the row out from under it) */}
        <IconButton
          aria-label="Close"
          onClick={onClose}
          sx={{ flexShrink: 0, ml: 1, width: 36, height: 36 }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent
        dividers
        lang={lang}
        sx={{
          display: 'grid',
          gap: 2.5,
          fontSize: 13.5,
          lineHeight: 1.7,
          color: 'text.secondary',
        }}
      >
        <Box sx={{ fontSize: 14.5, color: 'text.primary' }}>
          {rich(t.intro)}
        </Box>

        <Section title={t.ways.title}>
          <Bullets items={t.ways.items} />
        </Section>

        <Section title={t.fields.title}>
          <Box
            component="dl"
            sx={{
              m: 0,
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '210px minmax(0, 1fr)' },
              border: 1,
              borderColor: 'divider',
              borderRadius: 1,
              '& > :nth-last-of-type(1)': { borderBottom: 0 },
            }}
          >
            {GUIDE_FIELD_KEYS.map((key) => (
              <Fragment key={key}>
                <Box
                  component="dt"
                  sx={{ ...cell, fontWeight: 700, color: 'text.primary' }}
                >
                  {guideFieldLabel(key)}
                </Box>
                <Box component="dd" sx={{ ...cell, m: 0 }}>
                  {t.fields.text[key]}
                </Box>
              </Fragment>
            ))}
          </Box>
        </Section>

        <Section title={t.raise.title}>
          <Box>{t.raise.text}</Box>
          <Box sx={{ mt: 1.5, mb: 0.75, color: 'text.primary' }}>
            {t.raise.example}
          </Box>
          <Box
            component="table"
            sx={{
              borderCollapse: 'collapse',
              fontVariantNumeric: 'tabular-nums',
              '& th, & td': { ...cell, textAlign: 'right' },
              '& th': { fontWeight: 700, color: 'text.primary' },
            }}
          >
            <thead>
              <tr>
                <th>{t.raise.head.risk}</th>
                <th>{t.raise.head.lot}</th>
                <th>{t.raise.head.atStop}</th>
                <th>{t.raise.head.atTarget}</th>
              </tr>
            </thead>
            <tbody>
              {exampleRows().map((r) => (
                <tr key={r.risk}>
                  <td>${r.risk}</td>
                  <td>{r.lot.toFixed(2)}</td>
                  <Box component="td" sx={{ color: 'terminal.down' }}>
                    −{usd(r.atStop)}
                  </Box>
                  <Box component="td" sx={{ color: 'terminal.up' }}>
                    +{usd(r.atTarget)}
                  </Box>
                </tr>
              ))}
            </tbody>
          </Box>
          <Box sx={{ mt: 1.5 }}>{rich(t.raise.tip)}</Box>
        </Section>

        <Section title={t.notes.title}>
          <Bullets items={t.notes.items} />
        </Section>
      </DialogContent>
    </Dialog>
  );
}
