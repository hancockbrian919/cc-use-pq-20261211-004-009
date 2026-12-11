import { facts, node } from '../components.js';
import { admissionTitle } from './admission.js';

export function receiptView(receipt) {
  const panel = node('div');
  const rows = [
    '回执 ' + receipt.receipt,
    '航班 ' + receipt.flight + ' · 封签 ' + receipt.seal,
    '申报第 ' + receipt.revision + ' 版 · ' + receipt.grams + ' g',
    '交接时点 ' + receipt.occurredAt,
    ...(receipt.cutoff
      ? ['查验卡口 · ' + admissionTitle(receipt.screeningAdmission)
        + ' · 查验截止 ' + receipt.cutoff.screening + ' · 装板截止 ' + receipt.cutoff.handoff]
      : []),
    ...receipt.lines.map(line => line.id + ' · ' + line.label + ' · ' + line.units + ' 件 · '
      + line.checked.reason + ' · 查验完成 ' + line.completedAt),
    '安检依据 ' + receipt.inspection.reason + ' · 完成 ' + receipt.inspection.completedAt
  ];
  panel.append(node('h3', '已冻结的承运回执'), facts(rows));
  return panel;
}
