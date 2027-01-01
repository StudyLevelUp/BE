import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaUrlService } from './media-url.service';
import { S3StorageService } from './storage/s3-storage.service';

const config = {
  get: () => ({
    bucket: 'files',
    region: 'auto',
    endpoint: 'https://storage.test',
    publicEndpoint: 'https://storage.test',
    forcePathStyle: true,
    accessKeyId: 'id',
    secretAccessKey: 'secret',
    fileUrlTtlSeconds: 300,
  }),
} as unknown as ConfigService;
const file = { storageKey: 'images/courses/1/a.webp' };

describe('MediaUrlService', () => {
  const urls = new MediaUrlService(new S3StorageService(config as never), config as never);

  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  it('gives a public picture the same 7-day URL all day', async () => {
    vi.setSystemTime(new Date('2027-01-05T00:00:01Z'));
    const morning = await urls.publicImageUrl(file);
    vi.setSystemTime(new Date('2027-01-05T23:59:59Z'));
    expect(await urls.publicImageUrl(file)).toBe(morning);
    const query = new URL(morning ?? '').searchParams;
    expect(query.get('X-Amz-Date')).toBe('20270105T000000Z');
    expect(query.get('X-Amz-Expires')).toBe('604800');
    vi.setSystemTime(new Date('2027-01-06T00:00:01Z'));
    expect(await urls.publicImageUrl(file)).not.toBe(morning);
  });

  it('keeps other files short-lived, from now', async () => {
    vi.setSystemTime(new Date('2027-01-05T10:20:30Z'));
    const query = new URL((await urls.viewUrl(file)) ?? '').searchParams;
    expect(query.get('X-Amz-Date')).toBe('20270105T102030Z');
    expect(query.get('X-Amz-Expires')).toBe('300');
  });

  it('has no URL without a file', async () => {
    expect(await urls.publicImageUrl(null)).toBeNull();
  });
});
