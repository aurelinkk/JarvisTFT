import type { PNG } from "pngjs";
import type { Pixels, Zone } from "../../src/core/scan";
export const cropper = (img: PNG) => (z: Zone): Pixels => {
  const x = Math.round(z.x * img.width), y = Math.round(z.y * img.height), w = Math.min(img.width - x, Math.round(z.w * img.width)), h = Math.min(img.height - y, Math.round(z.h * img.height)), data = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) data.set(img.data.subarray(((y + j) * img.width + x) * 4, ((y + j) * img.width + x + w) * 4), j * w * 4);
  return { data, width: w, height: h };
};
