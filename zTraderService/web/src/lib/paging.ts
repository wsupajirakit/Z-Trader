/** rows a page the paged tables offer */
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;

/** a saved rows-a-page that is not one of the offered ones is the default */
export function pageSizeOr(saved: unknown): number {
  return PAGE_SIZES.find((n) => n === saved) ?? DEFAULT_PAGE_SIZE;
}
