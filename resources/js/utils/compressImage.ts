/**
 * Shrink a photographed document (ID scan, passport photo) before upload.
 *
 * ID scans are usually captured at 1-2 MB but only need ~300-500 KB to stay
 * readable, and on a remote server the upload transfer is most of the request.
 * Raster images are redrawn at a sane max dimension and re-encoded as JPEG;
 * PDFs and anything that is not a jpg/png/webp are returned untouched. Any
 * failure returns the original file, so an upload is never blocked by this.
 */
export async function compressImageFile(
  file: File,
  opts?: { maxDim?: number; quality?: number; minBytes?: number },
): Promise<File> {
  const maxDim = opts?.maxDim ?? 1600;
  const quality = opts?.quality ?? 0.8;
  const minBytes = opts?.minBytes ?? 300 * 1024;

  // Only raster photos benefit — leave PDFs and small files alone.
  if (!/^image\/(jpe?g|png|webp)$/i.test(file.type)) return file;
  if (file.size < minBytes) return file;

  try {
    const bitmap = await createImageBitmap(file);
    let { width, height } = bitmap;
    if (Math.max(width, height) > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // White backdrop so a transparent PNG doesn't go black when flattened to JPEG.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();

    const blob: Blob | null = await new Promise(res =>
      canvas.toBlob(res, 'image/jpeg', quality),
    );
    // Never upsize: if JPEG came out bigger (rare, tiny images), keep the original.
    if (!blob || blob.size >= file.size) return file;

    const name = file.name.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() });
  } catch {
    return file;
  }
}
