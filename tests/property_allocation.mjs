import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  allocationFromAmounts,
  allocationFromBuildingAmount,
  allocationFromLandAmount,
  amountsFromBuildingShare,
} from '../src/propertyAllocation.js';

assert.deepEqual(amountsFromBuildingShare(250000, 75), { buildingPrice: 187500, landPrice: 62500 });
assert.deepEqual(amountsFromBuildingShare(100000.01, 33.33), { buildingPrice: 33330, landPrice: 66670.01 });
assert.deepEqual(allocationFromAmounts(110000, 90000), {
  purchasePrice: 200000, buildingPrice: 110000, landPrice: 90000, buildingShare: 55, landShare: 45,
});
assert.deepEqual(allocationFromBuildingAmount(250000, 190000), {
  purchasePrice: 250000, buildingPrice: 190000, landPrice: 60000, buildingShare: 76, landShare: 24,
});
assert.deepEqual(allocationFromLandAmount(250000, 60000), {
  purchasePrice: 250000, buildingPrice: 190000, landPrice: 60000, buildingShare: 76, landShare: 24,
});
assert.deepEqual(allocationFromAmounts(0, 0), {
  purchasePrice: 0, buildingPrice: 0, landPrice: 0, buildingShare: 80, landShare: 20,
});
assert.equal(amountsFromBuildingShare(100, 101), null);
assert.equal(allocationFromAmounts(100, -1), null);
assert.equal(allocationFromBuildingAmount(250000, 260000), null);
assert.equal(allocationFromLandAmount(250000, 260000), null);

const [fields, currencyInput, app] = await Promise.all([
  readFile(new URL('../src/PropertyAllocationFields.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/CurrencyInput.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/Workspace.tsx', import.meta.url), 'utf8'),
]);
for (const [field, calculate] of [
  ['purchase', 'changePurchasePrice'],
  ['building', 'changeBuildingPrice'],
  ['land', 'changeLandPrice'],
  ['buildingShare', 'changeBuildingShare'],
  ['landShare', 'changeLandShare'],
]) {
  assert.ok(fields.includes(`onBlur={calculateOnBlur('${field}', ${calculate})}`), `${field} calculates on blur`);
}
assert.match(fields, /changedField\.current === field && event\.currentTarget\.validity\.valid/);
assert.match(fields, /onValueChange=\{setBuildingPrice\}/);
assert.match(fields, /onValueChange=\{setLandPrice\}/);
assert.match(currencyInput, /props\.onChange\?\.\(event\)/);
assert.match(currencyInput, /props\.onBlur\?\.\(event\)/);
assert.match(app, /flushSync\(\(\) => \(document\.activeElement as HTMLInputElement\)\.blur\(\)\)/);
assert.match(app, /formElement\.reportValidity\(\)/);

console.log('Property building and land allocation checks passed.');
