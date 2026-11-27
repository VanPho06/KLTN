import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  isDiagnosticItemResolved
} from './diagnostic-result-completion.policy.js';

const released = {
  status: 'RELEASED',
  versionNumber: 2,
  criticalFlag: false,
  doctorAcknowledgedAt: null
};

test('Chưa có kết quả thì chưa hoàn thành', () => {
  assert.equal(
    isDiagnosticItemResolved(null),
    false
  );
});

test('Kết quả thông thường đã công bố', () => {
  assert.equal(
    isDiagnosticItemResolved(released),
    true
  );
});

test('Kết quả chưa công bố', () => {
  assert.equal(
    isDiagnosticItemResolved({
      ...released,
      status: 'FINALIZED'
    }),
    false
  );
});

test('Critical result chưa được xác nhận', () => {
  assert.equal(
    isDiagnosticItemResolved({
      ...released,
      criticalFlag: true
    }),
    false
  );
});

test('Critical result đã được xác nhận', () => {
  assert.equal(
    isDiagnosticItemResolved({
      ...released,
      criticalFlag: true,
      doctorAcknowledgedAt: '2026-11-27T10:00:00.000Z'
    }),
    true
  );
});