'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const traffic = require('../src/traffic');

const NOW = Date.UTC(2026, 10, 28, 12);
const agent = { month_rotate: 1 };
const report = (extra = {}) => ({
  net_rx: 1000,
  net_tx: 500,
  net_epoch: 'boot-a/abc',
  uptime: 3600,
  month_rotate: 1,
  ...extra,
});
const invalid = (extra = {}) => report({
  net_valid: false,
  net_rx: 0,
  net_tx: 0,
  net_epoch: '',
  ...extra,
});

function prime() {
  const state = traffic.emptyState('agent');
  traffic.accumulate(state, agent, report(), NOW);
  return state;
}

function assertUnchanged(before, state) {
  assert.deepEqual(state, before, 'invalid report must not mutate traffic state');
}

test('legacy and valid reports keep existing accumulation semantics', () => {
  for (const netValid of [undefined, true]) {
    const state = traffic.emptyState('agent');
    const first = traffic.accumulate(state, agent, report(netValid === undefined ? {} : { net_valid: netValid }), NOW);
    assert.equal(first.used_rx, 0);
    const recovered = traffic.accumulate(state, agent, report({ net_rx: 1200, net_tx: 700 }), NOW + 60000);
    assert.equal(recovered.used_rx, 200);
    assert.equal(recovered.used_tx, 200);
  }
});

test('single invalid report preserves baseline and recovery adds only real delta', () => {
  const state = prime();
  const before = structuredClone(state);
  const out = traffic.accumulate(state, agent, invalid(), NOW + 60000);
  assert.deepEqual(out, { has_counter: true, used_rx: 0, used_tx: 0, state_changed: false });
  assertUnchanged(before, state);
  const recovered = traffic.accumulate(state, agent, report({ net_rx: 1200, net_tx: 700 }), NOW + 120000);
  assert.equal(recovered.used_rx, 200);
  assert.equal(recovered.used_tx, 200);
});

test('consecutive invalid reports preserve baseline and last timestamp', () => {
  const state = prime();
  const before = structuredClone(state);
  for (let i = 1; i <= 3; i++) {
    const out = traffic.accumulate(state, agent, invalid(), NOW + i * 60000);
    assert.equal(out.state_changed, false);
    assertUnchanged(before, state);
  }
});

test('reset-day first report cannot start a new cycle while network is invalid', () => {
  const state = prime();
  const resetAt = Date.UTC(2026, 11, 1);
  const before = structuredClone(state);
  const out = traffic.accumulate(state, agent, invalid(), resetAt);
  assert.equal(out.state_changed, false);
  assertUnchanged(before, state);
  const recovered = traffic.accumulate(state, agent, report({ net_rx: 1200, net_tx: 700 }), resetAt + 60000);
  assert.equal(state.cycle_key, '2026-12-01');
  assert.equal(recovered.used_rx, 200);
});

test('absolute cumulative mode ignores invalid zero counters', () => {
  const state = traffic.emptyState('agent');
  traffic.accumulate(state, { month_rotate: 0 }, report({ month_rotate: 0 }), NOW);
  const before = structuredClone(state);
  const out = traffic.accumulate(state, { month_rotate: 0 }, invalid({ month_rotate: 0 }), NOW + 60000);
  assert.equal(out.used_rx, 1000);
  assert.equal(out.used_tx, 500);
  assert.equal(out.state_changed, false);
  assertUnchanged(before, state);
});

test('epoch and unseen-boot handling is skipped for invalid reports', () => {
  const state = prime();
  const before = structuredClone(state);
  const out = traffic.accumulate(state, agent, invalid({
    net_epoch: 'boot-b/new',
    uptime: 1,
  }), NOW + 120000);
  assert.equal(out.state_changed, false);
  assertUnchanged(before, state);
});

test('first invalid report leaves state without a counter baseline', () => {
  const state = traffic.emptyState('agent');
  const before = structuredClone(state);
  const out = traffic.accumulate(state, agent, invalid(), NOW);
  assert.deepEqual(out, { has_counter: true, used_rx: 0, used_tx: 0, state_changed: false });
  assertUnchanged(before, state);
  assert.equal(state.last_rx, null);
  assert.equal(state.last_tx, null);
  const recovered = traffic.accumulate(state, agent, report({ net_rx: 1200, net_tx: 700 }), NOW + 60000);
  assert.equal(recovered.used_rx, 0, 'first valid report only establishes the baseline');
  assert.equal(recovered.used_tx, 0);
});

test('only strict boolean false short-circuits the pure accumulator', () => {
  for (const netValid of [undefined, null, 'false', 0]) {
    const state = traffic.emptyState('agent');
    const out = traffic.accumulate(state, agent, report({ net_valid: netValid }), NOW);
    assert.notEqual(out.state_changed, false);
    assert.equal(state.last_rx, 1000);
  }
});
