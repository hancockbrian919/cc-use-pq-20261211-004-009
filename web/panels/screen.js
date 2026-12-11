import { facts, node } from '../components.js';

const screenStates = {
  admitted: '按时入账过审',
  pending: '截点时尚未入账',
  late: '超过查验截止',
  open: '不在该航班'
};

export const viewLabels = { checkpoint: '原查验截止知晓', latest: '当前最新核定' };

export function screenView(result) {
  const panel = node('div', undefined, 'screen');
  if (!result.screeningCutoff) {
    panel.append(node('h3', '双截点核查'),
      node('p', '该航班尚未设置分拣查验与装板交接截止时点。', 'note'));
    return panel;
  }
  const counts = result.totals;
  panel.append(node('h3', '双截点核查 · ' + viewLabels[result.view]),
    facts([
      '查验截止 ' + result.screeningCutoff + ' · 装板截止 ' + result.handoffCutoff,
      '本口径 ' + counts.admitted + ' 箱准入 · ' + counts.pending + ' 箱截点时未入账 · '
        + counts.late + ' 箱超过查验截止'
    ]));
  const list = node('ul', undefined, 'fact-list');
  for (const row of result.page) {
    const item = node('li', undefined, 'manifest-row screen-row');
    const admission = row.screeningAdmission === 'supplemented'
      ? ' · 截点后补录准入' : row.screeningAdmission === 'on-time' ? ' · 按时入账' : '';
    const lines = row.lines.map(line => line.line + ' ' + (line.entered ? '已入账' : '未入账')
      + (line.completedAt ? ' · 完成 ' + line.completedAt : '')
      + (line.recordedAt ? ' · 录入 ' + line.recordedAt : '')).join('；');
    item.append(node('span', row.parcel + ' · ' + screenStates[row.state] + admission
      + ' · ' + lines),
    node('small', row.stage === 'dispatched' ? '已交接 ' + row.handedOverAt
      : row.stage === 'allocated' ? '已预留' : '', 'meta'));
    list.append(item);
  }
  panel.append(list);
  return panel;
}

