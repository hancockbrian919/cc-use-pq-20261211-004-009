import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { build } from './build.js';
import { handset, launch, measurements } from './browser.js';
import { gateway } from '../station/gateway.js';
import { Ledger } from '../station/ledger.js';
import { seed } from '../station/sample.js';

const start = '2026-12-11T04:00:00.000Z';
const screening = '2026-12-11T05:00:00.000Z';
const completed = '2026-12-11T04:45:00.000Z';
const handoff = '2026-12-11T06:30:00.000Z';

async function reopen(page, id) {
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: id, exact: true }).click();
  await page.getByRole('heading', { name: id, exact: true }).waitFor();
}

async function section(page, title, heading) {
  await page.getByRole('button', { name: title, exact: true }).click();
  await page.getByRole('heading', { name: heading, exact: true }).waitFor();
}

async function operation(page, title, fields, summary) {
  const form = page.locator('form').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  for (const [name, value] of Object.entries(fields)) {
    const control = form.locator('[name="' + name + '"]');
    if (await control.evaluate(element => element.tagName === 'SELECT')) await control.selectOption(value);
    else await control.fill(value);
  }
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/commands') && response.status() === 201),
    form.getByRole('button', { name: title, exact: true }).click()
  ]);
  await page.locator('#workspace .meta').getByText(summary, { exact: false }).waitFor();
  await page.locator('#workspace .tablist button[aria-pressed="true"]').waitFor({ state: 'detached' });
}

async function configureGate(ledger, flight = 'ZX-610') {
  return ledger.execute({
    request: 'GATE-' + flight,
    parcel: flight,
    version: 0,
    role: 'ramp',
    action: 'cutoff',
    data: { screeningCutoff: screening, handoffCutoff: handoff, flight }
  });
}

function backfill(ledger, id, line) {
  return ledger.execute({
    request: 'FILL-' + id + '-' + line,
    parcel: id,
    version: ledger.detail(id).version,
    role: 'customs',
    action: 'decide',
    data: { id: line, outcome: 'pass', reason: '纸面签单集中补录 ' + line,
      completedAt: completed, supplementReason: '查验现场已核验，集中录入' }
  });
}

async function inspectViews(browser, mode) {
  const ledger = new Ledger(':memory:', () => new Date(start));
  seed(ledger, 47);
  configureGate(ledger, 'ZX-610');
  const server = gateway(ledger, resolve('dist'));
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const { context, page } = await handset(browser, origin);
    try {
      await page.goto(origin + '/' + mode + '/');
      await page.getByRole('button', { name: 'BOX-001', exact: true }).waitFor();
      await page.getByRole('button', { name: '航班交接单', exact: true }).click();
      await page.getByRole('heading', { name: '航班交接单' }).waitFor();
      await page.getByRole('button', { name: '原查验截止知晓' }).click();
      await page.getByRole('heading', { name: /双截点核查 · 原查验截止知晓/ }).waitFor();
      await page.getByRole('button', { name: '当前最新核定' }).click();
      await page.getByRole('heading', { name: /双截点核查 · 当前最新核定/ }).waitFor();
      const measured = await measurements(page, 'manifest-and-screening');
    
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      return measured;
    } finally {
      await context.close();
    }
  } finally {
    if (server.listening) {
      const closed = once(server, 'close');
      server.close();
      await closed;
    }
    ledger.close();
  }
}

async function run(browser, mode) {
  let now = start;
  const ledger = new Ledger(':memory:', () => new Date(now));
  seed(ledger, 47);
  const server = gateway(ledger, resolve('dist'));
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const { context, page } = await handset(browser, origin);
    try {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + '/' + mode + '/');
      await page.getByRole('button', { name: 'BOX-001', exact: true }).waitFor();
      const initial = await measurements(page, 'queue-selectable');
      assert.equal(initial.api.requests, 1);
      assert.ok(initial.api.bytes <= 4096);
      assert.deepEqual(initial.resources.filter(resource => resource.path.startsWith('/api/')).map(r => r.path),
        ['/api/queue']);
      assert.equal(initial.scripts.requests, 1);
      assert.ok(initial.scripts.bytes > 0);
      assert.ok(initial.cls <= 0.05);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      await page.getByRole('button', { name: 'BOX-001', exact: true }).click();
      await section(page, '仓内核对', '清单和封签');
      const warehouse = await measurements(page, 'warehouse-panel');
      const lookup = warehouse.resources.filter(resource => resource.path.startsWith('/api/')).map(r => r.path);
      assert.deepEqual(lookup, ['/api/queue', '/api/parcels/BOX-001']);
      if (mode === 'split') {
        assert.ok(warehouse.resources.some(resource => /\/warehouse-[\w-]+\.js$/.test(resource.path)));
        assert.ok(!warehouse.resources.some(resource => /\/(ramp|history|security|customs)-[\w-]+\.js$/.test(resource.path)));
      }

      now = '2026-12-11T04:10:00.000Z';
      await operation(page, '记录实扫', { grams: '2100', 'count-LIST-1': '2', 'count-LIST-2': '0' }, '实扫有差异');
      await section(page, '仓内核对', '清单和封签');
      assert.match(await page.locator('.danger').textContent(), /实扫差异/);
      await operation(page, '记录实扫', { grams: '2100', 'count-LIST-1': '2', 'count-LIST-2': '1' }, '待清单查验');

      // Customs and security finish their physical checks before the screening cutoff but
      // only key them in afterwards, so they must declare the completion time and basis.
      now = '2026-12-11T05:10:00.000Z';
      await section(page, '清单查验', '逐份清单查验');
      await operation(page, '保存清单裁决', {
        id: 'LIST-1', reason: '查验到两件申报货物',
        completedAt: completed, supplementReason: '现场已核验，纸面签单集中录入'
      }, '待清单查验');
      await section(page, '清单查验', '逐份清单查验');
      await operation(page, '保存清单裁决', {
        id: 'LIST-2', reason: '查验到一件申报货物',
        completedAt: completed, supplementReason: '现场已核验，纸面签单集中录入'
      }, '待安检');
      await section(page, '航空安检', '整箱航空安检');
      await operation(page, '保存安检', {
        reason: '现场通道判图通过', completedAt: completed,
        supplementReason: '现场已核验，纸面签单集中录入'
      }, '可预留');

      await page.getByRole('button', { name: '航班交接单', exact: true }).click();
      await page.getByRole('heading', { name: '航班交接单' }).waitFor();
      await configureGate(ledger, 'ZX-610');
      await page.getByRole('button', { name: '原查验截止知晓' }).click();
      await page.getByRole('heading', { name: /双截点核查/ }).waitFor();
      const manifestReady = await measurements(page, 'manifest-screening');
      assert.ok(manifestReady.cls <= 0.05);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.match(await page.locator('#workspace .screen-out').innerText(), /查验截止/);
      await page.getByRole('button', { name: '当前最新核定' }).click();
      await page.getByRole('heading', { name: /双截点核查 · 当前最新核定/ }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.ok((await measurements(page, 'manifest-latest')).cls <= 0.05);

      now = '2026-12-11T05:20:00.000Z';
      await reopen(page, 'BOX-001');
      await section(page, '装载交接', '航班额度与装载');
      await operation(page, '预留航班', { flight: 'ZX-610' }, '已预留');
      await section(page, '装载交接', '航班额度与装载');
      assert.match(await page.locator('#workspace .detail').innerText(), /截点后补录准入/);
      now = '2026-12-11T05:55:00.000Z';
      await operation(page, '确认交接', { receipt: 'RCPT-001' }, '已交接');
      await section(page, '装载交接', '已冻结的承运回执');
      const receipt = await page.locator('#workspace > .detail').innerText();
      assert.match(receipt, /RCPT-001/);
      assert.match(receipt, /查验卡口 · 截点后补录准入/);
      assert.match(receipt, /查验完成 2026-12-11T04:45:00\.000Z/);

      await page.getByRole('button', { name: '航班交接单', exact: true }).click();
      await page.getByRole('heading', { name: '航班交接单' }).waitFor();
      await page.getByRole('button', { name: '原查验截止知晓' }).click();
      await page.getByRole('heading', { name: /双截点核查 · 原查验截止知晓/ }).waitFor();
      const snapshot = await page.locator('#workspace .screen').innerText();
      assert.match(snapshot, /查验截止 2026-12-11T05:00:00\.000Z/);
      assert.match(snapshot, /BOX-001/);

      await page.getByRole('button', { name: '当前最新核定' }).click();
      await page.getByRole('heading', { name: /双截点核查 · 当前最新核定/ }).waitFor();
      const latest = await page.locator('#workspace .screen').innerText();
      assert.match(latest, /按时入账过审/);
      assert.match(latest, /截点后补录准入/);
      const swapped = await measurements(page, 'screen-views');
      assert.ok(swapped.cls <= 0.05);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      await page.getByRole('button', { name: 'RCPT-001', exact: true }).click();
      await page.getByRole('heading', { name: '已冻结的承运回执' }).waitFor();
      const complete = await measurements(page, 'manifest-receipt');
      assert.ok(complete.resources.filter(resource => resource.path === '/api/receipts/RCPT-001').length >= 1);
      assert.ok(complete.cls <= 0.05);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      return { initial, warehouse, complete, manifestReady, receipt,
        handoff: ledger.receipt('RCPT-001'), flights: ledger.flights(),
        screen: ledger.screen('ZX-610', { view: 'latest' }),
        snapshot: ledger.screen('ZX-610', { view: 'checkpoint' }) };
    } finally {
      await context.close();
    }
  } finally {
    if (server.listening) {
      const closed = once(server, 'close');
      server.close();
      await closed;
    }
    ledger.close();
  }
}

await build();
const browser = await launch();
try {
  const split = await run(browser, 'split');
  const single = await run(browser, 'single');
  // The 19.5 KiB cumulative budget covers opening the manifest and both screening
  // views from a fresh session, without the other workstations' chunks.
  const fresh = await inspectViews(browser, 'split');
  assert.ok(split.initial.scripts.bytes <= 12288);
  assert.ok(fresh.scripts.bytes <= 19968);
  assert.ok(fresh.cls <= 0.05);
  assert.deepEqual(split.handoff, single.handoff);
  assert.deepEqual(split.flights, single.flights);
  assert.equal(split.receipt, single.receipt);
  assert.equal(split.screen.page[0].screeningAdmission, 'supplemented');
  assert.deepEqual(split.screen.page[0].lines.length, single.screen.page[0].lines.length);
  assert.equal(split.snapshot.page[0].state, 'pending');
  assert.equal(single.snapshot.page[0].state, 'pending');
  assert.deepEqual(split.screen.totals, single.screen.totals);
  assert.deepEqual(split.snapshot.totals, single.snapshot.totals);
  const report = {
    chromium: browser.version(),
    identicalHandoff: true,
    freshManifestViews: fresh,
    profile: {
      split: [split.initial, split.warehouse, split.manifestReady, split.complete],
      single: [single.initial, single.warehouse, single.manifestReady, single.complete]
    }
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
