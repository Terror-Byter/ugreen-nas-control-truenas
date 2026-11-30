const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const flush = () => new Promise(r => setTimeout(r, 20));
(async () => {
    const dom = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), { url: 'https://nas/admin.html#fans', runScripts: 'outside-only' });
    const w = dom.window,
        d = w.document,
        calls = [];
    const profile = {
        schema: 1,
        kind: 'ugreen-nas-fan-profile',
        model: 'DXP4800 GT',
        fan: { mode: 'custom', cpu_curve: '40:30,80:100', case_curve: '30:25,60:100', min_pct: '20', cpu_crit: '90', preserve_future: 'yes' },
        notes: 'retain'
    };
    let previewGate = null;
    let status = {
        settings_sha256: 'saved',
        services: {},
        settings: {},
        backups: [],
        led_sha256: 'ledsaved',
        led_settings: { mode: 'manual', power_color: '255 255 255', power_brightness: '180', future_key: 'retain' }
    };
    w.fetch = async (url, options) => {
        const body = options?.body ? JSON.parse(options.body) : null;
        calls.push(body);
        if (body?.action === 'profile.preview' && previewGate) await previewGate;
        let result = status;
        if (body?.action === 'profile.export') result = profile;
        if (body?.action === 'profile.preview') result = { token: 'token', settings_sha256: 'saved', diff: [], warnings: [] };
        if (body?.action === 'led.patch') {
            status = { ...status, led_settings: body.values, led_sha256: 'next' };
            result = { changed: true };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
    };
    for (const name of ['i18n', 'admin']) w.eval(fs.readFileSync('.build/truenas/' + name + '.js', 'utf8'));
    await flush();
    await flush();
    assert.ok(d.querySelector('#curve-chart .point'));
    const monday = d.querySelector('[aria-label="Quiet days"] [data-value="mon"]');
    assert.equal(monday.getAttribute('aria-pressed'), 'true');
    monday.click();
    assert.equal(monday.getAttribute('aria-pressed'), 'false');
    const minimum = d.querySelector('[data-fan-key="min_pct"]');
    minimum.value = '25';
    minimum.dispatchEvent(new w.Event('input'));
    let point = d.querySelector('#curve-chart [data-point="0"]');
    point.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    const select = d.querySelector('#curve-key');
    select.value = 'case_curve';
    select.dispatchEvent(new w.Event('change'));
    d.querySelector('#curve-chart [data-point="0"]').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    select.value = 'cpu_curve';
    select.dispatchEvent(new w.Event('change'));
    assert.equal(d.querySelector('#curve-chart [data-point="0"]').getAttribute('aria-valuenow'), '31');
    d.querySelector('#profile-preview').click();
    await flush();
    const preview = calls.find(c => c?.action === 'profile.preview');
    assert.equal(preview.profile.fan.cpu_curve, '40:31,80:100');
    assert.equal(preview.profile.fan.case_curve, '30:26,60:100');
    assert.equal(preview.profile.fan.min_pct, '25');
    assert.equal(preview.profile.fan.quiet_days, 'tue,wed,thu,fri,sat,sun');
    assert.equal(preview.profile.fan.preserve_future, 'yes');
    assert.equal(preview.profile.notes, 'retain');
    assert.equal(d.querySelector('#profile-apply').disabled, false);
    d.querySelector('#curve-chart [data-point="0"]').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    assert.equal(d.querySelector('#profile-apply').disabled, true);
    assert.equal(calls.filter(c => c?.action === 'profile.apply').length, 0);
    let releasePreview;
    previewGate = new Promise(resolve => {
        releasePreview = resolve;
    });
    d.querySelector('#profile-preview').click();
    await flush();
    d.querySelector('#curve-chart [data-point="0"]').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    releasePreview();
    await flush();
    assert.equal(d.querySelector('#profile-apply').disabled, true, 'edits during a pending preview invalidate its response');
    previewGate = null;

    const curve = () => d.querySelector('#curve-chart svg');
    const curvePoint = () => curve().querySelector('[data-point="0"]');
    const curveDuty = () => d.querySelector('input[aria-label="Point 1 duty %"]').value;
    const rect = () => {
        const [, , width, height] = curve().getAttribute('viewBox').split(' ').map(Number);
        curve().getBoundingClientRect = () => ({ left: 20, top: 30, width, height });
    };
    const pointer = (target, kind, id, clientX, clientY) => {
        const event = new w.MouseEvent(kind, { bubbles: true, cancelable: true, clientX, clientY });
        Object.defineProperty(event, 'pointerId', { value: id });
        target.dispatchEvent(event);
    };
    rect();
    const x = Number(curvePoint().getAttribute('cx')) + 20;
    const y = Number(curvePoint().getAttribute('cy')) + 30;
    const originalDuty = Number(curveDuty());
    assert.equal(curve().querySelectorAll('[data-point]').length, 2);
    pointer(curvePoint(), 'pointerdown', 1, x, y);
    pointer(w, 'pointermove', 1, x, y - 2);
    pointer(w, 'pointerup', 1, x, y - 2);
    assert.equal(Number(curveDuty()), originalDuty, 'click or small pointer jitter must not edit the curve');
    assert.equal(curve().querySelectorAll('[data-point]').length, 2, 'click must not delete a point');
    pointer(curvePoint(), 'pointerdown', 2, x, y);
    pointer(w, 'pointermove', 3, x, y - 30);
    assert.equal(Number(curveDuty()), originalDuty, 'unrelated pointer must not move the point');
    pointer(w, 'pointermove', 2, x, y - 30);
    const draggedDuty = Number(curveDuty());
    assert.ok(draggedDuty > originalDuty, 'drag moves the duty value');
    assert.equal(curvePoint().getAttribute('aria-valuenow'), String(draggedDuty));
    assert.equal(curve().querySelectorAll('[data-point]').length, 2);
    pointer(w, 'pointercancel', 2, x, y - 30);
    pointer(w, 'pointermove', 2, x, y - 50);
    assert.equal(Number(curveDuty()), draggedDuty, 'pointer cancel ends the drag');

    w.location.hash = 'led-settings';
    await flush();
    d.querySelector('[aria-label="Effect LEDs"] [data-value="disk1"]').click();
    const color = d.querySelector('[data-led-key="power_color"]');
    assert.ok(color, 'LED form exposes stable keys');
    color.value = '#ff0000';
    color.dispatchEvent(new w.Event('input'));
    const light = d.querySelector('#led-preview [data-led="power"]');
    assert.match(light.style.backgroundColor, /255, 0, 0/);
    assert.equal(calls.filter(c => c?.action === 'led.patch').length, 0, 'preview never writes LEDs');
    const timing = d.querySelector('[data-led-key="power_on"]');
    timing.value = '999999';
    timing.dispatchEvent(new w.Event('input'));
    d.querySelector('#led-save').click();
    await flush();
    assert.equal(calls.filter(c => c?.action === 'led.patch').length, 0, 'invalid graphical values never reach the native API');
    timing.value = '450';
    timing.dispatchEvent(new w.Event('input'));
    assert.equal(d.querySelector('#led-preview').hidden, false);
    assert.equal(d.querySelectorAll('#led-preview [data-led]').length, 6);
    d.querySelector('#led-save').click();
    await flush();
    const saved = calls.find(c => c?.action === 'led.patch');
    assert.equal(saved.values.power_color, '255 0 0');
    assert.equal(saved.values.future_key, 'retain');
    assert.equal(saved.values.fx_leds, 'power,disk1');
    assert.equal(saved.expected, 'ledsaved');
    assert.equal(
        calls.some(c => c?.action === 'service.start'),
        false
    );
    console.log('PASS combined graphical preview, multi-curve drafts, keyboard and pointer edits, stale apply rejection, direct LED save and browser-only preview');
    dom.window.close();
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
