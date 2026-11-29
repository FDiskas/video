/** Allows `maxRequests` per key in any window of `windowMs`. */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  allow(key: string, now = Date.now()): boolean {
    const recent = this.recentHits(key, now);
    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  /** Forgets keys with no hit inside the window, so random keys cannot fill memory. */
  prune(now = Date.now()): void {
    for (const key of this.hits.keys()) {
      const recent = this.recentHits(key, now);
      if (recent.length === 0) this.hits.delete(key);
      else this.hits.set(key, recent);
    }
  }

  get trackedKeyCount(): number {
    return this.hits.size;
  }

  private recentHits(key: string, now: number): number[] {
    const cutoff = now - this.windowMs;
    return (this.hits.get(key) ?? []).filter((timestamp) => timestamp > cutoff);
  }
}

/** Counts open connections per key and refuses new ones above the limit. */
export class ConnectionCounter {
  private readonly open = new Map<string, number>();

  constructor(private readonly maxPerKey: number) {}

  tryOpen(key: string): boolean {
    const count = this.open.get(key) ?? 0;
    if (count >= this.maxPerKey) return false;
    this.open.set(key, count + 1);
    return true;
  }

  close(key: string): void {
    const count = (this.open.get(key) ?? 0) - 1;
    if (count > 0) this.open.set(key, count);
    else this.open.delete(key);
  }
}
