#!/usr/bin/env node
'use strict';
/*
 * Regression harness for YOLO Auto's vision content builders
 * (src/main/vision-content.js) plus a load-safety check for the Electron
 * screenshot capture helper (src/main/capture.js): its lazy `electron`
 * require must keep the module requirable under plain `node`.
 */

const assert = require('node:assert/strict');
const {
  SUPPORTED_IMAGE_MIMES,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  toDataUrl,
  buildImageParts
} = require('../src/main/vision-content.js');

// Real 1x1 transparent PNG.
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function main() {
  testConstants();
  testToDataUrl();
  testBuildImagePartsValidEntries();
  testBuildImagePartsSkipsInvalidEntries();
  testBuildImagePartsCapsCount();
  testBuildImagePartsNeverThrows();
  testCaptureModuleLoadsUnderPlainNode();
  console.log('vision-content regression passed');
}

function testConstants() {
  assert.deepEqual(
    SUPPORTED_IMAGE_MIMES,
    ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
  );
  assert.equal(Object.isFrozen(SUPPORTED_IMAGE_MIMES), true, 'SUPPORTED_IMAGE_MIMES must be frozen');
  assert.equal(MAX_IMAGES, 4);
  assert.equal(MAX_IMAGE_BYTES, 5 * 1024 * 1024);

  const vision = require('../src/main/vision-content.js');
  assert.deepEqual(
    Object.keys(vision).sort(),
    ['MAX_IMAGES', 'MAX_IMAGE_BYTES', 'SUPPORTED_IMAGE_MIMES', 'buildImageParts', 'toDataUrl']
  );
}

function testToDataUrl() {
  assert.equal(toDataUrl(TINY_PNG_BASE64, 'image/png'), `data:image/png;base64,${TINY_PNG_BASE64}`);
  for (const mime of SUPPORTED_IMAGE_MIMES) {
    assert.equal(toDataUrl('QUFB', mime), `data:${mime};base64,QUFB`);
  }

  assert.throws(() => toDataUrl('QUFB', 'image/bmp'), /mime/i);
  assert.throws(() => toDataUrl('QUFB', 'image/svg+xml'), /mime/i);
  assert.throws(() => toDataUrl('QUFB', 'text/plain'), /mime/i);
  assert.throws(() => toDataUrl('QUFB', ''), /mime/i);
  assert.throws(() => toDataUrl('QUFB', null), /mime/i);
  assert.throws(() => toDataUrl('QUFB', undefined), /mime/i);
}

function testBuildImagePartsValidEntries() {
  const pngUrl = toDataUrl(TINY_PNG_BASE64, 'image/png');

  const dataUrlParts = buildImageParts([{ dataUrl: pngUrl }]);
  assert.deepEqual(dataUrlParts, [{ type: 'image_url', image_url: { url: pngUrl } }]);

  const base64Parts = buildImageParts([{ base64: TINY_PNG_BASE64, mime: 'image/png' }]);
  assert.deepEqual(base64Parts, [{ type: 'image_url', image_url: { url: pngUrl } }]);

  const mixed = buildImageParts([
    { base64: TINY_PNG_BASE64, mime: 'image/jpeg' },
    { dataUrl: `data:image/gif;base64,QUFB` }
  ]);
  assert.equal(mixed.length, 2);
  assert.equal(mixed[0].type, 'image_url');
  assert.equal(mixed[0].image_url.url, `data:image/jpeg;base64,${TINY_PNG_BASE64}`);
  assert.equal(mixed[1].image_url.url, 'data:image/gif;base64,QUFB');
}

function testBuildImagePartsSkipsInvalidEntries() {
  const pngUrl = toDataUrl(TINY_PNG_BASE64, 'image/png');
  const oversized = 'A'.repeat(MAX_IMAGE_BYTES + 1);
  const atLimit = 'B'.repeat(MAX_IMAGE_BYTES); // "bigger" than the limit is skipped; at-limit passes.

  // Bad mimes, in both entry shapes.
  assert.deepEqual(buildImageParts([{ dataUrl: 'data:image/bmp;base64,QUFB' }]), []);
  assert.deepEqual(buildImageParts([{ dataUrl: 'data:image/svg+xml;base64,QUFB' }]), []);
  assert.deepEqual(buildImageParts([{ base64: 'QUFB', mime: 'image/tiff' }]), []);
  assert.deepEqual(buildImageParts([{ base64: 'QUFB', mime: null }]), []);

  // Non-dataUrl junk and malformed entries.
  const junk = [
    { dataUrl: 'http://example.com/pic.png' },
    { dataUrl: 'not a data url' },
    { dataUrl: 'data:image/png;base64,' },
    { dataUrl: 12345 },
    { dataUrl: null },
    { base64: '', mime: 'image/png' },
    {},
    null,
    undefined,
    'plain-string',
    42
  ];
  assert.deepEqual(buildImageParts(junk), []);

  // Oversized base64 payload (over 5MB of base64) is skipped.
  assert.deepEqual(buildImageParts([{ dataUrl: `data:image/png;base64,${oversized}` }]), []);
  assert.deepEqual(buildImageParts([{ base64: oversized, mime: 'image/png' }]), []);

  // At-the-limit payload is kept.
  assert.equal(buildImageParts([{ dataUrl: `data:image/png;base64,${atLimit}` }]).length, 1);

  // Mixed valid/invalid: invalid entries are dropped, valid order preserved.
  const mixed = buildImageParts([
    { dataUrl: pngUrl },
    { dataUrl: 'data:image/bmp;base64,QUFB' },
    { base64: 'QUFB', mime: 'image/webp' },
    { dataUrl: 'junk' },
    { dataUrl: `data:image/png;base64,${oversized}` }
  ]);
  assert.deepEqual(mixed, [
    { type: 'image_url', image_url: { url: pngUrl } },
    { type: 'image_url', image_url: { url: 'data:image/webp;base64,QUFB' } }
  ]);
}

function testBuildImagePartsCapsCount() {
  const urls = SUPPORTED_IMAGE_MIMES.concat(SUPPORTED_IMAGE_MIMES).map(
    (mime) => `data:${mime};base64,QUFB`
  );
  const parts = buildImageParts(urls.map((dataUrl) => ({ dataUrl })));
  assert.equal(parts.length, MAX_IMAGES, 'more than 4 images must be trimmed to 4');
  assert.deepEqual(
    parts.map((part) => part.image_url.url),
    urls.slice(0, MAX_IMAGES),
    'the first four valid images are kept in order'
  );

  // Invalid entries do not consume slots: 4 valid survive around junk.
  const withJunk = buildImageParts([
    { dataUrl: 'data:image/bmp;base64,QUFB' },
    { dataUrl: urls[0] },
    { dataUrl: 'junk' },
    { dataUrl: urls[1] },
    { dataUrl: urls[2] },
    { dataUrl: urls[3] },
    { dataUrl: urls[4] } // fifth valid image: skipped
  ]);
  assert.equal(withJunk.length, MAX_IMAGES);
  assert.deepEqual(
    withJunk.map((part) => part.image_url.url),
    urls.slice(0, MAX_IMAGES)
  );
}

function testBuildImagePartsNeverThrows() {
  assert.deepEqual(buildImageParts(null), []);
  assert.deepEqual(buildImageParts(undefined), []);
  assert.deepEqual(buildImageParts('image.png'), []);
  assert.deepEqual(buildImageParts({ dataUrl: 'data:image/png;base64,QUFB' }), []);
  assert.deepEqual(buildImageParts([]), []);
}

function testCaptureModuleLoadsUnderPlainNode() {
  // capture.js must be requirable under plain node: electron is only
  // required lazily inside captureScreenshot.
  const capture = require('../src/main/capture.js');
  assert.equal(typeof capture.captureScreenshot, 'function');
  assert.deepEqual(Object.keys(capture).sort(), ['captureScreenshot']);
}

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exit(1);
});
