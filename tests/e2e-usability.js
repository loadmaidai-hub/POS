// E2E usability pass for the POS.
// Run: python3 -m http.server 8765 (in pos-app), then NODE_PATH=$(npm root -g) node tests/e2e-usability.js
const { chromium } = require('playwright');
const BASE = process.env.POS_URL || 'http://localhost:8765';
const results = { flows: {}, touchTargetsSmall: [], errors: [], notes: [] };
const log = (k, v) => (results.flows[k] = v);
const txt = (p, sel) => p.evaluate((s) => document.querySelector(s)?.textContent.trim() ?? null, sel);

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  p.on('pageerror', e => results.errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/cdnjs|403|Failed to load resource/i.test(m.text())) results.errors.push(m.text()); });
  await p.goto(BASE + '/index.html'); await p.waitForTimeout(400);

  // --- staff login
  await p.click('.user-chip[data-id="s1"]');
  for (const d of '0000') await p.keyboard.press('Digit' + d);
  await p.waitForTimeout(400);
  log('staffSeesReportsBtn', await p.evaluate(() => !document.getElementById('btnReports').hidden));
  log('staffSeesMenuAdminBtn', await p.evaluate(() => !document.getElementById('btnMenuAdmin').hidden));

  // --- staff opens an event (previously owner-only)
  await p.click('.mode-switch button[data-scope="event"]'); await p.waitForTimeout(250);
  log('staffEventFormOpens', await p.evaluate(() => !!document.getElementById('evForm')));
  await p.fill('#evForm input[name="name"]', 'ตลาดนัดทดสอบ');
  await p.fill('#evForm input[name="place"]', 'ลานหน้าร้าน');
  await p.click('#evForm button[type="submit"]'); await p.waitForTimeout(250);
  log('staffEventActive', await txt(p, '#eventChip'));
  log('staffSeesCloseEventBtn', await p.evaluate(() => !document.getElementById('btnCloseEvent').hidden));
  await p.click('.mode-switch button[data-scope="store"]'); await p.waitForTimeout(200);

  // --- staff sells one cash order in store mode
  log('nextQueueBeforeFirstSale', await txt(p, '#nextQueue'));
  await p.click('.item[data-id="m1"]');
  await p.click('#btnPayCash');
  await p.fill('#cashIn', '100');
  await p.click('#cashOk'); await p.waitForTimeout(300);
  log('afterCashToast', await txt(p, '#toast'));

  // --- clear cart asks for confirmation; "ไม่" keeps the cart
  await p.click('[data-cat="tea"]'); await p.click('.item[data-id="m5"]');
  await p.click('#btnClear'); await p.waitForTimeout(150);
  log('clearAsksConfirm', await p.evaluate(() => !document.getElementById('modal').hidden));
  await p.click('#modal [data-close]'); await p.waitForTimeout(150);
  log('cartKeptAfterCancel', await txt(p, '#handleCount'));
  await p.click('#btnClear'); await p.click('#confirmClear'); await p.waitForTimeout(150);
  log('cartEmptyAfterConfirm', await txt(p, '#handleCount'));

  // --- staff cannot refund: no refund button in the queue
  await p.click('#btnQueue'); await p.waitForTimeout(200);
  log('staffSeesRefundBtn', await p.evaluate(() => !!document.querySelector('[data-refund]')));
  await p.click('#modal [data-close]'); await p.waitForTimeout(150);

  // --- owner: sell QR, mark paid
  await p.click('#btnLock'); await p.waitForTimeout(150);
  await p.click('.user-chip[data-id="owner"]');
  for (const d of '1234') await p.keyboard.press('Digit' + d);
  await p.waitForTimeout(400);
  await p.click('[data-cat="coffee"]'); await p.click('.item[data-id="m2"]'); await p.click('[data-opt="เย็น"]');
  await p.click('#btnPayQR'); await p.waitForTimeout(300);
  await p.click('#qrOk'); await p.waitForTimeout(300);

  // --- owner refunds the paid order with a reason
  await p.click('#btnQueue'); await p.waitForTimeout(200);
  log('ownerSeesRefundBtn', await p.evaluate(() => !!document.querySelector('[data-refund]')));
  await p.click('[data-refund]'); await p.waitForTimeout(150);
  log('refundDialogOpens', await p.evaluate(() => !!document.getElementById('cancelForm')));
  await p.click('input[name="reason"][value="reason.other"]'); await p.waitForTimeout(100);
  await p.click('#cancelForm button[type="submit"]'); await p.waitForTimeout(150);
  log('refundNeedsText', await txt(p, '#cancelErr'));
  await p.fill('#reasonOther', 'ทดสอบคืนเงิน');
  await p.click('#cancelForm button[type="submit"]'); await p.waitForTimeout(300);
  log('refundStatusRow', await p.evaluate(() => document.querySelector('.queue-row .line__note')?.textContent.trim()));
  await p.click('#modal [data-close]'); await p.waitForTimeout(150);

  // --- queue display page
  const q = await ctx.newPage();
  q.on('pageerror', e => results.errors.push('queue: ' + e.message));
  await q.goto(BASE + '/queue.html'); await q.waitForTimeout(400);
  log('queueScreenCards', await q.evaluate(() => [...document.querySelectorAll('.queue-card__no')].map(e => e.textContent.trim())));
  await q.close();

  // --- small touch targets on main screen
  results.touchTargetsSmall = await p.evaluate(() => {
    const out = [];
    document.querySelectorAll('button, input, select').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.width && r.height && (r.width < 44 || r.height < 44) && getComputedStyle(el).display !== 'none') {
        out.push(`${el.id || el.className || el.tagName} ${Math.round(r.width)}x${Math.round(r.height)} "${(el.textContent||'').trim().slice(0,14)}"`);
      }
    });
    return out;
  });

  // --- language switch: Thai → English → Italiano → Thai (sidebar button)
  log('langDefault', await p.evaluate(() => document.documentElement.lang));
  await p.click('#btnLang'); await p.waitForTimeout(150);
  log('langEnSell', await txt(p, '[data-i18n="nav.sell"]'));
  log('langEnCashBtn', await txt(p, '#btnPayCash'));
  await p.click('#btnLang'); await p.waitForTimeout(150);
  log('langItSell', await txt(p, '[data-i18n="nav.sell"]'));
  log('langItQueueTitle', await p.evaluate(() => document.documentElement.lang));
  await p.click('#btnLang'); await p.waitForTimeout(150);
  log('langBackToThai', await txt(p, '[data-i18n="nav.sell"]'));

  // --- reports: default today, presets, custom range, refund shown
  await p.click('#btnReports'); await p.waitForTimeout(300);
  log('reportsTodayRevenue', await txt(p, '.kpi--hero .kpi__value'));
  log('reportsRefundCount', await txt(p, '.kpi--warn .kpi__sub'));
  await p.click('[data-preset="7d"]'); await p.waitForTimeout(150);
  log('reports7dDailyRows', await p.evaluate(() => document.querySelectorAll('.reports .table-wrap tbody')[0].querySelectorAll('tr').length));
  await p.click('[data-preset="30d"]'); await p.waitForTimeout(150);
  await p.fill('#repFrom', '2020-01-01'); await p.fill('#repTo', '2020-01-31');
  await p.click('#repApply'); await p.waitForTimeout(150);
  log('reportsCustomEmpty', await txt(p, '.kpi--hero .kpi__value'));
  await p.screenshot({ path: '/home/claude/usability-reports-v2.png', fullPage: true });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.click('[data-preset="today"]'); await p.waitForTimeout(200);
  log('reportsNoHorizontalScrollPhone', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await p.screenshot({ path: '/home/claude/usability-reports-phone.png', fullPage: true });

  // --- event mode for owner with no open event
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.click('#btnBack'); await p.waitForTimeout(150);
  log('appVisibleAfterBack', await p.evaluate(() => !document.getElementById('app').hidden));

  console.log(JSON.stringify(results, null, 1));
  await b.close();
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
