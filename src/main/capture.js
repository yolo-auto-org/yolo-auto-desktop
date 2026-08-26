'use strict';

// Browser-tab screenshot capture for vision requests: a thin, never-throwing
// wrapper around webContents.capturePage() that downsizes oversized shots
// (dimension cap + base64 byte budget) before they are handed to
// vision-content. `electron` is required lazily INSIDE captureScreenshot so
// plain `node` (regression harnesses) can load this module without a display.

function base64PayloadLength(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:') || !dataUrl.includes(',')) {
    return Infinity; // Malformed payload: force the retry / too-large path.
  }
  return dataUrl.length - dataUrl.indexOf(',') - 1;
}

function scaledDown(value, scale) {
  return Math.max(1, Math.floor(value * scale));
}

function halved(value) {
  return Math.max(1, Math.floor(value / 2));
}

async function captureScreenshot(webContents, { maxDimension = 1280, maxBytes = 2 * 1024 * 1024 } = {}) {
  try {
    const dimensionCap = Math.max(1, Math.floor(Number(maxDimension) || 1280));
    const byteCap = Math.max(1, Math.floor(Number(maxBytes) || 2 * 1024 * 1024));

    if (!webContents || typeof webContents.capturePage !== 'function') {
      return { ok: false, error: 'missing webContents' };
    }

    // Lazy on purpose: keeps this module requirable under plain `node`.
    const { nativeImage } = require('electron');
    if (!nativeImage) {
      return { ok: false, error: 'electron-unavailable' };
    }

    const image = await webContents.capturePage();
    if (!image || (typeof image.isEmpty === 'function' && image.isEmpty())) {
      return { ok: false, error: 'empty-capture' };
    }
    if (
      typeof image.toDataURL !== 'function' ||
      typeof image.getSize !== 'function' ||
      typeof image.resize !== 'function'
    ) {
      return { ok: false, error: 'invalid-capture' };
    }

    const size = image.getSize();
    let width = Math.max(1, Math.floor(Number(size?.width) || 1));
    let height = Math.max(1, Math.floor(Number(size?.height) || 1));

    let current = image;
    const longest = Math.max(width, height);
    if (longest > dimensionCap) {
      const scale = dimensionCap / longest; // < 1, so this never upscales.
      width = scaledDown(width, scale);
      height = scaledDown(height, scale);
      current = current.resize({ width, height, quality: 'good' });
    }

    let dataUrl = current.toDataURL();
    if (base64PayloadLength(dataUrl) > byteCap) {
      // Too much base64: halve dimensions and retry exactly once.
      width = halved(width);
      height = halved(height);
      current = current.resize({ width, height, quality: 'good' });
      dataUrl = current.toDataURL();
      if (base64PayloadLength(dataUrl) > byteCap) {
        return { ok: false, error: 'too-large' };
      }
    }

    const finalSize = current.getSize();
    if (Number.isFinite(finalSize?.width) && finalSize.width > 0) width = Math.floor(finalSize.width);
    if (Number.isFinite(finalSize?.height) && finalSize.height > 0) height = Math.floor(finalSize.height);

    return { ok: true, dataUrl, width, height, mime: 'image/png' };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

module.exports = {
  captureScreenshot
};
