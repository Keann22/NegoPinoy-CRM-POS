import assert from 'node:assert/strict';
import {
  aliasKey,
  collectFuzzyAliasCandidateIds,
  findFuzzyAliasMatch,
  foldInWordOcrDigits,
  rankFuzzyAliasSuggestions,
  type SupplierAliasEntry,
} from '@/lib/receipt-alias-fuzzy';
import { matchLineByCode } from '@/lib/receipt-matching';
import {
  buildReceiptHintBlock,
  MAX_ALIAS_HINTS,
  MAX_HINT_BLOCK_CHARS,
  MAX_PRODUCT_HINTS,
} from '@/lib/receipt-ocr-hints';
import { suggestionAliasTrustworthy } from '@/lib/services/receipt-alias-rules';

// 1. In-word OCR digit folding
{
  assert.equal(foldInWordOcrDigits('ch0pping b'), 'chopping b');
  assert.equal(foldInWordOcrDigits('fru1t tray'), 'fruit tray');
  assert.equal(foldInWordOcrDigits('0il pot big'), 'oil pot big');
  assert.equal(foldInWordOcrDigits('puto m0lder green'), 'puto molder green');
  assert.equal(foldInWordOcrDigits('p0t lid'), 'pot lid');
  assert.equal(foldInWordOcrDigits('cl1p set'), 'clip set');
  assert.equal(foldInWordOcrDigits('sh0p bag'), 'shop bag');

  // Must NOT fold model codes, glued units, quantities, or units
  assert.equal(foldInWordOcrDigits('cy1 24'), 'cy1 24');
  assert.equal(foldInWordOcrDigits('cy1a steamer'), 'cy1a steamer');
  assert.equal(foldInWordOcrDigits('cy0a steamer'), 'cy0a steamer');
  assert.equal(foldInWordOcrDigits('cy1b 24'), 'cy1b 24');
  assert.equal(foldInWordOcrDigits('ha1a lid'), 'ha1a lid');
  assert.equal(foldInWordOcrDigits('jar1l'), 'jar1l');
  assert.equal(foldInWordOcrDigits('pot1l'), 'pot1l');
  assert.equal(foldInWordOcrDigits('cy d10 5'), 'cy d10 5');
  assert.equal(foldInWordOcrDigits('rice barrel 5kg'), 'rice barrel 5kg');
  assert.equal(foldInWordOcrDigits('spoon 1pc'), 'spoon 1pc');
  assert.equal(foldInWordOcrDigits('ha 130 37cm'), 'ha 130 37cm');
  assert.equal(foldInWordOcrDigits('item 100'), 'item 100');
}

// 2. findFuzzyAliasMatch — positive OCR typo & confusion cases
{
  const aliases: SupplierAliasEntry[] = [
    { textKey: 'chopping b', productId: 'prod-chopping' },
    { textKey: 'ss ladle 3pc', productId: 'prod-ladle' },
    { textKey: 'oil pot', productId: 'prod-oil-pot' },
    { textKey: 'oil pot big', productId: 'prod-oil-pot-big' },
    { textKey: 'fruit tray', productId: 'prod-fruit-tray' },
    { textKey: 'flower fruit tray', productId: 'prod-flower-fruit' },
    { textKey: 'puto molder green', productId: 'prod-puto-green' },
    { textKey: 'non stick pan', productId: 'prod-nonstick' },
  ];

  const m1 = findFuzzyAliasMatch(aliasKey('chopping 8'), aliases);
  assert.equal(m1, null); // "8" is a number: never folded or auto-matched

  const m2 = findFuzzyAliasMatch(aliasKey('ss ladie 3pc'), aliases);
  assert.equal(m2?.productId, 'prod-ladle');

  const m3 = findFuzzyAliasMatch(aliasKey('ss iadle 3pc'), aliases);
  assert.equal(m3?.productId, 'prod-ladle');

  const m4 = findFuzzyAliasMatch(aliasKey('0il pot big'), aliases);
  assert.equal(m4?.productId, 'prod-oil-pot-big');

  const m5 = findFuzzyAliasMatch(aliasKey('fru1t tray'), aliases);
  assert.equal(m5?.productId, 'prod-fruit-tray');

  const m6 = findFuzzyAliasMatch(aliasKey('puto m0lder green'), aliases);
  assert.equal(m6?.productId, 'prod-puto-green');

  const m7 = findFuzzyAliasMatch(aliasKey('fl0wer frvit tray'), aliases);
  assert.equal(m7?.productId, 'prod-flower-fruit');

  const m8 = findFuzzyAliasMatch(aliasKey('nonstick pan'), aliases);
  assert.equal(m8?.productId, 'prod-nonstick');

  // rn -> m, cl -> d, c/e and a word cut short by one letter are misreads too
  assert.equal(
    findFuzzyAliasMatch(aliasKey('cornb set 12pc'), [{ textKey: 'comb set 12pc', productId: 'prod-comb' }])?.productId,
    'prod-comb',
  );
  assert.equal(
    findFuzzyAliasMatch(aliasKey('rice cooker 1l'), [{ textKey: 'rice cooksr 1l', productId: 'prod-rc' }]),
    null, // s/e is not a look-alike
  );
  assert.equal(
    findFuzzyAliasMatch(aliasKey('rice cookcr 1l'), [{ textKey: 'rice cooker 1l', productId: 'prod-rc' }])?.productId,
    'prod-rc',
  );
  assert.equal(
    findFuzzyAliasMatch(aliasKey('chopping boar'), [{ textKey: 'chopping board', productId: 'prod-chop' }])?.productId,
    'prod-chop',
  );

  // Other letter typos are only suggested to staff, never auto-recorded
  assert.equal(findFuzzyAliasMatch(aliasKey('choppinc b'), aliases), null);
  assert.equal(findFuzzyAliasMatch(aliasKey('oil pat'), aliases), null);
  assert.equal(findFuzzyAliasMatch(aliasKey('flawer fruit trsy'), aliases), null);
  assert.equal(rankFuzzyAliasSuggestions(aliasKey('choppinc b'), aliases)[0]?.productId, 'prod-chopping');
  assert.equal(rankFuzzyAliasSuggestions(aliasKey('oil pat'), aliases)[0]?.productId, 'prod-oil-pot');

  // Multiple aliases pointing to the SAME product must not trigger ambiguity guard
  const multiSame: SupplierAliasEntry[] = [
    { textKey: 'chopping board', productId: 'prod-chop' },
    { textKey: 'chopping boards', productId: 'prod-chop' },
  ];
  const mSame = findFuzzyAliasMatch(aliasKey('chopping boar'), multiSame);
  assert.equal(mSame?.productId, 'prod-chop');
}

// 3. findFuzzyAliasMatch — strict safety rejections
{
  const aliases: SupplierAliasEntry[] = [
    { textKey: 'cy d10 5', productId: 'prod-cy5' },
    { textKey: 'wok 30cm', productId: 'prod-wok30' },
    { textKey: 'ha 130 37cm', productId: 'prod-ha37' },
    { textKey: 'rice barrel 5kg', productId: 'prod-rice5' },
    { textKey: 'oil pot big', productId: 'prod-oil-big' },
    { textKey: 'green puto molder', productId: 'prod-puto-green' },
    { textKey: 'oil pot', productId: 'prod-oil-plain' },
    { textKey: 'chopping b', productId: 'prod-chop-b' },
    { textKey: 'a 12345', productId: 'prod-a12345' },
    { textKey: 'cup 1', productId: 'prod-cup1' },
    { textKey: 'pan s', productId: 'prod-pans' },
  ];

  // Different numbers / sizes / codes
  assert.equal(findFuzzyAliasMatch(aliasKey('cy d10 6'), aliases), null);
  assert.equal(findFuzzyAliasMatch(aliasKey('wok 32cm'), aliases), null);
  assert.equal(findFuzzyAliasMatch(aliasKey('ha 130 39cm'), aliases), null);
  assert.equal(findFuzzyAliasMatch(aliasKey('rice barrel 15kg'), aliases), null);

  // Different color / size hint words
  assert.equal(findFuzzyAliasMatch(aliasKey('oil pot sml'), aliases), null);
  assert.equal(findFuzzyAliasMatch(aliasKey('pink puto molder'), aliases), null);
  assert.equal(findFuzzyAliasMatch(aliasKey('chopping d'), aliases), null);
  assert.equal(
    findFuzzyAliasMatch(aliasKey('storage box 50l org'), [{ textKey: 'storage box 50l prp', productId: 'prod-prp' }]),
    null,
  );
  // Adding a hint word ("big") to a plain alias ("oil pot") must not match the plain alias if "oil pot big" wasn't there
  assert.equal(
    findFuzzyAliasMatch(aliasKey('oil pot small'), [{ textKey: 'oil pot', productId: 'prod-oil-plain' }]),
    null,
  );

  // Whole-word substitution of a short distinguishing noun/code inside a longer phrase must be rejected
  assert.equal(
    findFuzzyAliasMatch(aliasKey('stainless steel wok 32cm'), [
      { textKey: 'stainless steel lid 32cm', productId: 'prod-lid32' },
    ]),
    null,
  );
  assert.equal(
    findFuzzyAliasMatch(aliasKey('stainless pot 28cm'), [
      { textKey: 'stainless pan 28cm', productId: 'prod-pan28' },
    ]),
    null,
  );
  assert.equal(
    findFuzzyAliasMatch(aliasKey('ceramic soup bowl 12cm dog'), [
      { textKey: 'ceramic soup bowl 12cm cat', productId: 'prod-cat' },
    ]),
    null,
  );
  assert.equal(
    findFuzzyAliasMatch(aliasKey('cy1a steamer'), [{ textKey: 'cy0a steamer', productId: 'prod-cy0a' }]),
    null,
  );
  assert.equal(
    findFuzzyAliasMatch(aliasKey('chopping board lid'), [{ textKey: 'chopping board', productId: 'prod-chop' }]),
    null,
  );

  // Short model codes (< 5 alpha chars)
  assert.equal(findFuzzyAliasMatch(aliasKey('cy b10 5'), aliases), null);
  assert.equal(findFuzzyAliasMatch(aliasKey('b 12345'), aliases), null);

  // Too short (< 6 compact chars)
  assert.equal(findFuzzyAliasMatch(aliasKey('cap 1'), aliases), null);
  assert.equal(findFuzzyAliasMatch(aliasKey('pot s'), aliases), null);

  // One letter apart but a different product (audit 2026-12-17): never auto-recorded
  const lookAlikes: [string, string][] = [
    ['electric pan 16', 'electric fan 16'],
    ['mug 350ml', 'jug 350ml'],
    ['cap holder', 'cup holder'],
    ['baking tin', 'baking pin'],
    ['salt shaker', 'malt shaker'],
    ['pot cover 24', 'pod cover 24'],
    ['glass lid 28', 'glass lad 28'],
    ['bowl set 6pc', 'bowk set 6pc'],
    // Live aliases of one supplier: CYX = strainer, CYG = glass cover
    ['cyx 1 28cm', 'cyg 1 28cm'],
    ['cyg 2 30cm', 'cyx 2 30cm'],
    // Live aliases: "3in1 pillow" = P9 variant, "3in1 pillows" = main product
    ['3in1 pillows', '3in1 pillow'],
    ['3in1 pillow', '3in1 pillows'],
  ];
  for (const [line, alias] of lookAlikes) {
    assert.equal(
      findFuzzyAliasMatch(aliasKey(line), [{ textKey: alias, productId: 'prod-other' }]),
      null,
      `"${line}" must not auto-match "${alias}"`,
    );
  }

  // A misread match is refused when another product's alias is about as close
  assert.equal(
    findFuzzyAliasMatch(aliasKey('cyx 1 32cn'), [
      { textKey: 'cyx 1 32cm', productId: 'prod-strainer' },
      { textKey: 'cyg 1 32cm', productId: 'prod-cover' },
    ]),
    null,
  );

  // Ambiguity guard: two different products within bestDist + 1
  const ambiguous: SupplierAliasEntry[] = [
    { textKey: 'chopping board', productId: 'prod-1' },
    { textKey: 'chopping boards', productId: 'prod-2' },
  ];
  assert.equal(findFuzzyAliasMatch(aliasKey('chopping boar'), ambiguous), null);

  // isAllowed callback skips untrustworthy multi-variant alias and can fall back to another
  const multiVariantAliases: SupplierAliasEntry[] = [
    { textKey: 'fruit tray', productId: 'prod-green-variant' },
    { textKey: 'fruit tray', productId: 'prod-parent' },
  ];
  const allowedOnly = findFuzzyAliasMatch(
    aliasKey('fru1t tray'),
    multiVariantAliases,
    (pid) => pid !== 'prod-green-variant',
  );
  assert.equal(allowedOnly?.productId, 'prod-parent');

  const collected = collectFuzzyAliasCandidateIds(['fru1t tray'], multiVariantAliases);
  assert.equal(collected.includes('prod-green-variant'), true);
  assert.equal(collected.includes('prod-parent'), true);
}

// 4. rankFuzzyAliasSuggestions & suggestionAliasTrustworthy — staff suggestion ranking
{
  const aliases: SupplierAliasEntry[] = [
    { textKey: 'puto molder green', productId: 'prod-puto-green' },
    { textKey: 'oil pot big', productId: 'prod-oil-big' },
    { textKey: 'wok 30cm', productId: 'prod-wok30' },
  ];

  // Typo inside color word ("greem" -> "green") IS suggested for staff to confirm, even for multi-variant products
  const multiVariant = new Map([
    ['prod-puto-green', { variantName: 'Green', hasSiblings: true }],
    ['prod-oil-big', { variantName: 'Big', hasSiblings: true }],
    ['prod-fruit-s', { variantName: 'S', hasSiblings: true }],
  ]);
  const colorTypo = rankFuzzyAliasSuggestions(aliasKey('puto molder greem'), aliases, {
    isAllowed: (pid) => suggestionAliasTrustworthy('puto molder greem', 'puto molder green', pid, multiVariant),
  });
  assert.equal(colorTypo.length, 1);
  assert.equal(colorTypo[0].productId, 'prod-puto-green');

  // Untrustworthy saved alias ("fruit tray" -> Green) or plain line against size/variant alias is rejected
  assert.equal(
    suggestionAliasTrustworthy('fruit tray', 'fruit tray', 'prod-puto-green', multiVariant),
    false,
  );
  assert.equal(
    suggestionAliasTrustworthy('fruit tray', 'fruit tray s', 'prod-fruit-s', multiVariant),
    false,
  );
  assert.equal(
    suggestionAliasTrustworthy('oil pot', 'oil pot big', 'prod-oil-big', multiVariant),
    false,
  );

  // Conflicting size/color hint word is still blocked
  assert.deepEqual(rankFuzzyAliasSuggestions(aliasKey('oil pot small'), aliases), []);
  // Different size number is still blocked
  assert.deepEqual(rankFuzzyAliasSuggestions(aliasKey('wok 32cm'), aliases), []);
}

// 5. matchLineByCode — exact supplier code matches regardless of fuzzy description similarity
{
  const codeMatch = matchLineByCode(
    { rawText: '1 x stainless pot 28cm (SS-28T)', qty: 1, unitCost: 120, code: 'SS-28T', description: 'stainless pot 28cm' },
    [
      { productId: 'prod-pan', productName: 'Stainless Pan 28cm', sku: 'PRD-111111-111', existingCode: 'SS-28N' },
      { productId: 'prod-pot', productName: 'Stainless Pot 28cm', sku: 'PRD-222222-222', existingCode: 'SS-28T' },
    ],
  );
  assert.equal(codeMatch?.productId, 'prod-pot');
  assert.equal(codeMatch?.matchedBy, 'code');
  assert.equal(codeMatch?.confidence, 1);
}

// 6. buildReceiptHintBlock — formatting, sanitization, prioritization, and caps
{
  assert.equal(buildReceiptHintBlock(undefined), '');
  assert.equal(buildReceiptHintBlock({ aliases: [], products: [] }), '');
  assert.equal(buildReceiptHintBlock({ aliases: ['a'], products: [] }), '');

  const block = buildReceiptHintBlock({
    aliases: ['chopping b', 'CHOPPING B', 'ss ladle\n\t3pc'],
    products: [
      { code: null, sku: 'PRD-123456-789', name: 'Uncoded Bowl' },
      { code: null, sku: 'CUSTOM-SKU-9', name: 'Custom Coded Pan' },
      { code: 'CY-D10-5', sku: 'PRD-999999-111', name: 'Canyi Casserole 5' },
      { code: 'HA-130', name: 'HA-130 Steamer' },
      { code: 'cy-d10-5', name: 'Canyi Casserole 5' }, // case-insensitive dup
    ],
  });
  assert.equal(block.includes('REFERENCE VOCABULARY FOR THIS SUPPLIER'), true);
  assert.equal(block.includes('Never add or invent items'), true);
  assert.equal(block.includes('PRD-123456-789'), false);
  assert.equal(block.includes('Known receipt shorthand: chopping b; ss ladle 3pc'), true);
  // Supplier codes first, then custom SKU, then uncoded name; code not repeated if already in name
  assert.equal(
    block.includes(
      'Known supplier codes & items: CY-D10-5 (Canyi Casserole 5); HA-130 Steamer; CUSTOM-SKU-9 (Custom Coded Pan); Uncoded Bowl',
    ),
    true,
  );

  // Enforce MAX_ALIAS_HINTS, MAX_PRODUCT_HINTS, and MAX_HINT_BLOCK_CHARS without starving products
  const manyAliases = Array.from({ length: MAX_ALIAS_HINTS + 30 }, (_, i) => `very long supplier shorthand alias entry number ${i}`);
  const manyProducts = Array.from({ length: MAX_PRODUCT_HINTS + 30 }, (_, i) => ({
    code: `CD-${i}`,
    name: `Supplier Product Name Number ${i}`,
  }));
  const capped = buildReceiptHintBlock({ aliases: manyAliases, products: manyProducts });
  assert.equal(capped.length <= MAX_HINT_BLOCK_CHARS, true);
  assert.equal(capped.includes('Known supplier codes & items:'), true);
  assert.equal(capped.endsWith(';'), false);
}

console.log('receipt-learning.test.ts: all assertions passed');
