import { describe, expect, test } from "bun:test";
import { countUnreadMessages, formatUnreadBadge } from "../src/client/lib/chat-unread";
import type { ChatMessage } from "../src/shared/types";

function message(id: string, isSelf = false): ChatMessage {
  return { id, peerId: "peer", nickname: "Peer", text: "hi", timestamp: 0, isSelf };
}

describe("countUnreadMessages", () => {
  test("empty history has no unread messages", () => {
    expect(countUnreadMessages([], null)).toBe(0);
  });

  test("nothing seen yet counts every peer message", () => {
    expect(countUnreadMessages([message("a"), message("b")], null)).toBe(2);
  });

  test("counts only messages after the last seen one", () => {
    expect(countUnreadMessages([message("a"), message("b"), message("c")], "a")).toBe(2);
  });

  test("last seen message is the newest gives zero", () => {
    expect(countUnreadMessages([message("a"), message("b")], "b")).toBe(0);
  });

  test("own messages are never unread", () => {
    expect(countUnreadMessages([message("a"), message("b", true), message("c")], "a")).toBe(1);
  });

  test("seen id dropped from capped history counts every kept peer message", () => {
    expect(countUnreadMessages([message("x"), message("y")], "gone")).toBe(2);
  });
});

describe("formatUnreadBadge", () => {
  test("shows the exact count up to nine", () => {
    expect(formatUnreadBadge(9)).toBe("9");
  });

  test("caps larger counts", () => {
    expect(formatUnreadBadge(10)).toBe("9+");
  });
});
