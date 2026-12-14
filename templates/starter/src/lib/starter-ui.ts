import type { SafeApiError } from '@/lib/api-types';

export function isSafeApiError(value: unknown): value is SafeApiError {
  if (value === null || typeof value !== 'object') {
    return false;
  }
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

export function createNetworkError(path: string): SafeApiError {
  return {
    code: 'UPSTREAM_UNAVAILABLE',
    status: 503,
    title: 'Local server unreachable',
    message: `Could not reach GET ${path} on this loopback instance.`,
    hint: 'Confirm the local Next.js server is running on 127.0.0.1 and click Retry.',
    retryable: true,
    autoRetry: false,
  };
}

export function createUnexpectedHttpError(status: number): SafeApiError {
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
    title: `Request failed (HTTP ${status})`,
    message: 'The local API route returned an unexpected response.',
    hint: 'Review server logs or retry manually once resolved.',
    retryable: status === 429 || status >= 500,
    autoRetry: false,
  };
}
