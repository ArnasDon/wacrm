/** Longest side kept. Enough to read a label or a prescription when zoomed. */
const MAX_SIDE = 2560;
const ATTEMPTS = [
  { side: MAX_SIDE, quality: 0.85 },
  { side: 2048, quality: 0.8 },
  { side: 1600, quality: 0.75 },
];

/**
 * Phone cameras easily exceed the size WhatsApp accepts for a photo. Re-encode
 * those as JPEG, smaller, instead of refusing them. A photo that already fits
 * is returned untouched, and one the browser cannot decode comes back as it was
 * so the caller reports the limit.
 */
export async function shrinkImage(file: File, maxBytes: number): Promise<File> {
  if (file.size <= maxBytes || typeof createImageBitmap === "undefined") return file;
  // Applies the rotation a phone stores as metadata, which the canvas drops.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bitmap) return file;
  try {
    for (const { side, quality } of ATTEMPTS) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const context = canvas.getContext("2d");
      if (!context) return file;
      // JPEG has no transparency: without this a PNG would turn black.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= maxBytes) {
        return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`, { type: "image/jpeg" });
      }
    }
    return file;
  } finally {
    bitmap.close();
  }
}
