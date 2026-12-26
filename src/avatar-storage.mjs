import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { HttpError } from './errors.mjs';

export const DEFAULT_AVATARS = Object.freeze({
  orbit: '/avatars/orbit.svg',
  wave: '/avatars/wave.svg',
  star: '/avatars/star.svg',
  mic: '/avatars/mic.svg',
  spark: '/avatars/spark.svg'
});

export async function saveAvatarUpload(file) {
  if (!file?.buffer?.length) {
    throw new HttpError(400, 'invalid_image', 'Choisis une image PNG, JPG ou WEBP valide.');
  }

  const detected = await fileTypeFromBuffer(file.buffer);
  if (!detected || !['image/png', 'image/jpeg', 'image/webp'].includes(detected.mime)) {
    throw new HttpError(400, 'invalid_image', 'Seuls les fichiers PNG, JPG et WEBP sont acceptés.');
  }

  let optimized;
  try {
    for (const size of [512, 448, 384, 320, 256, 192, 128]) {
      for (const quality of [82, 72, 62, 52, 42]) {
        optimized = await sharp(file.buffer, { limitInputPixels: 16_000_000 })
          .rotate()
          .resize(size, size, { fit: 'cover', position: 'attention', withoutEnlargement: true })
          .webp({ quality })
          .toBuffer();
        if (optimized.length < 500 * 1024) break;
      }
      if (optimized.length < 500 * 1024) break;
    }
  } catch (error) {
    if (error instanceof Error && /pixel|input|image|format|metadata|corrupt/i.test(error.message)) {
      throw new HttpError(400, 'invalid_image', 'L’image est invalide ou ses dimensions sont trop grandes.');
    }
    throw error;
  }

  if (!optimized || optimized.length >= 500 * 1024) {
    throw new HttpError(400, 'invalid_image', 'Cette image est trop complexe pour être compressée. Essaie une autre image.');
  }

  return `data:image/webp;base64,${optimized.toString('base64')}`;
}
