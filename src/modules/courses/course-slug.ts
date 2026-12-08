import { randomBytes } from 'node:crypto';

const MAX_BASE_LENGTH = 60;

/**
 * URL slug from a title (matches `courses_slug_check`: `^[a-z0-9]+(-[a-z0-9]+)*$`).
 * Latin letters lose their accents; other scripts (Sinhala titles) have no
 * ASCII form, so the base falls back to the subject code or "course".
 */
export function slugBase(title: string, fallback = 'course'): string {
  const base = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_BASE_LENGTH)
    .replace(/-+$/g, '');
  const cleanFallback =
    fallback
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'course';
  return base.length >= 3 ? base : base ? `${cleanFallback}-${base}` : cleanFallback;
}

/** `base-xxxxxx`: six random base-36 characters keep slugs unique without a lookup race. */
export function slugWithSuffix(base: string): string {
  const suffix = BigInt(`0x${randomBytes(5).toString('hex')}`)
    .toString(36)
    .padStart(6, '0')
    .slice(-6);
  return `${base}-${suffix}`;
}
