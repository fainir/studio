/**
 * Resample off the UI thread. Bilinear steps no larger than 2:1 keep even fine text in the sample, without
 * Chromium caching a whole pyramid of intermediate sizes for every different page we pass over. Hand the card
 * only the final bitmap, by transfer.
 */
import { CAPTURE_VIEWPORTS } from '@catalogue/content';

/** `blob`, a picture `from` pixels wide, at `width` pixels. */
async function preview(blob: Blob, from: number, width: number) {
  // Never enlarged on the way: a picture published no wider than the page's own width (#5652) starts at its own.
  const start = Math.min(from, Math.max(width, CAPTURE_VIEWPORTS.desktop.width));
  let page = await createImageBitmap(blob, { resizeWidth: start, resizeQuality: 'low' });
  while (page.width > width) {
    const previous = page;
    const next = Math.max(width, Math.ceil(previous.width / 2));
    try {
      // The last step, to the width drawn, at the best quality: it is the one the page's small type is read at.
      page = await createImageBitmap(previous, { resizeWidth: next, resizeQuality: next === width ? 'high' : 'low' });
    } finally {
      previous.close();
    }
  }
  return page;
}

self.onmessage = ({ data }: MessageEvent<{ blob: Blob; from: number; width: number }>) => {
  void preview(data.blob, data.from, data.width).then(
    (bitmap) => postMessage(bitmap, { transfer: [bitmap] }),
    () => postMessage(null)
  );
};
