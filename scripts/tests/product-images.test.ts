import assert from 'node:assert/strict';
import { cleanProductImages, resolveProductImages } from '../../src/lib/product-images';

// 1. Null / empty / whitespace
assert.deepEqual(cleanProductImages(null), []);
assert.deepEqual(cleanProductImages(undefined), []);
assert.deepEqual(cleanProductImages([]), []);
assert.deepEqual(cleanProductImages(['', '   ']), []);

// 2. Excludes placehold.co (case-insensitive) and deduplicates preserving order
assert.deepEqual(
  cleanProductImages([
    'https://placehold.co/400x400',
    ' https://cdn.example.com/a.jpg ',
    'https://PLACEHOLD.CO/600x600',
    'https://cdn.example.com/a.jpg',
    'https://cdn.example.com/b.jpg',
  ]),
  ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg']
);

// 3. Variant own photo takes precedence over parent photo
assert.deepEqual(
  resolveProductImages(['https://cdn.example.com/variant.jpg'], ['https://cdn.example.com/parent.jpg']),
  ['https://cdn.example.com/variant.jpg']
);

// 4. Variant without own photo falls back to parent photo
assert.deepEqual(
  resolveProductImages(null, ['https://cdn.example.com/parent-1.jpg', 'https://cdn.example.com/parent-2.jpg']),
  ['https://cdn.example.com/parent-1.jpg', 'https://cdn.example.com/parent-2.jpg']
);

// 5. Variant with only placehold.co falls back to parent photo
assert.deepEqual(
  resolveProductImages(['https://placehold.co/300x300'], ['https://cdn.example.com/parent.jpg']),
  ['https://cdn.example.com/parent.jpg']
);

// 6. Both empty -> []
assert.deepEqual(resolveProductImages([], ['https://placehold.co/300x300']), []);

console.log('PRODUCT_IMAGES_TESTS_PASSED');
