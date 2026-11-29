import type { ChatMessage } from "../../shared/types";

/** Larger counts show as "9+" so the badge stays small. */
const MAX_BADGE_COUNT = 9;

/**
 * Counts messages from other peers after the last seen one.
 * The history is capped, so a seen id that dropped out of it means every kept message is newer.
 */
export function countUnreadMessages(
  messages: readonly ChatMessage[],
  lastSeenId: string | null,
): number {
  const lastSeenIndex = messages.findIndex((message) => message.id === lastSeenId);
  return messages.slice(lastSeenIndex + 1).filter((message) => !message.isSelf).length;
}

export function formatUnreadBadge(count: number): string {
  return count > MAX_BADGE_COUNT ? `${MAX_BADGE_COUNT}+` : String(count);
}
