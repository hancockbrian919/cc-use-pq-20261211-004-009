import { button, node } from '../components.js';

let labels;
let receiptPanel;

export async function render(context) {
  const flights = await context.request('/api/flights');
  const { viewLabels } = await import('./screen.js');
  const { admissionTag } = await import('./admission.js');
  labels = viewLabels;
  receiptPanel = { tag: admissionTag };
  const root = node('div');
  const heading = node('div', undefined, 'section-head');
  heading.append(node('h2', '航班交接单'), button('关闭', context.close));
  const select = node('label', '航班');
  const control = node('select');
  for (const flight of flights) {
    const option = node('option', flight.id + ' · ' + flight.gate);
    option.value = flight.id;
    control.append(option);
  }
  select.append(control);
  control.setAttribute('name', 'flight');
  const list = node('ul', undefined, 'fact-list');
  const notice = node('p', '', 'note');
  notice.setAttribute('role', 'status');
  const screenOut = node('div', undefined, 'detail screen-out');
  screenOut.hidden = true;
  const out = node('div', undefined, 'detail receipt-out');
  out.hidden = true;
  const next = button('下一段回执', () => show(true));
  next.hidden = true;
  const first = button('返回第一页', () => {
    current = undefined;
    show();
  });
  first.hidden = true;
  const checkpoint = button(labels.checkpoint, () => openScreen('checkpoint'));
  const latest = button(labels.latest, () => openScreen('latest'));
  checkpoint.setAttribute('aria-pressed', 'true');
  latest.setAttribute('aria-pressed', 'false');
  const screenNext = button('下一段核查', () => openScreen(pending.view, pending));
  screenNext.hidden = true;
  let view = 0;
  let detail = 0;
  let current;
  let pending;

  async function show(continued = Boolean(current?.next)) {
    const turn = ++view;
    const pageTurn = continued;
    const query = new URLSearchParams();
    if (continued && current?.next) {
      query.set('after', current.next);
      query.set('cutoff', current.cutoff);
    }
    next.disabled = true;
    out.hidden = true;
    list.replaceChildren();
    notice.classList.remove('danger');
    notice.textContent = '正在读取交接单';
    try {
      const data = await context.request('/api/flights/' + control.value + '/receipts?' + query);
      if (turn !== view) return;
      list.append(...data.records.map(record => {
        const item = node('li', undefined, 'manifest-row');
        item.append(button(record.receipt, () => {
          const mine = ++detail;
          const at = view;
          out.hidden = false;
          out.replaceChildren(node('p', '正在读取回执', 'note'));
          Promise.all([context.request('/api/receipts/' + record.receipt), import('./receipt.js')])
            .then(([receipt, { receiptView }]) => {
              if (mine === detail && at === view) out.replaceChildren(receiptView(receipt));
            }, error => {
            if (mine === detail && at === view) out.replaceChildren(node('p', error.message, 'danger'));
          });
        }), node('small', record.parcel + ' · ' + receiptPanel.tag(record), 'meta'));
        return item;
      }));
      current = data;
      next.hidden = !data.next;
      first.hidden = !pageTurn;
      notice.textContent = data.records.length ? '本页 ' + data.records.length + ' 份回执' : '此航班还没有交接回执';
    } catch (error) {
      if (turn !== view) return;
      current = undefined;
      next.hidden = true;
      first.hidden = true;
      notice.textContent = error.message;
      notice.classList.add('danger');
    } finally {
      if (turn === view) next.disabled = false;
    }
  }

  async function openScreen(chosen, cursor) {
    const turn = ++view;
    const mine = ++detail;
    checkpoint.setAttribute('aria-pressed', String(chosen === 'checkpoint'));
    latest.setAttribute('aria-pressed', String(chosen === 'latest'));
    screenOut.hidden = false;
    screenOut.replaceChildren(node('p', '正在读取截点核查', 'note'));
    const query = new URLSearchParams({ view: chosen });
    if (cursor) {
      query.set('cutoff', cursor.screeningCutoff);
      query.set('after', cursor.at);
    }
    try {
      const data = await context.request('/api/flights/' + control.value + '/screen?' + query);
      if (mine !== detail || turn !== view) return;
      pending = { view: chosen, screeningCutoff: data.screeningCutoff, at: data.next };
      screenNext.hidden = !data.next;
      const { screenView } = await import('./screen.js');
  if (mine !== detail || turn !== view) return;
  screenOut.replaceChildren(screenView(data));
    } catch (error) {
      if (mine !== detail || turn !== view) return;
      pending = undefined;
      screenNext.hidden = true;
      screenOut.replaceChildren(node('p', error.message, 'danger'));
    }
  }

  control.addEventListener('change', () => {
    current = undefined;
    first.hidden = true;
    screenOut.hidden = true;
    screenNext.hidden = true;
    show(false);
  });
  const tabs = node('div', undefined, 'tablist');
  tabs.append(checkpoint, latest, screenNext);
  root.append(heading, select, notice, list, next, first, tabs, screenOut, out);
  await show();
  return root;
}
