import { HttpErrorResponse } from '@angular/common/http';

interface ErrorPayload {
  message?: unknown;
  traceId?: unknown;
}

export function apiErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof HttpErrorResponse)) {
    return fallback;
  }
  const payload = extractErrorPayload(error);
  const message = nonEmptyString(payload.message) ?? fallback;
  if (error.status < 500) {
    return message;
  }
  const traceId = resolveTraceId(error, payload.traceId);
  return traceId ? `${message}（问题编号：${traceId}）` : message;
}

function extractErrorPayload(error: HttpErrorResponse): ErrorPayload {
  const body = error.error as { error?: ErrorPayload } | null | undefined;
  return body?.error ?? {};
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function resolveTraceId(error: HttpErrorResponse, bodyTraceId: unknown): string | null {
  if (validTraceId(bodyTraceId)) {
    return bodyTraceId;
  }
  const headerTraceId = error.headers.get('x-request-id');
  return validTraceId(headerTraceId) ? headerTraceId : null;
}

function validTraceId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 64 &&
    /^[A-Za-z0-9._-]+$/.test(value)
  );
}
