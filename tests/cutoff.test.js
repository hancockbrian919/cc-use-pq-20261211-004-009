import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ledger } from '../station/ledger.js';
import { operator, refuses } from './workflow.js';

const T = {
  open: '2026-12-11T01:00:00.000Z',
  scanned: '2026-12-11T01:05:00.000Z',
  screening: '2026-12-11T01:30:00.000Z',
  inside: '2026-12-11T01:20:00.000Z',
  outside: '2026-12-11T01:40:00.000Z',
  handoff: '2026-12-11T03:00:00.000Z'
};

function station(start = T.open) {
  let now = start;
  const ledger = new Ledger(':memory:', () => new Date(now));
  const at = stamp => { now = stamp; };
  return { ledger, at, ...operator(ledger) };
}

function gate(ledger, screening, handoff = T.handoff, flight = 'ZX-610') {
  return ledger.execute({
    request: 'GATE-' + Math.random().toString(16).slice(2, 8).toUpperCase(),
    parcel: flight, version: 0, role: 'ramp', action: 'cutoff',
    data: { screeningCutoff: screening, handoffCutoff: handoff, flight }
  });
}

function admit(world, id, completion, backfill = completion < T.outside) {
  const { box, scan, submit, at } = world;
  at(T.open);
  box(id);
  at(T.scanned);
  scan(id, 2100);
  at(backfill ? T.outside : completion);
  const timing = backfill
    ? { completedAt: completion, supplementReason: '纸面签单集中录入' }
    : {};
  for (const line of ['LIST-1', 'LIST-2']) {
    submit(id, 'decide', { id: line, outcome: 'pass', reason: '清单核对 ' + line, ...timing });
  }
  submit(id, 'inspect', { method: 'xray', outcome: 'pass', reason: '通道判图', ...timing });
  return timing;
}

test('flights with cutoffs reject clearance completed after screening, timely boxes still load', context => {
  const world = station();
  context.after(() => world.ledger.close());
  gate(world.ledger, T.screening);
  gate(world.ledger, '2026-12-11T05:00:00Z', '2026-12-11T06:00:00Z', 'ZX-612');

  admit(world, 'BOX-ONTIME', T.inside, false);
  world.at(T.inside);
  const timely = world.reserve('BOX-ONTIME');
  assert.equal(timely.parcel.waiting, 'allocated');
  assert.equal(world.ledger.detail('BOX-ONTIME').allocation.screeningAdmission, 'on-time');

  admit(world, 'BOX-LATE', T.outside, false);
  refuses(() => world.reserve('BOX-LATE'), 'SCREENING_CUTOFF_MISSED',
    { screeningCutoff: T.screening });
  world.at(T.outside);
  const retry = world.reserve('BOX-LATE', 'ZX-612');
  assert.equal(retry.parcel.waiting, 'allocated');
  assert.equal(retry.parcel.screeningAdmission, 'on-time');
});

test('backfilled clearance is admitted as supplement and rejected when finished after cutoff', context => {
  const world = station();
  context.after(() => world.ledger.close());
  gate(world.ledger, T.screening);
  admit(world, 'BOX-BACKFILL', T.inside);
  world.at(T.outside);
  const allocated = world.reserve('BOX-BACKFILL');
  assert.equal(allocated.parcel.screeningAdmission, 'supplemented');
  const detail = world.ledger.detail('BOX-BACKFILL');
  assert.equal(detail.allocation.screeningAdmission, 'supplemented');
  assert.equal(detail.decisions['LIST-1'].completedAt, T.inside);
  assert.equal(detail.decisions['LIST-1'].supplement.reason, '纸面签单集中录入');
  world.at(T.handoff);
  refuses(() => world.handOver('BOX-BACKFILL', 'RCPT-FILL'), 'HANDOFF_CUTOFF_MISSED',
    { handoffCutoff: T.handoff });
});

test('dispatch before pallet cutoff freezes admission basis into the receipt', context => {
  const world = station();
  context.after(() => world.ledger.close());
  gate(world.ledger, T.screening);
  admit(world, 'BOX-HANDOFF', T.inside);
  world.at(T.outside);
  world.reserve('BOX-HANDOFF');
  world.at('2026-12-11T02:00:00Z');
  world.handOver('BOX-HANDOFF', 'RCPT-HANDOFF');
  const receipt = world.ledger.receipt('RCPT-HANDOFF');
  assert.equal(receipt.screeningAdmission, 'supplemented');
  assert.equal(receipt.cutoff.screening, T.screening);
  assert.equal(receipt.lines[0].completedAt, T.inside);
  assert.equal(receipt.inspection.completedAt, T.inside);
  assert.equal(world.ledger.manifest('ZX-610').records[0].screeningAdmission, 'supplemented');
});

test('checkpoint view shows what was recorded by the cutoff, latest adds later backfills', context => {
  const world = station();
  context.after(() => world.ledger.close());
  gate(world.ledger, T.screening);
  admit(world, 'BOX-SNAP', T.inside);
  world.at(T.outside);
  world.reserve('BOX-SNAP');
  const before = world.ledger.screen('ZX-610', { view: 'checkpoint' });
  assert.equal(before.view, 'checkpoint');
  assert.equal(before.screeningCutoff, T.screening);
  assert.equal(before.page[0].state, 'pending');
  assert.deepEqual(before.page[0].lines.map(line => line.entered), [false, false, false]);
  assert.deepEqual(before.totals, { admitted: 0, pending: 1, late: 0 });
  // The same cutoff replayed after the reservation never absorbs the backfilled entry.
  const again = world.ledger.screen('ZX-610', { view: 'checkpoint' });
  assert.deepEqual(again.page[0].lines.map(line => line.entered), [false, false, false]);
  assert.deepEqual(again.totals, before.totals);
  const latest = world.ledger.screen('ZX-610', { view: 'latest' });
  assert.equal(latest.page[0].state, 'admitted');
  assert.equal(latest.page[0].screeningAdmission, 'supplemented');
  assert.deepEqual(latest.totals, { admitted: 1, pending: 0, late: 0 });
});

test('entries recorded before the cutoff are admitted in both views and stay pinned', context => {
  const world = station();
  context.after(() => world.ledger.close());
  gate(world.ledger, T.screening);
  admit(world, 'BOX-ONCE', T.inside, false);
  world.at(T.inside);
  world.reserve('BOX-ONCE');
  const first = world.ledger.screen('ZX-610', { view: 'checkpoint' });
  assert.deepEqual(first.totals, { admitted: 1, pending: 0, late: 0 });
  assert.deepEqual(first.page[0].lines.map(line => line.entered), [true, true, true]);
  const latest = world.ledger.screen('ZX-610', { view: 'latest' });
  assert.equal(latest.page[0].state, 'admitted');
  assert.equal(latest.page[0].screeningAdmission, 'on-time');
  assert.deepEqual(latest.totals, first.totals);
});

test('screen pagination keeps the selected cutoff and rejects a drifting cursor', context => {
  const world = station();
  context.after(() => world.ledger.close());
  gate(world.ledger, T.screening);
  for (const id of ['BOX-P1', 'BOX-P2', 'BOX-P3']) {
    admit(world, id, T.inside);
    world.reserve(id);
  }
  const first = world.ledger.screen('ZX-610', { view: 'latest', limit: 2 });
  assert.deepEqual(first.page.map(row => row.parcel), ['BOX-P1', 'BOX-P2']);
  assert.equal(first.next, 'BOX-P2');
  const second = world.ledger.screen('ZX-610', {
    view: 'latest', limit: 2, after: first.next, cutoff: first.screeningCutoff
  });
  assert.deepEqual(second.page.map(row => row.parcel), ['BOX-P3']);
  assert.equal(second.screeningCutoff, first.screeningCutoff);
  refuses(() => world.ledger.screen('ZX-610', {
    view: 'latest', limit: 2, after: first.next, cutoff: '2026-12-11T01:31:00.000Z'
  }), 'SCREEN_CUTOFF_CHANGED');
});

test('a rescan or revision invalidates prior approvals including backfilled admission', context => {
  const world = station();
  context.after(() => world.ledger.close());
  gate(world.ledger, T.screening);
  admit(world, 'BOX-RESET', T.inside);
  world.at(T.outside);
  world.reserve('BOX-RESET');
  world.at('2026-12-11T02:00:00Z');
  const detail = world.ledger.detail('BOX-RESET');
  assert.equal(detail.allocation.screeningAdmission, 'supplemented');
  world.submit('BOX-RESET', 'release', { reason: '补录后复核' });
  world.submit('BOX-RESET', 'scan', {
    seal: world.ledger.detail('BOX-RESET').seal,
    grams: 2100,
    counts: [{ id: 'LIST-1', units: 2 }, { id: 'LIST-2', units: 1 }]
  });
  assert.deepEqual(world.ledger.detail('BOX-RESET').decisions, {});
  assert.equal(world.ledger.detail('BOX-RESET').inspection, null);
  refuses(() => world.reserve('BOX-RESET'), 'NOT_CLEARED', { waiting: 'customs', pendingLines: 2 });
});

test('the migration of a configured gate survives reopen and stays per flight', context => {
  const world = station();
  context.after(() => world.ledger.close());
  gate(world.ledger, T.screening);
  world.ledger.execute({
    request: 'GATE-PER-FLIGHT', parcel: 'ZX-610', version: 0, role: 'ramp', action: 'cutoff',
    data: { screeningCutoff: '2026-12-11T02:00:00Z', handoffCutoff: '2026-12-11T04:00:00Z', flight: 'ZX-610' }
  });
  refuses(() => world.ledger.execute({
    request: 'GATE-DOWNGRADE', parcel: 'ZX-610', version: 0, role: 'ramp', action: 'cutoff',
    data: { screeningCutoff: '2026-12-11T04:01:00Z', handoffCutoff: '2026-12-11T03:00:00Z' }
  }), 'CUTOFF_ORDER');
  const reads = world.ledger.gates();
  assert.equal(reads.flights.find(row => row.id === 'ZX-610').screening, '2026-12-11T02:00:00.000Z');
  assert.equal(reads.flights.find(row => row.id === 'ZX-610').source, 'flight');
  assert.equal(reads.flights.find(row => row.id === 'ZX-615').source, null);
  refuses(() => world.ledger.execute({
    request: 'GATE-BAD', parcel: 'ZX-999', version: 0, role: 'ramp', action: 'cutoff',
    data: { screeningCutoff: T.screening, handoffCutoff: T.handoff, flight: 'ZX-999' }
  }), 'UNKNOWN_FLIGHT');
});
