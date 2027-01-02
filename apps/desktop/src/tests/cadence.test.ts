import assert from 'node:assert/strict';
import test from 'node:test';
import { localDay } from '../cadence.ts';
test('本机日期覆盖跨年和闰日，不使用 UTC 替代本机日历', () => {
  assert.equal(localDay(new Date(2027, 0, 1, 0, 1)), '2027-01-01');
  assert.equal(localDay(new Date(2024, 1, 29, 23, 59)), '2024-02-29');
});