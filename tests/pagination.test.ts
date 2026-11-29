import { describe, expect, test } from "bun:test";
import { paginate, visiblePageLinks } from "../src/client/lib/pagination";

const items = Array.from({ length: 25 }, (_, i) => i);

describe("paginate", () => {
  test("first page holds the first pageSize items", () => {
    expect(paginate(items, 1, 10).items).toEqual(items.slice(0, 10));
  });

  test("last page holds the remainder", () => {
    expect(paginate(items, 3, 10).items).toEqual([20, 21, 22, 23, 24]);
  });

  test("page count rounds up", () => {
    expect(paginate(items, 1, 10).pageCount).toBe(3);
  });

  test("page beyond the last is clamped to the last page", () => {
    expect(paginate(items, 9, 10).page).toBe(3);
  });

  test("page zero is clamped to the first page", () => {
    expect(paginate(items, 0, 10).page).toBe(1);
  });

  test("exact multiple of pageSize has no empty trailing page", () => {
    expect(paginate(items.slice(0, 20), 1, 10).pageCount).toBe(2);
  });

  test("empty list has one empty page", () => {
    expect(paginate([], 1, 10)).toEqual({ items: [], page: 1, pageCount: 1 });
  });
});

describe("visiblePageLinks", () => {
  test("single page shows only itself", () => {
    expect(visiblePageLinks(1, 1)).toEqual([1]);
  });

  test("few pages show every number", () => {
    expect(visiblePageLinks(2, 4)).toEqual([1, 2, 3, 4]);
  });

  test("two hidden pages become one gap", () => {
    expect(visiblePageLinks(1, 5)).toEqual([1, 2, "gap", 5]);
  });

  test("first page of many puts a gap before the last page", () => {
    expect(visiblePageLinks(1, 10)).toEqual([1, 2, "gap", 10]);
  });

  test("middle page puts gaps on both sides", () => {
    expect(visiblePageLinks(5, 10)).toEqual([1, "gap", 4, 5, 6, "gap", 10]);
  });

  test("last page of many puts a gap after the first page", () => {
    expect(visiblePageLinks(10, 10)).toEqual([1, "gap", 9, 10]);
  });

  test("one hidden page is shown as its number, not a gap", () => {
    expect(visiblePageLinks(4, 10)).toEqual([1, 2, 3, 4, 5, "gap", 10]);
  });
});
