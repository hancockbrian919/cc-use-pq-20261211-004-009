import { actionForm, completion, facts, node, resultChoices, reason } from '../components.js';

function timing(entry) {
  if (!entry) return '未裁决';
  const base = (entry.outcome === 'pass' ? '通过' : '待复查') + ' · ' + entry.reason;
  if (entry.supplement) {
    return base + ' · 截点后补录（完成 ' + entry.completedAt + '，录入 ' + entry.recordedAt
      + '，依据 ' + entry.supplement.reason + '）';
  }
  return base + ' · 完成 ' + entry.completedAt;
}

export function render(parcel, context) {
  const panel = node('div');
  panel.append(node('h3', '逐份清单查验'), facts(parcel.items.map(item => {
    return item.id + ' · ' + item.label + ' · ' + timing(parcel.decisions[item.id]);
  })));
  if (parcel.stage !== 'open') return panel;
  if (!parcel.scan || parcel.scan.discrepancies.length) {
    panel.append(node('p', '先由仓内核对岗位提交一致的实扫记录。', 'note'));
    return panel;
  }
  panel.append(actionForm('保存清单裁决', [
    { name: 'id', label: '查验清单', options: parcel.items.map(item => [item.id, item.id]), initial: parcel.items[0].id },
    { name: 'outcome', label: '裁决', options: resultChoices, initial: 'pass' },
    reason('查验依据'),
    ...completion
  ], form => context.submit('decide', context.timing(form))));
  return panel;
}
