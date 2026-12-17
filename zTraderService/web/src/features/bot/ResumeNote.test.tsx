import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderCard } from '../../test/renderWithProviders';
import { ResumeNote } from './ResumeNote';

const note = () =>
  screen.getByRole('note', { name: 'After a deploy or restart' });

describe('what happens to the loop after a deploy or restart', () => {
  it('the setting is not on the server: says so, and how to set it', () => {
    renderCard(
      <ResumeNote resume={{ on: false, saved: 'running', saved_at: null }} />,
    );
    expect(note()).toHaveTextContent(
      'After a deploy or restart: Off: GOLD_RESUME_LOOP is not "true" in this server\'s environment.',
    );
    expect(note()).toHaveTextContent(
      'set it there and redeploy; the loop that runs now is remembered.',
    );
  });

  it('on, and the loop was last started: it runs again', () => {
    renderCard(
      <ResumeNote
        resume={{
          on: true,
          saved: 'running',
          saved_at: '2026-12-17T02:30:00.000Z',
        }}
      />,
    );
    expect(note()).toHaveTextContent(
      'Runs again: GOLD_RESUME_LOOP is on, and the loop was last started.',
    );
  });

  it('on, and the loop was last stopped, or nothing saved yet: it stays off, and says why', () => {
    const view = renderCard(
      <ResumeNote resume={{ on: true, saved: 'stopped', saved_at: null }} />,
    );
    expect(note()).toHaveTextContent(
      'Stays off: GOLD_RESUME_LOOP is on, and the loop was last stopped.',
    );
    view.unmount();
    renderCard(
      <ResumeNote resume={{ on: true, saved: null, saved_at: null }} />,
    );
    expect(note()).toHaveTextContent(
      'Stays off until Start is pressed once: GOLD_RESUME_LOOP is on, and nothing has been saved yet.',
    );
  });

  it('a server from before the setting was reported: nothing is shown', () => {
    const view = renderCard(<ResumeNote resume={undefined} />);
    expect(view.container).toBeEmptyDOMElement();
  });
});
