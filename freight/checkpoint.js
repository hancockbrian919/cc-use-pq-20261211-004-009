import { code, choice, conflict, object, text, requireFact, requireOpen, instant, before } from './terms.js';
import { declarationSummary } from './declarations.js';

const outcomes = ['pass', 'hold'];
const supplementFields = ['completedAt', 'supplementReason'];

function scanned(parcel) {
  requireOpen(parcel);
  conflict(parcel.scan && parcel.scan.discrepancies.length === 0,
    'SCAN_REQUIRED', '须有无差异的当前实扫记录');
}

function completion(input, parcel, stamp) {
  const backfilled = input.completedAt !== undefined;
  if (backfilled || input.supplementReason !== undefined) {
    requireFact(backfilled && input.supplementReason !== undefined,
      'SUPPLEMENT_EVIDENCE', '补录须同时填写实际完成时点与补录依据');
    const completedAt = instant(input.completedAt, '实际完成时点');
    requireFact(!before(completedAt, parcel.scan.recordedAt), 'COMPLETION_BEFORE_SCAN',
      '实际完成时点不得早于该箱当前有效实扫入账时刻',
      { completedAt, scannedAt: parcel.scan.recordedAt });
    requireFact(!before(stamp, completedAt), 'COMPLETION_IN_FUTURE',
      '实际完成时点不得晚于系统当前录入时刻', { completedAt, recordedAt: stamp });
    return {
      completedAt,
      recordedAt: stamp,
      supplement: { completedAt, recordedAt: stamp, reason: text(input.supplementReason, '补录依据') }
    };
  }
  return { completedAt: stamp, recordedAt: stamp, supplement: null };
}

function evidence(parcel, actor, outcome, reason, timing) {
  return {
    actor,
    outcome,
    reason,
    revision: parcel.revision,
    scan: parcel.scan.generation,
    ...timing
  };
}

export function decideDeclaration(parcel, input, actor, stamp) {
  scanned(parcel);
  object(input, '清单裁决', ['id', 'outcome', 'reason'], supplementFields);
  const id = code(input.id, '裁决清单号');
  requireFact(parcel.items.some(row => row.id === id), 'UNKNOWN_DECLARATION', '裁决清单不属于本箱');
  const outcome = choice(input.outcome, '清单裁决', outcomes);
  const reason = text(input.reason, '查验依据');
  const timing = completion(input, parcel, stamp);
  return {
    ...parcel,
    decisions: { ...parcel.decisions, [id]: evidence(parcel, actor, outcome, reason, timing) }
  };
}

export function inspectParcel(parcel, input, actor, stamp) {
  scanned(parcel);
  object(input, '安检', ['method', 'outcome', 'reason'], supplementFields);
  const method = choice(input.method, '安检方式', ['xray', 'manual']);
  const outcome = choice(input.outcome, '安检结论', outcomes);
  const reason = text(input.reason, '安检依据');
  if (outcome === 'pass' && declarationSummary(parcel).handling === 'controlled') {
    requireFact(method === 'manual', 'MANUAL_REQUIRED', '受限货须人工复查才能通过');
  }
  const timing = completion(input, parcel, stamp);
  return {
    ...parcel,
    inspection: { ...evidence(parcel, actor, outcome, reason, timing), method }
  };
}

export function readiness(parcel) {
  if (!parcel.scan) return { ready: false, waiting: 'scan', pendingLines: parcel.items.length };
  if (parcel.scan.discrepancies.length) {
    return { ready: false, waiting: 'discrepancy', pendingLines: parcel.items.length };
  }
  const pendingLines = parcel.items.filter(row => parcel.decisions[row.id]?.outcome !== 'pass').length;
  if (pendingLines) return { ready: false, waiting: 'customs', pendingLines };
  if (parcel.inspection?.outcome !== 'pass') return { ready: false, waiting: 'security', pendingLines };
  return { ready: true, waiting: 'ramp', pendingLines };
}

export function requireCleared(parcel) {
  const state = readiness(parcel);
  conflict(state.ready, 'NOT_CLEARED', '货箱的清单及安检均须通过', state);
}

export function approvalTime(entry) {
  return entry?.completedAt ?? entry?.recordedAt ?? null;
}

export function clearance(parcel) {
  const lines = parcel.items.map(row => parcel.decisions[row.id]);
  return { lines, inspection: parcel.inspection };
}

// Checks whether every customs decision and the whole-box inspection was physically
// completed no later than the flight's screening cutoff.
export function checkCutoff(parcel, flight, cutoff) {
  if (!cutoff) return { admitted: true, late: [], supplemented: false };
  const late = [];
  let supplemented = false;
  for (const row of parcel.items) {
    const decision = parcel.decisions[row.id];
    const time = approvalTime(decision);
    if (!decision || decision.outcome !== 'pass' || before(cutoff, time)) {
      late.push({ line: row.id, completedAt: time });
    } else if (before(cutoff, decision.recordedAt)) supplemented = true;
  }
  const inspection = parcel.inspection;
  const inspectedAt = approvalTime(inspection);
  if (!inspection || inspection.outcome !== 'pass' || before(cutoff, inspectedAt)) {
    late.push({ line: 'INSPECTION', completedAt: inspectedAt });
  } else if (before(cutoff, inspection.recordedAt)) supplemented = true;
  return { admitted: late.length === 0, late, supplemented };
}
