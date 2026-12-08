import assert from 'node:assert/strict';
import {
  findSuspiciousProductStockEntries,
  productStockWarningSignature,
} from '../../src/lib/product-stock-guard';

// 1. Price typed into stock (4200 with price 4200) -> flagged as price match
{
  const warnings = findSuspiciousProductStockEntries([
    { label: 'TiXX Air cooler - 55L', stock: 4200, sellingPrice: 4200 },
  ]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].reason, /matches the selling price/);
}

// 2. High stock with ₱0 selling price (1250 with price 0) -> flagged
{
  const warnings = findSuspiciousProductStockEntries([
    { label: 'Transparent rain cover cloth - 5*5M', stock: 1250, sellingPrice: 0 },
  ]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].reason, /while selling price is ₱0/);
}

// 3. Price typed into stock (460 with price 460) -> flagged as price match
{
  const warnings = findSuspiciousProductStockEntries([
    { label: 'S-ITEM - S7', stock: 460, sellingPrice: 460 },
  ]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].reason, /matches the selling price/);
}

// 4. High stock >= 50 with different price (222 with price 175) -> flagged as high quantity
{
  const warnings = findSuspiciousProductStockEntries([
    { label: 'Sus304 oil pot', stock: 222, sellingPrice: 175 },
  ]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].reason, /high quantity/);
}

// 5. Normal quantities -> 0 warnings
{
  const warnings = findSuspiciousProductStockEntries([
    { label: 'Zero', stock: 0, sellingPrice: 0 },
    { label: 'Ten', stock: 10, sellingPrice: 460 },
    { label: 'FortyNine', stock: 49, sellingPrice: 150 },
  ]);
  assert.equal(warnings.length, 0);
}

// 6. Small price match >= 10 (15 with price 15) -> flagged
{
  const warnings = findSuspiciousProductStockEntries([
    { label: 'Small item', stock: 15, sellingPrice: 15 },
  ]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].reason, /matches the selling price/);
}

// 7. Tiny price match < 10 (5 with price 5) -> NOT flagged
{
  const warnings = findSuspiciousProductStockEntries([
    { label: 'Tiny item', stock: 5, sellingPrice: 5 },
  ]);
  assert.equal(warnings.length, 0);
}

// 8. Signature stability and sensitivity to value changes
{
  const w1 = findSuspiciousProductStockEntries([
    { label: 'Item A', stock: 100, sellingPrice: 100 },
  ]);
  const w2 = findSuspiciousProductStockEntries([
    { label: 'Item A', stock: 100, sellingPrice: 100 },
  ]);
  const w3 = findSuspiciousProductStockEntries([
    { label: 'Item A', stock: 101, sellingPrice: 100 },
  ]);
  assert.equal(productStockWarningSignature(w1), productStockWarningSignature(w2));
  assert.notEqual(productStockWarningSignature(w1), productStockWarningSignature(w3));
}

console.log('PRODUCT_STOCK_GUARD_TESTS_PASSED');
