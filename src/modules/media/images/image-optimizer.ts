import sharp from 'sharp';
import type { ImageFolder } from './image-upload.service';

/** Widest picture the apps need, in pixels (twice or more the size on screen). */
const MAX_WIDTH: Record<ImageFolder, number> = {
  students: 400,
  tutors: 400,
  courses: 960,
  // Diagrams and small print: students zoom in to read them.
  quizzes: 1600,
  'past-papers': 1600,
};

/** Tall question scans stay readable, but no image grows past this. */
const MAX_HEIGHT = 4000;
/** Refuses tiny files that unpack to a huge picture. */
const MAX_INPUT_PIXELS = 100_000_000;

export const OPTIMIZED_IMAGE = { mimeType: 'image/webp', extension: 'webp' } as const;

/**
 * Makes an uploaded picture small enough for phones: WebP, never wider than
 * its place needs, never enlarged. Turns the picture the way the camera held
 * it and drops the metadata (phone photos can carry the GPS position).
 * Throws when the file is not a readable image.
 */
export async function optimizeImage(input: Buffer, folder: ImageFolder): Promise<Buffer> {
  const isQuestion = folder === 'quizzes' || folder === 'past-papers';
  return sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
    .autoOrient()
    .resize({
      width: MAX_WIDTH[folder],
      height: MAX_HEIGHT,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: isQuestion ? 88 : 80 })
    .toBuffer();
}
