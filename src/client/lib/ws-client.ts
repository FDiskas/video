import type { ClientWsMessage, ServerWsMessage } from "../../shared/types";

type WsListener = (msg: ServerWsMessage) => void;
type OpenListener = () => void;

class TrackerWsClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<WsListener>();
  private openListeners = new Set<OpenListener>();
  private queue: ClientWsMessage[] = [];
  private reconnectDelay = 800;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  connect(): void {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectDelay = 800;
      const pending = this.queue;
      this.queue = [];
      for (const msg of pending) {
        this.send(msg);
      }
      for (const cb of this.openListeners) {
        cb();
      }
      this.startPing();
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") return;
      try {
        const msg = JSON.parse(ev.data) as ServerWsMessage;
        for (const cb of this.listeners) {
          cb(msg);
        }
      } catch {
        // ignore malformed server frame
      }
    };

    ws.onclose = () => {
      this.stopPing();
      this.ws = null;
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      this.send({ type: "ping" });
    }, 25_000);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectDelay = Math.min(this.reconnectDelay * 1.6, 10_000);
      this.connect();
    }, this.reconnectDelay);
  }

  send(msg: ClientWsMessage): void {
    if (this.ws && this.isOpen) {
      this.ws.send(JSON.stringify(msg));
    } else {
      if (msg.type !== "ping") {
        this.queue.push(msg);
      }
      this.connect();
    }
  }

  subscribe(listener: WsListener): () => void {
    this.listeners.add(listener);
    this.connect();
    return () => {
      this.listeners.delete(listener);
    };
  }

  onOpen(listener: OpenListener): () => void {
    this.openListeners.add(listener);
    return () => {
      this.openListeners.delete(listener);
    };
  }
}

export const trackerWs = new TrackerWsClient();
