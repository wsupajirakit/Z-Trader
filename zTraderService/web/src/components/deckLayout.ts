/** every open panel of a row that names no width shares what is left */
export const SHARE = 'minmax(0, 1fr)';

/** the columns of a row on a wide screen: one panel left has the whole width, whatever width it names */
export function rowColumns(open: readonly { col?: string }[]): string {
  return open.length === 1 ? SHARE : open.map((p) => p.col ?? SHARE).join(' ');
}
