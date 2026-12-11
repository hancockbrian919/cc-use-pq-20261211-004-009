import { actionForm, facts, node } from '../components.js';

export async function render(parcel, context) {
  const panel = node('div');
  const gates = await context.request('/api/gates');
  panel.append(node('h3', '航班卡口'));
  const gate = gates.flights.find(row => row.id === (parcel.allocation?.flight
    ?? parcel.dispatch?.flight)) ?? gates.flights[0];
  if (gate?.screening) {
    panel.append(facts([
      gate.id + ' 查验截止 ' + gate.screening,
      '装板交接截止 ' + gate.handoff,
      gate.source === 'flight' ? '航班单独卡口' : '沿用默认卡口'
    ]));
  } else {
    panel.append(node('p', '该航班尚未设置两道截止卡口。', 'note'));
  }
  if (parcel.stage !== 'open') return panel;
  panel.append(node('p', '留空表示保留当前值；两道截止须按同一次设置提交。', 'note'));
  const form = actionForm('设置航班卡口', [
    { name: 'flight', label: '航班', initial: gate?.id ?? gates.flights[0].id,
      options: gates.flights.map(row => [row.id, row.id + ' · ' + (row.screening ?? '未设卡口')]) },
    { name: 'screeningCutoff', label: '分拣查验截止时点', initial: gate?.screening ?? '',
      placeholder: '2026-12-11T05:00:00Z' },
    { name: 'handoffCutoff', label: '装板交接截止时点', initial: gate?.handoff ?? '',
      placeholder: '2026-12-11T06:30:00Z' }
  ], async values => {
    const result = await context.request('/api/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        request: 'UI-' + crypto.randomUUID().replaceAll('-', '').slice(0, 25).toUpperCase(),
        parcel: values.flight, version: 0, role: 'ramp', action: 'cutoff',
        data: { screeningCutoff: values.screeningCutoff, handoffCutoff: values.handoffCutoff,
          flight: values.flight }
      })
    });
    return result;
  });
  panel.append(form);
  return panel;
}
