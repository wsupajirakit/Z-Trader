import Box from '@mui/material/Box';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import type {
  ReviewAction,
  ReviewOptionsState,
  SettingsUpdate,
} from '../../api/types';
import { capsLabel } from '../../theme/theme';
import {
  ORDER_MOMENTS,
  POSITION_MOMENTS,
  REVIEW_CONFIDENCE_CHOICES,
  REVIEW_STOP_GAP_CHOICES,
  type ReviewMoment,
} from './aiOptions';

interface Props {
  options: ReviewOptionsState;
  /** "AI review mode": with the AI every moment can be answered, without it one */
  withAi: boolean;
  disabled: boolean;
  onSave: (body: SettingsUpdate) => void;
}

const labelSx = {
  ...capsLabel,
  fontSize: 10,
  color: 'text.secondary',
  mb: 0.5,
} as const;

/** a saved value that is not one of the choices is shown as a choice of its own */
const withSaved = (choices: readonly number[], saved: number) =>
  choices.includes(saved) ? choices : [...choices, saved].sort((a, b) => a - b);

/**
 * One list of moments, each with its switch, when it fires and what the replay said about a
 * fixed answer there. A switch saves the whole list at once. `locked` names the moments that
 * cannot be answered right now (without the AI): they keep what was saved and cannot be changed.
 */
function MomentList({
  title,
  field,
  moments,
  picked,
  locked,
  disabled,
  onSave,
}: {
  title: string;
  field: 'review_position_moments' | 'review_order_moments';
  moments: readonly ReviewMoment[];
  picked: readonly string[];
  locked?: (m: ReviewMoment) => boolean;
  disabled: boolean;
  onSave: (body: SettingsUpdate) => void;
}) {
  return (
    <Box role="group" aria-label={title}>
      <Box sx={labelSx}>{title}</Box>
      {moments.map((m) => {
        const off = locked?.(m) ?? false;
        return (
          <FormControlLabel
            key={m.id}
            sx={{ m: 0, mb: 0.75, display: 'flex', alignItems: 'flex-start' }}
            control={
              <Checkbox
                size="small"
                sx={{ py: 0.25, pl: 0 }}
                checked={picked.includes(m.id)}
                disabled={disabled || off}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(m.id);
                  else next.delete(m.id);
                  // kept in the order of the list, as the server stores them
                  onSave({
                    [field]: moments
                      .filter((x) => next.has(x.id))
                      .map((x) => x.id),
                  });
                }}
              />
            }
            label={
              <Box sx={{ fontSize: 12, lineHeight: 1.45 }}>
                <Box component="span" sx={{ fontWeight: 600 }}>
                  {m.label}
                </Box>
                <Box component="span" sx={{ color: 'text.secondary' }}>
                  {' · '}
                  {m.when}
                  {off ? ' With the AI only.' : ''}
                </Box>
                <Box sx={{ color: 'text.disabled', fontSize: 11 }}>
                  {m.replay ? `Replay 2018–2024: ${m.replay}` : 'Not replayed.'}
                </Box>
              </Box>
            }
          />
        );
      })}
    </Box>
  );
}

/**
 * "Review moments": what is looked at again, one switch a moment. A waiting order first (the
 * one moment a review answers without the AI is there), then an open position, which is
 * reviewed with the AI only.
 */
export function ReviewMoments({ options, withAi, disabled, onSave }: Props) {
  return (
    <Box sx={{ display: 'grid', rowGap: 2 }}>
      <MomentList
        title="Waiting order"
        field="review_order_moments"
        moments={ORDER_MOMENTS}
        picked={options.order_moments}
        locked={(m) => !withAi && !m.record}
        disabled={disabled}
        onSave={onSave}
      />
      {withAi ? (
        <MomentList
          title="Open position"
          field="review_position_moments"
          moments={POSITION_MOMENTS}
          picked={options.position_moments}
          disabled={disabled}
          onSave={onSave}
        />
      ) : (
        <Box>
          <Box sx={labelSx}>Open position</Box>
          <Box sx={{ fontSize: 12, color: 'text.secondary' }}>
            Not reviewed without the AI: no fixed answer for an open position
            beat leaving it alone. Switch &quot;AI review mode&quot; to With AI
            to choose its moments.
          </Box>
        </Box>
      )}
    </Box>
  );
}

/**
 * "Review limits": what an answer of the AI may do. Which answers a review of an open position
 * may give, the confidence from which an answer is applied, and the room a tightened stop keeps.
 */
export function ReviewLimits({
  options,
  disabled,
  onSave,
}: Omit<Props, 'withAi'>) {
  const confidence = withSaved(
    REVIEW_CONFIDENCE_CHOICES,
    options.min_confidence,
  );
  const gaps = withSaved(REVIEW_STOP_GAP_CHOICES, options.min_stop_gap_r);
  return (
    <Box sx={{ display: 'grid', rowGap: 2 }}>
      <Box>
        <Box sx={labelSx}>A review may, on an open position</Box>
        <ToggleButtonGroup
          fullWidth
          size="small"
          value={options.actions}
          disabled={disabled}
          aria-label="What a review may do to an open position"
          onChange={(_e, v: ReviewAction[]) => {
            onSave({
              review_actions: (['tighten', 'close'] as const).filter((a) =>
                v.includes(a),
              ),
            });
          }}
        >
          <ToggleButton value="tighten">Tighten the stop</ToggleButton>
          <ToggleButton value="close">Close the position</ToggleButton>
        </ToggleButtonGroup>
        <Box sx={{ color: 'text.secondary', fontSize: 11, mt: 0.5 }}>
          {options.actions.length === 0
            ? 'Neither: open positions are not reviewed, and no AI call is spent on them.'
            : options.actions.length === 1
              ? `Only "${options.actions[0] === 'tighten' ? 'Tighten the stop' : 'Close the position'}" is offered to the AI. The other answer is not applied even when it is given.`
              : 'Both answers are offered to the AI. It may also leave the trade as it is.'}
        </Box>
      </Box>
      <Box>
        <Box sx={labelSx}>Apply an AI answer from confidence</Box>
        <ToggleButtonGroup
          exclusive
          fullWidth
          size="small"
          value={options.min_confidence}
          disabled={disabled}
          aria-label="Minimum AI confidence"
          onChange={(_e, v: number | null) => {
            if (v !== null && v !== options.min_confidence)
              onSave({ review_min_confidence: v });
          }}
        >
          {confidence.map((c) => (
            <ToggleButton key={c} value={c}>
              {c === 0 ? 'Any' : `${c}+`}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Box sx={{ color: 'text.secondary', fontSize: 11, mt: 0.5 }}>
          The AI gives its own confidence, 0 to 10, with every answer. An answer
          under this is recorded and reported, and nothing is changed. The
          measured record of an order out of reach has no confidence and is not
          held back.
        </Box>
      </Box>
      <Box>
        <Box sx={labelSx}>Room a tightened stop keeps from the price</Box>
        <ToggleButtonGroup
          exclusive
          fullWidth
          size="small"
          value={options.min_stop_gap_r}
          disabled={disabled}
          aria-label="Room a tightened stop keeps"
          onChange={(_e, v: number | null) => {
            if (v !== null && v !== options.min_stop_gap_r)
              onSave({ review_min_stop_gap_r: v });
          }}
        >
          {gaps.map((g) => (
            <ToggleButton key={g} value={g}>
              {g}R
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Box sx={{ color: 'text.secondary', fontSize: 11, mt: 0.5 }}>
          1R is the distance from the entry to the first stop. A stop the AI
          proposes closer to the price than this is refused and the trade keeps
          the stop it has. More room leaves a running trade its ordinary
          pullbacks; 0.25R is the least a review accepts.
        </Box>
      </Box>
    </Box>
  );
}
