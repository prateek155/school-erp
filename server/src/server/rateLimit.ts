/**
 * Bounded in-memory rate/failure windows used by the single API process.
 *
 * The API deliberately runs one replica per database (enforced with a PostgreSQL advisory
 * lock), so per-process counters are authoritative. The maps are capped so spoofed or
 * widely distributed client keys cannot grow memory without bound; expired entries are
 * swept periodically.
 */
export interface RateBucket {
  count: number;
  resetAt: number;
  blockedUntil: number;
}

export class WindowLimiter {
  private buckets = new Map<string, RateBucket>();

  constructor(
    private readonly maxKeys = 50_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get size(): number {
    return this.buckets.size;
  }

  private remember(key: string, bucket: RateBucket): void {
    if (!this.buckets.has(key) && this.buckets.size >= this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }
    this.buckets.set(key, bucket);
  }

  /** Counts an allowed request, returning false once `limit` is reached in the window. */
  allow(key: string, limit: number, windowMs: number): boolean {
    const now = this.now();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.remember(key, { count: 1, resetAt: now + windowMs, blockedUntil: 0 });
      return true;
    }
    if (bucket.count >= limit) return false;
    bucket.count += 1;
    return true;
  }

  /** Records a failed attempt and starts blocking once `max` failures are reached. */
  fail(key: string, max: number, windowMs: number): void {
    const now = this.now();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.remember(key, { count: 1, resetAt: now + windowMs, blockedUntil: 0 });
      return;
    }
    bucket.count += 1;
    if (bucket.count >= max) bucket.blockedUntil = now + windowMs;
  }

  blockedUntil(key: string): number {
    const bucket = this.buckets.get(key);
    return bucket && bucket.blockedUntil > this.now() ? bucket.blockedUntil : 0;
  }

  clear(key: string): void {
    this.buckets.delete(key);
  }

  sweep(): void {
    const now = this.now();
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now && bucket.blockedUntil <= now) this.buckets.delete(key);
    }
  }
}
