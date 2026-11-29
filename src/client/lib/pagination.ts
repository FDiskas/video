interface PageSlice<T> {
  items: T[];
  /** The page that was shown, after clamping to the valid range. */
  page: number;
  pageCount: number;
}

/** A page number to show as a button, or a gap for a run of hidden pages. */
type PageLink = number | "gap";

const SIBLING_PAGES = 1;

/** Returns the items of one 1-based page. A page out of range is clamped to the nearest valid page. */
export function paginate<T>(items: readonly T[], page: number, pageSize: number): PageSlice<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), pageCount);
  const start = (currentPage - 1) * pageSize;
  return { items: items.slice(start, start + pageSize), page: currentPage, pageCount };
}

/**
 * Shows the first page, the last page, and the pages next to the current one.
 * A gap replaces two or more hidden pages; one hidden page is shown as its number.
 */
export function visiblePageLinks(page: number, pageCount: number): PageLink[] {
  const isAlwaysShown = (candidate: number) =>
    candidate === 1 || candidate === pageCount || Math.abs(candidate - page) <= SIBLING_PAGES;

  const links: PageLink[] = [];
  for (let candidate = 1; candidate <= pageCount; candidate++) {
    const fillsSingleGap = isAlwaysShown(candidate - 1) && isAlwaysShown(candidate + 1);
    if (isAlwaysShown(candidate) || fillsSingleGap) links.push(candidate);
    else if (links.at(-1) !== "gap") links.push("gap");
  }
  return links;
}
