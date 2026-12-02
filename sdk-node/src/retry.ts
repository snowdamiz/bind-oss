const RETRYABLE_STATUSES = new Set<number>([429, 502, 503, 504]);
const DELAY_SECONDS_RE = /^\d+$/;
const HTTP_DATE_PREFIX_RE = /^[A-Za-z]{3}/;
// Node-compatible timers coerce larger delays to 1ms instead of waiting.
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * Returns true strictly for HTTP status codes retryable by Bind ingest:
 * 429, 502, 503, and 504.
 */
export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status);
}

/**
 * Parses the full RFC 9110 Retry-After delay without shortening it or
 * overflowing a JS number. Used by the sender to honor the server deadline.
 */
export function parseRetryAfterDelayMs(
  headerValue: string | null | undefined,
  nowMs: number,
): bigint | undefined {
  if (typeof headerValue !== "string") {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  if (DELAY_SECONDS_RE.test(trimmed)) {
    return BigInt(trimmed) * 1000n;
  }

  // RFC 9110 HTTP-date formats always start with a 3-letter weekday name.
  // Checking this prevents V8's Date.parse from accepting strings like "-5".
  if (!HTTP_DATE_PREFIX_RE.test(trimmed)) {
    return undefined;
  }

  const parsedDateMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedDateMs) || !Number.isFinite(nowMs)) {
    return undefined;
  }

  const delta = BigInt(parsedDateMs) - BigInt(Math.floor(nowMs));
  return delta > 0n ? delta : 0n;
}

/**
 * Compatibility helper returning a caller-bounded numeric delay. A clipped
 * delay is not sufficient to schedule a retry; use the full delay for that.
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number,
  maxRetryAfterMs: number,
): number | undefined {
  const delay = parseRetryAfterDelayMs(headerValue, nowMs);
  if (delay === undefined) {
    return undefined;
  }
  const cap = BigInt(Math.max(0, Math.floor(maxRetryAfterMs)));
  return Number(delay > cap ? cap : delay);
}

/**
 * Computes exponential backoff with equal jitter in `[0.5 * exp, exp]`.
 */
export function computeBackoffMs(
  retryIndex: number,
  initialBackoffMs: number,
  maxBackoffMs: number,
  random: () => number = Math.random,
): number {
  const safeIndex = Math.max(0, Math.floor(retryIndex));
  const safeInitial = Math.max(0, initialBackoffMs);
  const safeMax = Math.max(safeInitial, maxBackoffMs);
  const exp = Math.min(safeMax, safeInitial * 2 ** safeIndex);
  const rawRandom = random();
  const r = Number.isFinite(rawRandom) ? Math.min(1, Math.max(0, rawRandom)) : 0.5;
  return Math.floor(exp * (0.5 + 0.5 * r));
}

/**
 * Default abort-aware sleep that resolves early when `signal` aborts.
 */
export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  const delay = Math.ceil(ms);
  if (!(delay > 0)) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    const deadline = performance.now() + delay;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const wait = () => {
      const remaining = Math.ceil(deadline - performance.now());
      if (remaining <= 0 || signal?.aborted) {
        finish();
        return;
      }
      timer = setTimeout(wait, Math.min(remaining, MAX_TIMER_DELAY_MS));
      if (typeof timer.unref === "function") {
        timer.unref();
      }
    };
    signal?.addEventListener("abort", finish, { once: true });
    wait();
  });
}
