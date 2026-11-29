import { Lock, MessageSquare, Send, User } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../../shared/types";
import { useI18n } from "../i18n/context";
import type { VideoSwarmSession } from "../lib/p2p-engine";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const NICK_KEY = "video.chatNick";
const NICK_SUFFIX_MIN = 1000;
const NICK_SUFFIX_RANGE = 9000;
/** Nicknames are free text, so a short tag of the connection id shows who really sent a message. */
const PEER_TAG_LENGTH = 4;

function getInitialNick(): string {
  try {
    const saved = localStorage.getItem(NICK_KEY);
    if (saved) return saved;
  } catch {
    // ignore
  }
  const generated = `Peer-${Math.floor(NICK_SUFFIX_MIN + Math.random() * NICK_SUFFIX_RANGE)}`;
  try {
    localStorage.setItem(NICK_KEY, generated);
  } catch {
    // ignore
  }
  return generated;
}

interface P2PChatProps {
  session: VideoSwarmSession | null;
  connectedPeers: number;
  isEncrypted: boolean;
}

export function P2PChat({ session, connectedPeers, isEncrypted }: P2PChatProps) {
  const { t } = useI18n();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [nickname, setNickname] = useState(getInitialNick);
  const [draft, setDraft] = useState("");
  const messageListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!session) {
      setMessages([]);
      return;
    }
    return session.subscribeChat((list) => {
      setMessages(list);
    });
  }, [session]);

  // Scrolls only the message list: scrollIntoView would also move the page on mobile.
  const newestMessageId = messages.at(-1)?.id;
  useEffect(() => {
    const list = messageListRef.current;
    if (!newestMessageId || !list) return;
    list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
  }, [newestMessageId]);

  const handleNickChange = (val: string) => {
    setNickname(val);
    try {
      localStorage.setItem(NICK_KEY, val);
    } catch {
      // ignore
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!session || !draft.trim()) return;
    const text = draft;
    setDraft("");
    await session.sendChat(nickname, text);
  };

  return (
    <div className="flex h-[520px] flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h3 className="flex items-center gap-1.5 font-display text-sm font-bold">
            <MessageSquare className="size-4 text-primary" />
            {t.chatTitle}
          </h3>
          <p className="text-[11px] text-muted-foreground">{t.chatSubtitle}</p>
        </div>
        {isEncrypted && (
          <Badge variant="encrypted" className="text-[10px]">
            <Lock className="size-2.5" />
            {t.chatEncryptedBadge}
          </Badge>
        )}
      </div>

      {/* Nickname bar */}
      <div className="flex items-center gap-2 border-b border-border/60 bg-secondary/30 px-3 py-2">
        <User className="size-3.5 text-muted-foreground shrink-0" />
        <span className="text-[11px] text-muted-foreground shrink-0">{t.chatNickname}:</span>
        <input
          type="text"
          value={nickname}
          onChange={(e) => handleNickChange(e.target.value)}
          maxLength={28}
          className="w-full bg-transparent font-mono text-xs font-medium text-foreground focus:outline-none"
        />
      </div>

      {/* Message stream */}
      <div ref={messageListRef} className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center text-xs text-muted-foreground">
            <p>{connectedPeers === 0 ? t.chatNoPeers : t.chatEmpty}</p>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex flex-col ${m.isSelf ? "items-end" : "items-start"}`}>
              <div className="mb-0.5 flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                <span className={m.isSelf ? "text-primary font-semibold" : "font-semibold"}>
                  {m.nickname}
                </span>
                {!m.isSelf && (
                  <span className="opacity-60" title={m.peerId}>
                    #{m.peerId.slice(-PEER_TAG_LENGTH)}
                  </span>
                )}
                <span>
                  {new Date(m.timestamp).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              <div
                className={`max-w-[85%] rounded-2xl px-3 py-1.5 text-xs leading-relaxed break-words ${
                  m.isSelf
                    ? "rounded-tr-sm bg-primary text-primary-foreground"
                    : "rounded-tl-sm bg-secondary text-secondary-foreground"
                }`}
              >
                {m.text}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex items-center gap-2 border-t border-border p-3"
      >
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t.chatPlaceholder}
          maxLength={800}
          disabled={!session}
          className="h-9 text-xs"
        />
        <Button type="submit" size="icon" disabled={!session || !draft.trim()}>
          <Send className="size-4" />
        </Button>
      </form>
    </div>
  );
}
