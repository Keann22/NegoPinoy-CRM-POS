import assert from 'node:assert/strict';
import { inspectPaymentReceiver } from '../../src/lib/services/payments/official-accounts';
import { isOwnPhoneNumberRef } from '../../src/lib/services/payments/payment-ref-utils';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

check('GCash full 0917 186 9554 matches GCash ·9554', () => {
  const r = inspectPaymentReceiver('Successfully Sent PHP 1,500.00 To 0917 186 9554 Ref No. 9047123456789', 'GCash');
  assert.equal(r.status, 'matched');
  assert.equal(r.matchedAccount, 'GCash ·9554');
});

check('GCash masked •••• 2128 matches GCash ·2128', () => {
  const r = inspectPaymentReceiver('GCash Express Send To •••• 2128 Ref No. 9047123456789', 'GCash');
  assert.equal(r.status, 'matched');
  assert.equal(r.matchedAccount, 'GCash ·2128');
});

check('Maya 0923 290 2128 matches Maya ·2128', () => {
  const r = inspectPaymentReceiver('Maya Send Money To +63 923 290 2128 Reference 12345678', 'Maya');
  assert.equal(r.status, 'matched');
  assert.equal(r.matchedAccount, 'Maya ·2128');
});

check('Maya to 0917 186 9554 is REJECTED (Maya is ONLY 0923 290 2128)', () => {
  const r = inspectPaymentReceiver('PayMaya Transfer Sent To 0917 186 9554 Ref 12345678', 'Maya');
  assert.equal(r.status, 'wrong_account');
  assert.deepEqual(r.others, ['09171869554']);
});

check('BPI 3905842246 matches BPI ·2246', () => {
  const r = inspectPaymentReceiver('BPI Online Transfer To Account 3905 8422 46 Amount PHP 2,500.00', 'Bank Transfer');
  assert.equal(r.status, 'matched');
  assert.equal(r.matchedAccount, 'BPI ·2246');
});

check('BPI masked •••• 2246 matches BPI ·2246', () => {
  const r = inspectPaymentReceiver('InstaPay to BPI Account ****2246 PHP 1,000.00', 'Bank Transfer');
  assert.equal(r.status, 'matched');
  assert.equal(r.matchedAccount, 'BPI ·2246');
});

check('BDO 012900000463 matches BDO ·0463', () => {
  const r = inspectPaymentReceiver('BDO Pay Transfer To Account No. 0129 0000 0463 PHP 5,000.00', 'Bank Transfer');
  assert.equal(r.status, 'matched');
  assert.equal(r.matchedAccount, 'BDO ·0463');
});

check('BDO masked •••• 0463 matches BDO ·0463', () => {
  const r = inspectPaymentReceiver('BDO Unibank Transfer To ****0463 PHP 3,200.00', 'Bank Transfer');
  assert.equal(r.status, 'matched');
  assert.equal(r.matchedAccount, 'BDO ·0463');
});

check('Cross-channel GCash-to-BPI 3905842246 matches BPI ·2246 (no false flag)', () => {
  const r = inspectPaymentReceiver('GCash Bank Transfer InstaPay To BPI Account 3905842246 Ref No. 9047998877665', 'GCash');
  assert.equal(r.status, 'matched');
  assert.equal(r.matchedAccount, 'BPI ·2246');
});

check('Wrong mobile number flags wrong_account', () => {
  const r = inspectPaymentReceiver('GCash Express Send To 0999 888 7777 Amount PHP 500.00', 'GCash');
  assert.equal(r.status, 'wrong_account');
  assert.deepEqual(r.others, ['09998887777']);
});

check('Wrong bank account number flags wrong_account', () => {
  const r = inspectPaymentReceiver('BDO Transfer To Account No. 009911223344 Amount PHP 2,000.00', 'Bank Transfer');
  assert.equal(r.status, 'wrong_account');
  assert.deepEqual(r.others, ['009911223344']);
});

check('Blurry/cropped receipt with no receiver digits flags receiver_not_shown', () => {
  const r = inspectPaymentReceiver('Successfully Sent PHP 850.00 Ref No. 9047112233445', 'GCash');
  assert.equal(r.status, 'receiver_not_shown');
  assert.equal(r.looksLikeDigitalReceipt, true);
});

check('isOwnPhoneNumberRef rejects BPI and BDO account numbers as reference_number', () => {
  assert.equal(isOwnPhoneNumberRef('3905842246'), true);
  assert.equal(isOwnPhoneNumberRef('012900000463'), true);
  assert.equal(isOwnPhoneNumberRef('9047123456789'), false);
});

console.log(`\nAll ${passed} receiver verification tests passed.`);
