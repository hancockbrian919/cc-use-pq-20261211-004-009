import { actionForm, facts, node, reason } from '../components.js';
import { admissionTitle } from './admission.js';

export async function render(parcel, context) {
  if (parcel.dispatch) {
    const { receiptView: view } = await import('./receipt.js');
    return view(await context.request('/api/receipts/' + parcel.dispatch.receipt));
  }
  const panel = node('div');
  panel.append(node('h3', '航班额度与装载'));
  if (parcel.allocation) {
    const { seal, flight } = parcel.allocation;
    panel.append(node('p', '已预留 ' + flight + ' · ' + parcel.allocation.grams + ' g · '
      + (parcel.allocation.screeningAdmission
        ? admissionTitle(parcel.allocation.screeningAdmission) : '未设卡口'), 'meta'));
    panel.append(actionForm('确认交接', [
      { name: 'seal', label: '交接封签', initial: seal },
      { name: 'receipt', label: '承运回执编码' }
    ], form => context.submit('dispatch', { ...form, flight })));
    panel.append(actionForm('解除预留', [reason('解除依据')], form => context.submit('release', form)));
    return panel;
  }
  const flights = await context.request('/api/flights');
  panel.append(facts(flights.map(flight => flight.id + ' · ' + flight.gate
    + ' · 剩余 ' + (flight.allowance - flight.grams) + ' g · 受限额度 '
    + (flight.controlledAllowance - flight.controlledGrams) + ' g')));
  if (!parcel.readiness.ready) {
    panel.append(node('p', '等待全部清单查验和整箱安检通过。', 'note'));
    return panel;
  }
  panel.append(actionForm('预留航班', [{
    name: 'flight', label: '装载航班',
    options: flights.map(flight => [flight.id, flight.id + ' · ' + flight.gate]), initial: flights[0].id
  }], form => context.submit('allocate', form)));
  return panel;
}
