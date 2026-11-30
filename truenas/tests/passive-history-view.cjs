// Run with the same monitor/i18n bundles and jsdom as read-only-views.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM || 'jsdom');
const { window } = new JSDOM(fs.readFileSync('truenas/public/index.html', 'utf8'), {
    runScripts: 'outside-only',
    pretendToBeVisual: true
});
const d = window.document;
Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => 223 });
window.CSS ??= { escape: s => s };
window.AbortSignal = AbortSignal;
window.setTimeout = () => {};
const now = Math.floor(Date.now() / 10_000) * 10;
const passive = {
    ok: true,
    source: 'passive',
    running: false,
    range: '1h',
    step: 10,
    since: now - 20,
    now,
    t: [now - 20, now - 10],
    cpu: [49, 50],
    case: [null, null],
    drivers: [],
    fans: [
        { id: 'fan1', role: 'cpu' },
        { id: 'fan3', role: 'case' }
    ],
    series: [
        { id: 'fan1', rpm: [970, 981], pct: [35, null], temp: [null, null], drv: [-1, -1], mods: [0, 0] },
        { id: 'fan3', rpm: [754, null], pct: [null, null], temp: [null, null], drv: [-1, -1], mods: [0, 0] }
    ]
};
let response = passive;
window.fetch = async url => ({
    ok: true,
    json: async () => (url === 'status.php' ? { observed_at: new Date().toISOString(), model: 'DXP4800 GT', temperatures: [], fans: [] } : response)
});
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
    for (const asset of ['i18n', 'monitor']) window.eval(fs.readFileSync('.build/truenas/' + asset + '.js', 'utf8'));
    await tick();
    const panel = d.querySelector('#history-panel');
    panel.open = true;
    panel.dispatchEvent(new window.Event('toggle'));
    await tick();
    const cpu = panel.querySelector('[data-fan="fan1"]');
    const rear = panel.querySelector('[data-fan="fan3"]');
    const timeLabels = [...cpu.querySelectorAll('text.axis')].filter(el => el.getAttribute('y') === '292');
    assert.ok(timeLabels.length > 0 && timeLabels.length <= 4);
    for (let i = 1; i < timeLabels.length; i++) assert.ok(Number(timeLabels[i].getAttribute('x')) - Number(timeLabels[i - 1].getAttribute('x')) >= 48);

    assert.match(panel.querySelector('[data-note]').textContent, /Passive monitoring/);
    assert.doesNotMatch(panel.querySelector('[data-legend]').textContent, /CPU|drive/i);
    assert.match(panel.querySelector('[data-legend]').textContent, /Fan controller sensor 1/);
    assert.match(cpu.querySelector('svg').getAttribute('aria-label'), /970–981 rpm/);
    assert.match(cpu.querySelector('.unc-hist-now').textContent, /981 rpm/);
    assert.doesNotMatch(cpu.querySelector('.unc-hist-now').textContent, /35 %/);
    assert.doesNotMatch(rear.querySelector('.unc-hist-now').textContent, /754/);
    assert.ok(cpu.querySelector('svg polyline.rpmline'));
    assert.equal(panel.querySelectorAll('table').length, 2);
    assert.doesNotMatch(panel.querySelector('thead').textContent, /Driven by|Limits/);
    assert.match(panel.querySelector('tbody').textContent, /981.*50/);
    cpu.querySelector('.unc-hist-plot').dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, clientX: 212 }));
    assert.match(cpu.querySelector('.unc-hist-tip').textContent, /Fan controller sensor 1/);
    assert.doesNotMatch(cpu.querySelector('.unc-hist-tip').textContent, /Hottest drive|Driven by/);
    const keyboardPlot = cpu.querySelector('.unc-hist-plot');
    keyboardPlot.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    assert.match(cpu.querySelector('.unc-hist-tip').textContent, /970/);
    keyboardPlot.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.match(cpu.querySelector('.unc-hist-tip').textContent, /981/);
    keyboardPlot.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    assert.match(cpu.querySelector('.unc-hist-tip').textContent, /970/);
    keyboardPlot.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    assert.match(cpu.querySelector('.unc-hist-tip').textContent, /981/);
    keyboardPlot.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(cpu.querySelector('.unc-hist-tip').hidden, true);
    keyboardPlot.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, clientX: 212 }));
    assert.equal(cpu.querySelector('.unc-hist-tip').hidden, false);
    keyboardPlot.dispatchEvent(new window.Event('pointercancel', { bubbles: true }));
    assert.equal(cpu.querySelector('.unc-hist-tip').hidden, true);
    for (const theme of ['dark', 'light']) {
        d.querySelector('#monitor').dataset.theme = theme;
        for (const range of ['1h', '24h']) {
            response = { ...passive, range };
            panel.querySelector(`[data-range="${range}"]`).click();
            await tick();
            const plot = panel.querySelector('[data-fan="fan1"] svg');
            assert.ok(plot.querySelector('polyline.rpmline'), `${theme}/${range} retains RPM samples`);
            const labels = [...plot.querySelectorAll('text.axis')].filter(el => el.getAttribute('y') === '292');
            assert.ok(labels.length > 0 && labels.length <= 4);
            for (let i = 1; i < labels.length; i++) assert.ok(Number(labels[i].getAttribute('x')) - Number(labels[i - 1].getAttribute('x')) >= 48);
            assert.match(panel.querySelector('tbody').textContent, /981.*50/);
        }
    }
    response = { ...passive, range: '24h', t: [], fans: [], series: [] };
    panel.querySelector('[data-range="24h"]').click();
    await tick();
    assert.match(panel.textContent, /No passive readings were recorded/);
    response = { ok: true, running: false };
    panel.querySelector('[data-range="24h"]').click();
    await tick();
    assert.equal(panel.querySelector('svg.unc-hist-svg'), null);
    assert.match(panel.textContent, /daemon is not running/);
    response = { ...passive, source: undefined, running: true };
    panel.querySelector('[data-range="1h"]').click();
    await tick();
    assert.match(panel.querySelector('thead').textContent, /Driven by/);
    assert.doesNotMatch(panel.querySelector('[data-note]').textContent, /Passive monitoring/);
    response = { ...response, series: response.series.map(f => ({ ...f, mods: [128, 128] })) };
    panel.querySelector('[data-range="1h"]').click();
    await tick();
    assert.match(panel.querySelector('[data-legend]').textContent, /ZFS scrub/);
    assert.doesNotMatch(panel.querySelector('[data-legend]').textContent, /Mover|parity check/);
    console.log('PASS passive history charts, sample readouts, tooltip, table, and switching to stopped or daemon history');
})()
    .catch(err => {
        console.error(err);
        process.exitCode = 1;
    })
    .finally(() => window.close());
