/** httpOnly cookie that carries the opaque refresh token (path=/api/v1/auth). */
export const REFRESH_COOKIE_NAME = 'al_refresh';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

/** Clients that cannot use cookies send this header to get the token in the body. */
export const CLIENT_TYPE_HEADER = 'x-client-type';
export const MOBILE_CLIENT_TYPE = 'mobile';
