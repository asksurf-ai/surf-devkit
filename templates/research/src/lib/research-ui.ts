import type { AuthBillingHint, SafeApiError } from '@/lib/api-types';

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
  maximumFractionDigits: 2,
});

const utcDate = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  year: 'numeric',
  timeZone: 'UTC',
});

const utcDateTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  year: 'numeric',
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

export function formatCompactUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return usdCompact.format(value);
}

export function formatCompactNumber(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return countCompact.format(value);
}

export function formatSignedPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${Math.abs(value).toFixed(2)}%`;
}

export function formatUtcDate(unixMs: number | null): string {
  if (unixMs === null || !Number.isFinite(unixMs)) return '—';
  return utcDate.format(new Date(unixMs));
}

export function formatUtcDateTime(unixMs: number | null): string {
  if (unixMs === null || !Number.isFinite(unixMs)) return '—';
  return `${utcDateTime.format(new Date(unixMs))} UTC`;
}

export function formatSignalLabel(signalType: string): string {
  const cleaned = signalType.replace(/[_-]+/g, ' ').trim();
  if (!cleaned) return 'Brief';
  return cleaned
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function resolveEffectiveSignalFilter(
  selectedSignal: string,
  availableSignals: readonly string[],
): string {
  if (selectedSignal === 'ALL') return 'ALL';
  if (availableSignals.length <= 1) return 'ALL';
  return availableSignals.includes(selectedSignal) ? selectedSignal : 'ALL';
}

export function projectMonogram(name: string, symbol: string | null): string {
  const source = (symbol ?? name).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return source.slice(0, 2) || '?';
}

export function formatAuthBillingLabel(hint: AuthBillingHint | undefined): string {
  if (hint === 'anonymous') return 'Anonymous · daily free quota';
  if (hint === 'api-key') return 'API key · paid credit billing';
  return 'Auto · CLI key if set, else daily free quota';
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

export function createResearchNetworkError(): SafeApiError {
  return {
    code: 'UPSTREAM_UNAVAILABLE',
    status: 503,
    title: 'Local research endpoint unreachable',
    message: 'Could not reach GET /api/research on this loopback instance.',
    hint: 'Verify the local Next.js server is running on 127.0.0.1 and click Retry.',
    retryable: true,
    autoRetry: false,
  };
}

export function createResearchHttpError(status: number): SafeApiError {
  const code =
    status === 400
      ? 'BAD_REQUEST'
      : status === 401
        ? 'UNAUTHORIZED'
        : status === 402
          ? 'QUOTA_EXCEEDED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 404
              ? 'NOT_FOUND'
              : status === 429
                ? 'RATE_LIMITED'
                : 'UPSTREAM_UNAVAILABLE';
  return {
    code,
    status,
    title:
      status === 404
        ? 'Project not found'
        : `Research request failed (HTTP ${status})`,
    message:
      status === 404
        ? 'No indexed Surf project matched that query.'
        : 'The local /api/research route returned an unexpected error.',
    hint:
      status === 404
        ? 'Try a full project name or major token ticker such as Bitcoin, Ethereum, or Uniswap.'
        : 'Retry manually once the issue is resolved.',
    retryable: status === 429 || status >= 500,
    autoRetry: false,
  };
}
