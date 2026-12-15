import type { Server } from 'node:http';
import request, { type Response, type Test } from 'supertest';

export const API = '/api/v1';
/** An allow-listed app origin (CORS_ORIGINS in setup-env.ts). */
export const STUDENT_APP_ORIGIN = 'http://localhost:5173';
export const TUTOR_APP_ORIGIN = 'http://localhost:5174';
export const MOBILE = { 'X-Client-Type': 'mobile' } as const;

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface RequestOptions {
  token?: string;
  body?: object;
  headers?: Record<string, string>;
}

/** A typed view of a JSON response body. */
export function bodyOf<T>(res: Response): T {
  return res.body as T;
}

/** Small supertest wrapper: `/api/v1` prefix, bearer token, JSON body. */
export class Http {
  constructor(private readonly server: Server) {}

  request(method: Method, path: string, options: RequestOptions = {}): Test {
    let req = request(this.server)[method](API + path);
    if (options.token) req = req.set('Authorization', `Bearer ${options.token}`);
    for (const [name, value] of Object.entries(options.headers ?? {})) req = req.set(name, value);
    return options.body === undefined ? req : req.send(options.body);
  }

  get(path: string, options?: RequestOptions): Test {
    return this.request('get', path, options);
  }

  post(path: string, options?: RequestOptions): Test {
    return this.request('post', path, options);
  }

  put(path: string, options?: RequestOptions): Test {
    return this.request('put', path, options);
  }

  patch(path: string, options?: RequestOptions): Test {
    return this.request('patch', path, options);
  }

  delete(path: string, options?: RequestOptions): Test {
    return this.request('delete', path, options);
  }

  /** Multipart upload of one file in the `file` field. */
  upload(
    method: 'post' | 'put',
    path: string,
    token: string,
    file: { buffer: Buffer; name: string; type: string },
  ): Test {
    return request(this.server)
      [method](API + path)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', file.buffer, { filename: file.name, contentType: file.type });
  }
}

/** The refresh token from a `Set-Cookie` header, or undefined. */
export function refreshCookie(res: Response): string | undefined {
  const header: unknown = res.headers['set-cookie'];
  const cookies = Array.isArray(header) ? header.filter((c) => typeof c === 'string') : [];
  for (const cookie of cookies) {
    const match = /^al_refresh_[a-z]+=([^;]*)/.exec(cookie);
    if (match?.[1]) return decodeURIComponent(match[1]);
  }
  return undefined;
}
