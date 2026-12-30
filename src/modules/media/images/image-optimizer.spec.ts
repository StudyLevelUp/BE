import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { optimizeImage } from './image-optimizer';

function picture(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: '#ffd21f' } });
}

describe('optimizeImage', () => {
  it.each([
    ['courses', 960, 540],
    ['tutors', 400, 225],
    ['quizzes', 1600, 900],
  ] as const)('stores a %s picture as WebP, %i px wide', async (folder, width, height) => {
    const output = await optimizeImage(await picture(1920, 1080).jpeg().toBuffer(), folder);
    expect(await sharp(output).metadata()).toMatchObject({ format: 'webp', width, height });
  });

  it('never enlarges a small picture', async () => {
    const output = await optimizeImage(await picture(120, 80).png().toBuffer(), 'courses');
    expect(await sharp(output).metadata()).toMatchObject({ width: 120, height: 80 });
  });

  it('turns phone photos upright and drops their metadata', async () => {
    const input = await picture(200, 100)
      .withExif({ IFD0: { Make: 'Phone' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const meta = await sharp(await optimizeImage(input, 'courses')).metadata();
    expect(meta).toMatchObject({ width: 100, height: 200 });
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
  });

  it('keeps a see-through background', async () => {
    const input = await sharp({
      create: { width: 50, height: 50, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    expect((await sharp(await optimizeImage(input, 'quizzes')).metadata()).hasAlpha).toBe(true);
  });

  it('refuses a file that only starts like an image', async () => {
    await expect(
      optimizeImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), 'courses'),
    ).rejects.toThrow();
  });
});
