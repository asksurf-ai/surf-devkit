import type { AuthBillingHint, SafeApiError } from '@/lib/api-types';
import type { FearGreedPoint } from '@/lib/social-types';

const usdPrecise = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const usdSmall = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});

const usdCompact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 2,
});

const countCompact = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

const utcDateTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

export function formatPriceUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (Math.abs(value) > 0 && Math.abs(value) < 1) {
    return usdSmall.format(value);
  }
  return usdPrecise.format(value);
}

export function formatSignedCompactUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${usdCompact.format(Math.abs(value))}`;
}

export function formatCompactCount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return countCompact.format(value);
}

export function formatSignedPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${Math.abs(value).toFixed(2)}%`;
}

export function formatScore(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value >= 10 ? value.toFixed(1) : value.toFixed(2);
}

export function formatUtcTime(unixMs: number | null): string {
  if (unixMs === null || !Number.isFinite(unixMs)) return '—';
  return `${utcDateTime.format(new Date(unixMs))} UTC`;
}

export function formatAuthBillingLabel(hint: AuthBillingHint | undefined): string {
  if (hint === 'anonymous') return 'Anonymous · daily free quota';
  if (hint === 'api-key') return 'API key · paid credit billing';
  return 'Auto · CLI key if set, else daily free quota';
}

export function entityMonogram(primary: string | null, fallback: string | null): string {
  const source = (primary ?? fallback ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return source.slice(0, 2) || '?';
}

export function formatKolHandle(handle: string): { display: string; isFomo: boolean } {
  if (handle.startsWith('fomo:')) {
    return { display: handle.slice(5), isFomo: true };
  }
  return { display: `@${handle.replace(/^@/, '')}`, isFomo: false };
}

export function sentimentColor(value: number): string {
  if (value <= 25) return '#ef4444';
  if (value <= 45) return '#f97316';
  if (value <= 55) return '#eab308';
  if (value <= 75) return '#14b8a6';
  return '#22c55e';
}

export function buildFearGreedSparkPath(
  history: readonly FearGreedPoint[],
  width: number,
  height: number,
): string {
  if (history.length < 2) return '';
  const padX = 4;
  const padY = 6;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  return history
    .map((pt, idx) => {
      const x = padX + (idx / (history.length - 1)) * plotW;
      const clamped = Math.max(0, Math.min(100, pt.value));
      const y = padY + (1 - clamped / 100) * plotH;
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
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
