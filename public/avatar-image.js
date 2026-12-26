const MAX_INPUT_SIZE = 5 * 1024 * 1024;
const MAX_OUTPUT_SIZE = 500 * 1024;
const SUPPORTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Impossible de compresser cette image.'));
    }, type, quality);
  });
}

export async function prepareAvatarFile(file) {
  if (file.size > MAX_INPUT_SIZE) {
    throw new Error('L’image dépasse 5 Mo. Choisis un fichier plus léger.');
  }
  if (!SUPPORTED_TYPES.includes(file.type)) {
    throw new Error('Choisis une image PNG, JPG ou WEBP.');
  }

  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error('Impossible de lire cette image. Choisis un fichier valide.');
  }

  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 512 / Math.max(image.width, image.height));
    let width = Math.max(1, Math.round(image.width * scale));
    let height = Math.max(1, Math.round(image.height * scale));

    for (let attempt = 0; attempt < 7; attempt += 1) {
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Impossible de compresser cette image.');
      context.drawImage(image, 0, 0, width, height);

      for (const quality of [0.82, 0.72, 0.62, 0.52, 0.42]) {
        let blob = await canvasBlob(canvas, 'image/webp', quality);
        if (blob.type !== 'image/webp') {
          blob = await canvasBlob(canvas, 'image/jpeg', quality);
        }
        if (blob.size < MAX_OUTPUT_SIZE) {
          const extension = blob.type === 'image/webp' ? 'webp' : 'jpg';
          return new File([blob], `avatar.${extension}`, { type: blob.type });
        }
      }

      width = Math.max(1, Math.floor(width * 0.85));
      height = Math.max(1, Math.floor(height * 0.85));
    }
    throw new Error('Cette image ne peut pas être compressée sous 500 Ko. Essaie une autre image.');
  } finally {
    image.close();
  }
}
