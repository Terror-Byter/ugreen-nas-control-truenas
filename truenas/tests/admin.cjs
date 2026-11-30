const fs = require('node:fs');
const assert = require('node:assert/strict');
const { JSDOM } = require(process.env.UNC_JSDOM);
const html = fs.readFileSync('truenas/public/admin.html', 'utf8');
const dom = new JSDOM(html, { url: 'https://nas/admin.html', runScripts: 'outside-only' });
const { window: w } = dom;
let calls = [];
let status = {
    settings_sha256: 'first',
    services: { fan: 'inactive', mqtt: 'inactive' },
    settings: { fan_control: '0', mqtt_enabled: '0', mqtt_password_set: true },
    backups: []
};
w.fetch = async (url, opts) => {
    const body = opts?.body ? JSON.parse(opts.body) : null;
    calls.push(body);
    if (!body) return { ok: true, status: 200, json: async () => ({ ok: true, result: status }) };
    assert.equal(opts.headers['X-UGREEN-Control'], '1');
    if (body.action === 'profile.preview')
        return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, result: { token: 'preview', settings_sha256: 'first', diff: [{ value: '<img src=x onerror=bad>' }] } })
        };
    if (body.action === 'host.cleanup.plan')
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { tasks: ['boot'], expected: 'bound-plan' } }) };
    if (body.action === 'host.cleanup.status')
        return { ok: true, status: 200, json: async () => ({ ok: true, result: { state: 'complete' } }) };
    if (body.action === 'settings.patch') status = { ...status, settings_sha256: 'next' };
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { changed: true } }) };
};
const flush = () => new Promise(resolve => setTimeout(resolve, 20));
(async () => {
    w.eval(fs.readFileSync('.build/truenas/admin.js', 'utf8'));
    await flush();
    const cleanup = w.document.getElementById('native-cleanup');
    const delay = w.setTimeout.bind(w);
    w.setTimeout = (fn, ms, ...args) => delay(fn, ms === 1500 ? 0 : ms, ...args);
    w.confirm = text => {
        assert.match(text, /firmware control/);
        return false;
    };
    cleanup.click();
    await flush();
    assert.ok(calls.some(c => c?.action === 'host.cleanup.plan'));
    assert.ok(!calls.some(c => c?.action === 'host.cleanup.apply'));
    w.confirm = () => true;
    cleanup.click();
    await flush();
    assert.deepEqual(calls.find(c => c?.action === 'host.cleanup.apply'),
        { action: 'host.cleanup.apply', expected: 'bound-plan', confirm: true });
    assert.match(w.document.getElementById('native-cleanup-status').textContent, /boot tasks removed/);
    assert.equal(w.document.getElementById('mqtt_pass').value, '');
    w.document.getElementById('profile-load').click();
    w.document.getElementById('profile-preview').click();
    await flush();
    assert.equal(w.document.getElementById('profile-apply').disabled, false);
    assert.equal(w.document.querySelector('#profile-diff img'), null);
    w.document.getElementById('profile-json').dispatchEvent(new w.Event('input'));
    assert.equal(w.document.getElementById('profile-apply').disabled, true);
    w.document.getElementById('mqtt-save').click();
    await flush();
    const saved = calls.find(c => c?.action === 'settings.patch');
    assert.equal(Object.hasOwn(saved.values, 'mqtt_pass'), false);
    assert.equal(saved.expected, 'first');
    const source = w.document.getElementById('profile-json');
    source.value = JSON.stringify({
        schema: 1,
        kind: 'ugreen-nas-fan-profile',
        fan: { mode: 'custom', cpu_curve: '40:30,80:100', 'fan.cpu.curve': '40:25,90:100', quiet_enabled: '1' },
        notes: 'preserve'
    });
    w.document.getElementById('curve-load').click();
    assert.equal(w.document.querySelectorAll('#curve-chart svg').length, 1);
    const edit = w.document.querySelectorAll('#curve-points input')[1];
    edit.value = '45';
    edit.dispatchEvent(new w.Event('input'));
    w.document.getElementById('curve-use').click();
    assert.equal(JSON.parse(source.value).fan.cpu_curve, '40:45,80:100');
    assert.equal(JSON.parse(source.value).fan.quiet_enabled, '1');
    assert.equal(JSON.parse(source.value).notes, 'preserve');
    assert.equal(w.document.getElementById('profile-apply').disabled, true);
    source.value += ' ';
    w.document.getElementById('curve-use').click();
    assert.match(w.document.getElementById('curve-message').textContent, /profile changed/);
    w.document.getElementById('curve-load').click();
    const invalid = w.document.querySelectorAll('#curve-points input')[2];
    invalid.value = '20';
    invalid.dispatchEvent(new w.Event('input'));
    w.document.getElementById('curve-use').click();
    assert.match(w.document.getElementById('curve-message').textContent, /rising temperatures/);
    source.value = JSON.stringify({
        schema: 1,
        kind: 'ugreen-nas-fan-profile',
        fan: { mode: 'custom', cpu_crit: '90', cpu_curve: '40:30,80:100', 'fan.fan1.input': 'cpu', job_parity: 'boost' },
        notes: 'keep'
    });
    w.document.getElementById('fan-form-load').click();
    const critical = w.document.querySelector('[data-fan-key="cpu_crit"]');
    critical.value = '95';
    critical.dispatchEvent(new w.Event('input'));
    w.document.getElementById('fan-form-use').click();
    assert.equal(JSON.parse(source.value).fan.cpu_crit, '95');
    assert.equal(JSON.parse(source.value).fan.job_parity, 'boost');
    assert.equal(JSON.parse(source.value).notes, 'keep');
    assert.equal(Object.hasOwn(JSON.parse(source.value).fan, 'quiet_enabled'), false);
    assert.equal(Object.hasOwn(JSON.parse(source.value).fan, 'case_input'), false);
    assert.equal(w.document.getElementById('profile-apply').disabled, true);
    critical.value = '110';
    critical.dispatchEvent(new w.Event('input'));
    w.document.getElementById('fan-form-use').click();
    assert.match(w.document.getElementById('fan-form-message').textContent, /70 to 105/);
    assert.equal(JSON.parse(source.value).fan.cpu_crit, '95');
    source.value += ' ';
    w.document.getElementById('fan-form-use').click();
    assert.match(w.document.getElementById('fan-form-message').textContent, /profile changed/);
    w.document.getElementById('fan-form-load').click();
    const job = w.document.querySelector('[data-fan-key="job_parity"]');
    job.value = 'floor';
    job.dispatchEvent(new w.Event('change'));
    const percent = w.document.querySelector('[data-fan-key="job_parity_pct"]');
    percent.value = '65';
    percent.dispatchEvent(new w.Event('input'));
    w.document.getElementById('fan-form-use').click();
    assert.equal(JSON.parse(source.value).fan.job_parity, 'floor');
    assert.equal(JSON.parse(source.value).fan.job_parity_pct, '65');
    const ledSource = w.document.getElementById('led-json');
    ledSource.value = JSON.stringify({ mode: 'manual', power_color: '1 2 3', bay1_serial: 'keep', smart_ack_abc: 'keep', disk8_brightness: '45' });
    const callCount = calls.length;
    w.document.getElementById('led-form-load').click();
    assert.ok(w.document.querySelector('[data-led-key="disk8_brightness"]'));
    assert.equal(w.document.querySelector('[data-led-key="alert_color"]').value, '#ff3b30');
    const breath = w.document.querySelector('[data-led-key="power_effect"]');
    breath.value = 'breath';
    breath.dispatchEvent(new w.Event('change'));
    assert.equal(w.document.querySelector('[data-led-key="power_on"]').value, '1200');
    assert.equal(w.document.querySelector('[data-led-key="power_off"]').value, '900');
    const color = w.document.querySelector('[data-led-key="power_color"]');
    assert.equal(color.value, '#010203');
    color.value = '#abcdef';
    color.dispatchEvent(new w.Event('input'));
    w.document.getElementById('led-form-use').click();
    assert.deepEqual(JSON.parse(ledSource.value), {
        mode: 'manual',
        power_color: '171 205 239',
        power_effect: 'breath',
        bay1_serial: 'keep',
        smart_ack_abc: 'keep',
        disk8_brightness: '45'
    });
    assert.equal(calls.length, callCount);
    ledSource.value += ' ';
    w.document.getElementById('led-form-use').click();
    assert.match(w.document.getElementById('led-form-message').textContent, /changed/);
    ledSource.value = JSON.stringify({ mode: 'status', fx_name: '', fx_leds: 'disk1' });
    w.document.getElementById('led-form-load').click();
    const effect = w.document.querySelector('[data-led-key="fx_name"]');
    effect.value = 'rainbow';
    effect.dispatchEvent(new w.Event('change'));
    w.document.getElementById('led-form-use').click();
    assert.match(w.document.getElementById('led-form-message').textContent, /overlaps/);
    assert.equal(JSON.parse(ledSource.value).fx_name, '');
    w.fetch = async () => ({ ok: false, status: 409, json: async () => ({ ok: false, error: 'settings changed' }) });
    w.document.getElementById('fan-save').click();
    await flush();
    assert.equal(w.document.getElementById('admin-message').textContent, 'settings changed');
    dom.window.close();
    console.log('PASS administration preview invalidation, safe rendering, password preservation and stale-write feedback');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
    dom.window.close();
});
