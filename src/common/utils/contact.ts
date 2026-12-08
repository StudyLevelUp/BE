/** Sri Lankan mobile numbers: 07XXXXXXXX, 7XXXXXXXX, 947XXXXXXXX or +947XXXXXXXX. */
const SL_MOBILE = /^(?:\+94|0094|94|0)?(7\d{8})$/;

/** Canonical form stored in `users.phone` (matches its CHECK: ^\+947[0-9]{8}$). */
export function normalizeSriLankanMobile(raw: string): string | null {
  const compact = raw.replace(/[\s()-]/g, '');
  const match = SL_MOBILE.exec(compact);
  return match ? `+94${match[1]}` : null;
}

export function looksLikeEmail(value: string): boolean {
  return value.includes('@');
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** "amal.perera@gmail.com" -> "a***@g***.com" (logs only). */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  const dot = domain.lastIndexOf('.');
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${local.charAt(0)}***@${host.charAt(0)}***${tld}`;
}

/** "+94771234567" -> "+9477*****67" (logs only). */
export function maskPhone(phone: string): string {
  return phone.length <= 6 ? '***' : `${phone.slice(0, 5)}*****${phone.slice(-2)}`;
}

/** Masks either kind of identifier for logging. */
export function maskIdentifier(identifier: string): string {
  return looksLikeEmail(identifier) ? maskEmail(identifier) : maskPhone(identifier);
}
