/** Encode the basemap raster as a JPEG (in a worker, or on the page). */
export async function renderToBlob(img: { w: number; h: number; rgba: Uint8ClampedArray }): Promise<Blob> {
  const canvas = new OffscreenCanvas(img.w, img.h);
  const ctx = canvas.getContext('2d')!;
  ctx.putImageData(new ImageData(img.rgba as Uint8ClampedArray<ArrayBuffer>, img.w, img.h), 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
}
