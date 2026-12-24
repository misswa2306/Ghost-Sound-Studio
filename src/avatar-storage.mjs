import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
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

export async function saveAvatarUpload(file, uploadsRoot) {
  if (!file?.buffer?.length) {
    throw new HttpError(400, 'invalid_image', 'Choisis une image PNG, JPG ou WEBP valide.');
  }

  const detected = await fileTypeFromBuffer(file.buffer);
  if (!detected || !['image/png', 'image/jpeg', 'image/webp'].includes(detected.mime)) {
    throw new HttpError(400, 'invalid_image', 'Seuls les fichiers PNG, JPG et WEBP sont acceptés.');
  }

  let optimized;
  try {
    optimized = await sharp(file.buffer, { limitInputPixels: 16_000_000 })
      .rotate()
      .resize(512, 512, { fit: 'cover', position: 'attention', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch (error) {
    if (error instanceof Error && /pixel|input|image|format|metadata|corrupt/i.test(error.message)) {
      throw new HttpError(400, 'invalid_image', 'L’image est invalide ou ses dimensions sont trop grandes.');
    }
    throw error;
  }

  const avatarDirectory = path.resolve(uploadsRoot, 'avatars');
  await mkdir(avatarDirectory, { recursive: true });

  const filename = `${randomUUID()}.webp`;
  const filePath = path.join(avatarDirectory, filename);
  await writeFile(filePath, optimized, { flag: 'wx', mode: 0o644 });

  return {
    url: `/uploads/avatars/${filename}`,
    filePath
  };
}

export async function deleteUploadedAvatar(avatarUrl, uploadsRoot) {
  const match = /^\/uploads\/avatars\/([0-9a-f-]{36})\.webp$/i.exec(avatarUrl ?? '');
  if (!match) return;

  const filePath = path.resolve(uploadsRoot, 'avatars', `${match[1]}.webp`);
  try {
    await unlink(filePath);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}
