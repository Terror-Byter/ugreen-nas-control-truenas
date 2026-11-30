const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const flush = () => new Promise(r => setImmediate(r));
(async () => {
    const dom = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), { url: 'https://nas/admin.html#fans', runScripts: 'outside-only' });
    const w = dom.window,
        d = w.document,
        calls = [],
        timers = new Map();
    w.HTMLElement.prototype.scrollIntoView = function () {};
    w.setTimeout = (fn, ms) => timers.set(ms, fn);
    let running = false,
        offline = false,
        completed = false;
    w.fetch = async (url, options) => {
        if (url === 'status.php') throw Error('fixture unavailable');
        const body = options?.body ? JSON.parse(options.body) : {};
        calls.push(body);
        let result = { settings: { fan_control: '1' }, services: { fan: 'active' }, settings_sha256: 'saved', backups: [], led_settings: {} };
        if (body.action === 'profile.export') result = { fan: { mode: 'bios' } };
        if (body.action === 'inputs.list') result = { options: [], disks: [] };
        if (body.action?.startsWith('calibration.') && offline) throw Error('offline');
        if (body.action === 'calibration.start') running = true;
        if (body.action === 'calibration.cancel') running = false;
        if (body.action?.startsWith('calibration.'))
            result = { running, state: running ? 'running' : completed ? 'done' : 'idle', fan: 'fan1', pct: 40, step: 3, steps: 24 };
        return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
    };
    for (const name of ['i18n', 'admin']) w.eval(fs.readFileSync('.build/truenas/' + name + '.js', 'utf8'));
    await flush();
    await flush();
    d.querySelector('#calibration-start').click();
    await flush();
    assert.deepEqual(
        calls.find(c => c.action === 'calibration.start'),
        { action: 'calibration.start', expected: 'saved' }
    );
    assert.match(d.querySelector('#calibration-progress').textContent, /Measuring fans.*CPU fan.*40%/);
    assert.equal(d.querySelector('#calibration-start').disabled, true);
    assert.equal(d.querySelector('#calibration-cancel').disabled, false);
    assert.equal(d.querySelector('#calibration-meter').getAttribute('aria-valuenow'), '3');
    assert.equal(d.querySelector('#calibration-meter').getAttribute('aria-valuemax'), '24');
    const source = d.querySelector('#profile-json');
    source.value = 'draft retained';
    await timers.get(6000)();
    await flush();
    assert.equal(source.value, 'draft retained');
    d.querySelector('#calibration-cancel').click();
    await flush();
    assert.equal(calls.filter(c => c.action === 'calibration.cancel').length, 1);
    assert.match(d.querySelector('#calibration-progress').textContent, /Ready to measure/);
    assert.equal(source.value, 'draft retained');
    assert.equal(d.querySelector('#calibration-meter').hidden, true);
    assert.equal(d.querySelector('#calibration-start').disabled, false);
    assert.equal(d.querySelector('#calibration-cancel').disabled, true);
    completed = true;
    await timers.get(6000)();
    await flush();
    assert.match(d.querySelector('#calibration-progress').textContent, /Measurement complete/);
    assert.equal(d.querySelector('#calibration-start').disabled, false);
    assert.equal(d.querySelector('#calibration-cancel').disabled, true);
    assert.equal(d.querySelector('#calibration-meter').hidden, true);
    assert.equal(source.value, 'draft retained', 'completion must preserve unrelated edits');
    completed = false;
    assert.equal(d.querySelector('#curve-key option').textContent, 'CPU fan');
    assert.equal(d.querySelector('#fan-calibration').closest('#fan-curves'), null);
    d.querySelector('#fan-calibration').open = false;
    d.querySelector('[data-fan-section="fan-calibration"]').click();
    assert.equal(d.querySelector('#fan-calibration').open, true);
    assert.equal(d.activeElement.id, 'fan-calibration');
    assert.equal(source.value, 'draft retained');
    const measurements = d.querySelector('#calibration-fan');
    source.value = JSON.stringify({ fan: { cpu_curve: '30:25,80:100', case_curve: '30:30,70:100' } });
    d.querySelector('#curve-load').click();
    const firstDuty = d.querySelector('[aria-label="Point 1 duty %"]');
    firstDuty.value = '37';
    firstDuty.dispatchEvent(new w.Event('input', { bubbles: true }));
    measurements.value = 'case_curve';
    measurements.dispatchEvent(new w.Event('change'));
    assert.equal(d.querySelector('#curve-key').value, 'case_curve');
    measurements.value = 'cpu_curve';
    measurements.dispatchEvent(new w.Event('change'));
    assert.equal(d.querySelector('[aria-label="Point 1 duty %"]').value, '37', 'measurement fan switching retains curve drafts');
    source.value = 'changed externally';
    measurements.value = 'case_curve';
    measurements.dispatchEvent(new w.Event('change'));
    assert.equal(measurements.value, 'cpu_curve', 'rejected switch restores both selectors');
    source.value = JSON.stringify({ fan: { mode: 'bios' } });
    d.querySelector('#curve-load').click();
    offline = true;
    d.querySelector('#calibration-start').click();
    await flush();
    assert.equal(d.querySelector('#calibration-start').disabled, true, 'uncertain start must not be repeated');
    assert.equal(d.querySelector('#calibration-cancel').disabled, false, 'cancellation remains available');
    await timers.get(6000)();
    await flush();
    assert.equal(d.querySelector('#calibration-start').disabled, true);
    assert.match(d.querySelector('#calibration-progress').textContent, /unavailable/);
    offline = false;
    await timers.get(6000)();
    await flush();
    assert.equal(d.querySelector('#calibration-start').disabled, false);
    dom.window.close();
    console.log('PASS calibration start token, progress polling, cancellation and draft preservation');
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
