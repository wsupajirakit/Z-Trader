import { describe, expect, it } from 'vitest';
import { breadcrumb } from './breadcrumb';

describe('breadcrumb', () => {
  it('every step before the last leads back to its page; the last is the page itself', () => {
    expect(breadcrumb('/')).toEqual([
      { label: 'Home', to: '/' },
      { label: 'Terminal' },
    ]);
    expect(breadcrumb('/bot')).toEqual([
      { label: 'Home', to: '/' },
      { label: 'Bot' },
    ]);
    expect(breadcrumb('/admin/users')).toEqual([
      { label: 'Home', to: '/' },
      { label: 'Users' },
    ]);
  });

  it('an archive round sits under its mode, which leads to the list of that mode', () => {
    expect(
      breadcrumb('/archive/intraday/20261214_220041_intraday.json'),
    ).toEqual([
      { label: 'Home', to: '/' },
      { label: 'Archive', to: '/archive' },
      { label: 'intraday', to: '/archive', mode: 'intraday' },
      { label: '20261214_220041_intraday.json' },
    ]);
    // "include bars" on the round is not a mode of the list
    expect(
      breadcrumb('/archive/swing/a.json', { full: true }).map((c) => c.mode),
    ).toEqual([undefined, undefined, 'swing', undefined]);
    // a folder the list has no filter for is named, and leads nowhere
    expect(breadcrumb('/archive/old/a.json')[2]).toEqual({ label: 'old' });
  });

  it('the archive list narrowed to a mode shows it as a step, so "Archive" leads back to every round', () => {
    expect(breadcrumb('/archive')).toEqual([
      { label: 'Home', to: '/' },
      { label: 'Archive' },
    ]);
    expect(breadcrumb('/archive', { mode: 'intraday', limit: 100 })).toEqual([
      { label: 'Home', to: '/' },
      { label: 'Archive', to: '/archive' },
      { label: 'intraday' },
    ]);
    expect(breadcrumb('/archive', { mode: 'nonsense' })).toHaveLength(2);
  });

  it('a path that is no page of the menu is spelled out, with Home to go back to', () => {
    expect(breadcrumb('/no-such-page/deeper%20one')).toEqual([
      { label: 'Home', to: '/' },
      { label: 'no-such-page' },
      { label: 'deeper one' },
    ]);
    // another page that only starts like a menu entry is not that entry
    expect(breadcrumb('/botany').map((c) => c.label)).toEqual([
      'Home',
      'botany',
    ]);
    // a broken escape is shown as it is
    expect(breadcrumb('/%E0').map((c) => c.label)).toEqual(['Home', '%E0']);
  });
});
