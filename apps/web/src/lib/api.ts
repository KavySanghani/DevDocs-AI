import { ApiErrorResponseSchema } from '@devdocs/shared';
import { webConfig } from '../config/env';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

interface RequestOptions {
  method?: 'POST' | 'DELETE' | 'PATCH';
  body?: object;
  signal?: AbortSignal;
}

export function createApi(token?: string, onUnauthorized?: () => void) {
  return async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const headers = new Headers({ Accept: 'application/json' });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const { body } = options;
    const form = body instanceof FormData;
    if (body && !form) headers.set('Content-Type', 'application/json');

    let response: Response;
    try {
      response = await fetch(`${webConfig.apiBaseUrl.replace(/\/$/, '')}/api${path}`, {
        method: options.method ?? 'GET',
        signal: options.signal ?? null,
        credentials: 'omit',
        headers,
        body: body ? (form ? body : JSON.stringify(body)) : null,
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new ApiError('Could not reach DevDocs. Check your connection and try again.', 0);
    }

    if (response.status === 401 && token && !options.signal?.aborted) onUnauthorized?.();
    if (response.status === 204) return undefined as T;
    const data: unknown = await response.json().catch(() => undefined);

    if (!response.ok) {
      const result = ApiErrorResponseSchema.safeParse(data);
      throw new ApiError(
        result.success && response.status < 500
          ? result.data.error.message
          : 'DevDocs could not complete this request. Try again shortly.',
        response.status,
        result.success ? result.data.error.code : undefined,
      );
    }
    if (data === undefined) throw new ApiError('DevDocs returned an unreadable response.', response.status);
    return data as T;
  };
}

export type Api = ReturnType<typeof createApi>;
