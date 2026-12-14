import type { SafeApiError } from '@/lib/api-types';
import { formatCompact, formatUsd, MINUS } from '@/lib/ui/format';

/** Scores as the API gives them: 0.83, 12.4. */
export function formatScore(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value >= 10 ? value.toFixed(1) : value.toFixed(2);
}

/**
 * PnL, which the API rounds to two significant figures: +$1.20M, −$300K,
 * +$9.8K, +$640. Thousands get a K so the column fits on a phone.
 */
export function formatSignedCompactUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const shown =
    abs >= 1e6
      ? `$${formatCompact(abs)}`
      : abs >= 1e3
        ? `$${Number((abs / 1e3).toFixed(abs >= 1e4 ? 0 : 1))}K`
        : formatUsd(abs, 0);
  if (!/[1-9]/.test(shown)) return shown;
  return `${value < 0 ? MINUS : '+'}${shown}`;
}

export function isSafeApiError(value: unknown): value is SafeApiError {
  if (value === null || typeof value !== 'object') return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.code === 'string' &&
    typeof c.status === 'number' &&
    typeof c.title === 'string' &&
    typeof c.message === 'string' &&
    typeof c.hint === 'string' &&
    typeof c.retryable === 'boolean'
  );
}

export function createSocialNetworkError(): SafeApiError {
  return {
    code: 'UPSTREAM_UNAVAILABLE',
    status: 503,
    title: 'Local social endpoint unreachable',
    message: 'Could not reach GET /api/social on this loopback instance.',
    hint: 'Verify the local Next.js server is running on 127.0.0.1 and click Retry.',
    retryable: true,
    autoRetry: false,
  };
}

export function createSocialHttpError(status: number): SafeApiError {
  const code =
    status === 400
      ? 'BAD_REQUEST'
      : status === 401
        ? 'UNAUTHORIZED'
        : status === 402
          ? 'QUOTA_EXCEEDED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 429
              ? 'RATE_LIMITED'
              : 'UPSTREAM_UNAVAILABLE';
  return {
    code,
    status,
    title: `Social request failed (HTTP ${status})`,
    message: 'The local /api/social route returned an unexpected error.',
    hint: 'Retry manually once the issue is resolved.',
    retryable: status === 429 || status >= 500,
    autoRetry: false,
  };
}
