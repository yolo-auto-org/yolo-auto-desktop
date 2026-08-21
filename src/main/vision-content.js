'use strict';

// OpenAI-compatible image content builders. Turns captured screenshots and
// pasted images into chat-completions `image_url` parts while enforcing the
// provider limits (whitelisted mimes, max image count, max base64 size).
// Everything here is dependency-free and pure: buildImageParts skips invalid
// entries instead of throwing so one bad image can never abort a chat request.

const SUPPORTED_IMAGE_MIMES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const SUPPORTED_IMAGE_MIME_SET = new Set(SUPPORTED_IMAGE_MIMES);

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB of base64 payload per image

const DATA_URL_PATTERN = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/;

function toDataUrl(base64, mime) {
  const normalizedMime = typeof mime === 'string' ? mime.trim().toLowerCase() : mime;
  if (!SUPPORTED_IMAGE_MIME_SET.has(normalizedMime)) {
    throw new Error(`Unsupported image mime: ${mime}`);
  }
  if (typeof base64 !== 'string' || base64.length === 0) {
    throw new Error('base64 payload must be a non-empty string');
  }
  return `data:${normalizedMime};base64,${base64}`;
}

function validateDataUrl(dataUrl) {
  const match = DATA_URL_PATTERN.exec(dataUrl);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const payload = match[2];
  if (!SUPPORTED_IMAGE_MIME_SET.has(mime)) return null;
  if (payload.length > MAX_IMAGE_BYTES) return null;
  // Rebuild so the emitted URL always carries the normalized mime.
  return `data:${mime};base64,${payload}`;
}

function normalizeImageEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;

  if (typeof entry.dataUrl === 'string' && entry.dataUrl.length > 0) {
    return validateDataUrl(entry.dataUrl);
  }
  if (typeof entry.base64 === 'string' && entry.base64.length > 0) {
    try {
      return validateDataUrl(toDataUrl(entry.base64, entry.mime));
    } catch {
      return null;
    }
  }
  return null;
}

function buildImageParts(images) {
  const parts = [];
  if (!Array.isArray(images)) return parts;

  for (const entry of images) {
    if (parts.length >= MAX_IMAGES) break; // extras skipped
    const dataUrl = normalizeImageEntry(entry);
    if (!dataUrl) continue;
    parts.push({ type: 'image_url', image_url: { url: dataUrl } });
  }
  return parts;
}

module.exports = {
  SUPPORTED_IMAGE_MIMES,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  toDataUrl,
  buildImageParts
};
