import type { SafeApiError } from '@/lib/api-types';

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
