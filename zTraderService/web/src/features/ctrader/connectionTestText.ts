import type { CtraderTestResult, CtraderTestStep } from '../../api/types';

/** what each step is, in the words of the page */
export const STEP_TITLE: Record<CtraderTestStep['name'], string> = {
  connect: 'Connect to cTrader',
  application: 'Application sign-in',
  token: 'The access token grants this account',
  account: 'Account sign-in',
  trader: 'Account details',
};

export const money = (v: number) =>
  v.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** the result as plain text, to paste somewhere: it holds what the window shows, so no secret */
export function testResultText(r: CtraderTestResult): string {
  const lines = [
    `cTrader connection test: ${r.ok ? 'SUCCESS' : 'FAILED'}`,
    `Account: ${r.account.label} (${r.account.mode}${r.account.accountId ? `, ${r.account.accountId}` : ''})`,
    `Tested at: ${r.testedAt}`,
    '',
    ...r.steps.map(
      (s) =>
        `[${s.ok === true ? 'ok' : s.ok === false ? 'FAILED' : 'not run'}] ${STEP_TITLE[s.name]}` +
        (s.ms != null && s.ok !== null ? ` (${String(s.ms)} ms)` : '') +
        (s.detail ? `: ${s.detail}` : ''),
    ),
  ];
  if (r.trader) {
    lines.push(
      '',
      `Balance: ${r.trader.balance == null ? 'not known' : money(r.trader.balance)}${r.trader.currency ? ` ${r.trader.currency}` : ''}`,
      `Leverage: ${r.trader.leverage == null ? 'not known' : `1:${String(r.trader.leverage)}`}`,
      `Broker: ${r.trader.broker ?? 'not known'}`,
      `Kind: ${r.trader.live == null ? 'not known' : r.trader.live ? 'LIVE' : 'DEMO'}`,
    );
  }
  if (r.error) {
    lines.push(
      '',
      `Reason: ${r.error.message} (${r.error.code})`,
      'What to do:',
      ...r.error.steps.map((s, i) => `${String(i + 1)}. ${s}`),
    );
  }
  return lines.join('\n');
}
