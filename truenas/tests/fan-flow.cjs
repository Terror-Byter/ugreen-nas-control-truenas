const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const flush = () => new Promise(resolve => setImmediate(resolve));
(async () => {
    const dom = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), { url: 'https://nas/admin.html#fans', runScripts: 'outside-only' });
    const w = dom.window,
        d = w.document,
        calls = [],
        timers = new Map();
    const resize = new Map();
    w.ResizeObserver = class {
        constructor(callback) {
            this.callback = callback;
        }
        observe(element) {
            resize.set(element.id, this.callback);
        }
    };
    let plotWidth = 173;
    Object.defineProperty(w.HTMLElement.prototype, 'clientWidth', {
        get() {
            return this.tagName === 'ARTICLE' ? plotWidth : 223;
        }
    });
    w.HTMLElement.prototype.scrollIntoView = function () {};
    w.AbortSignal = AbortSignal;
    w.setTimeout = (fn, ms) => timers.set(ms, fn);
    let fresh = true,
        rpm = 1234,
        inputFailure = false;
    let testMode = 'ok',
        finishTest, finishApply, delayApply = false;
    w.fetch = async (url, options) => {
        if (url === 'status.php')
            return {
                ok: true,
                json: async () => ({
                    observed_at: new Date().toISOString(),
                    fans: [
                        { channel: 'fan1', rpm },
                        { channel: 'fan3', rpm: 700 }
                    ],
                    control: { firmware_curve: { fan1: false, fan3: true }, duty_percent: { fan1: 45, fan3: 30 } },
                    sources: { tach: { state: fresh ? 'fresh' : 'stale' }, inventory: { state: fresh ? 'fresh' : 'stale' } },
                    inventory: {
                        calibration: {
                            fan1: [
                                [20, 600],
                                [100, 3000]
                            ],
                            fan3: [
                                [30, 400],
                                [100, 1600]
                            ]
                        }
                    }
                })
            };
        const body = options?.body ? JSON.parse(options.body) : {};
        calls.push(body);
        let result = { settings: { fan_control: '1' }, services: { fan: 'active' }, settings_sha256: 'saved', backups: [], led_settings: {} };
        if (body.action === 'profile.export')
            result = {
                fan: {
                    mode: 'custom',
                    cpu_input: 'max:cpu|gpu',
                    case_input: 'cpu',
                    case_follows_cpu: '1',
                    min_pct: '25',
                    cpu_min_run: '40',
                    'fan.fan1.min_run': '55',
                    'fan.fan3.allow_off': '1',
                    cpu_curve: '30:25,80:100',
                    case_curve: '30:30,70:100'
                }
            };
        if (body.action === 'inputs.list') {
            if (inputFailure) throw new Error('offline');
            result = {
                options: [
                    { spec: 'cpu', label: 'CPU', reading: 60, usable: true },
                    { spec: 'gpu', label: '<img src=x onerror=alert(1)>', reading: 70, usable: true }
                ],
                disks: []
            };
        }
        if (body.action === 'inputs.test') {
            if (testMode === 'fail') throw new Error('test offline');
            if (testMode === 'pending')
                await new Promise(resolve => {
                    finishTest = resolve;
                });
            result = { usable: true, reading: 42 };
        }
        if (body.action?.startsWith('calibration.')) result = { running: false, state: 'idle' };
        if (body.action === 'profile.preview') result = { token: 'preview', settings_sha256: 'saved', diff: { min_pct: '35' } };
        if (body.action === 'profile.apply' && delayApply) await new Promise(resolve => { finishApply = resolve; });
        return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
    };
    w.localStorage.setItem('ugreen-truenas-monitor.display', JSON.stringify({ theme: 'light' }));
    for (const name of ['i18n', 'admin']) w.eval(fs.readFileSync('.build/truenas/' + name + '.js', 'utf8'));
    await flush();
    await flush();
    const tabs = [...d.querySelectorAll('#fan-flow [role=tab]')];
    assert.equal(tabs.length, 3);
    tabs[0].focus();
    tabs[0].dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(d.activeElement, tabs[1]);
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
    assert.equal(d.querySelector('#fan-step-1').hidden, false);
    assert.match(d.querySelector('#fan-minimum-guidance').textContent, /below first measured rotation/);
    assert.doesNotMatch(d.querySelector('#fan-minimum-guidance').textContent, /null rpm/);
    assert.match(d.querySelector('#fan-minimum-guidance').textContent, /RPM not measured at 25%/);
    assert.match(d.querySelector('#fan-minimum-guidance').textContent, /55% running minimum/);
    assert.match(d.querySelector('#fan-minimum-guidance').textContent, /fan stop allowed only/);
    const min = d.querySelector('#fan-minimum-field input');
    assert.equal(d.querySelectorAll('[data-fan-key=min_pct]').length, 1);
    min.value = '35';
    min.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.match(d.querySelector('#fan-draft-state').textContent, /Unsaved/);
    tabs[1].dispatchEvent(new w.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    assert.equal(d.activeElement, tabs[2]);
    const point = d.querySelector('[aria-label="Point 1 duty %"]');
    point.value = '42';
    point.dispatchEvent(new w.Event('input', { bubbles: true }));
    tabs[0].click();
    tabs[2].click();
    assert.equal(d.querySelector('[aria-label="Point 1 duty %"]').value, '42');
    const measuredPlot = d.querySelector('.tn-calibration-plot');
    assert.ok(measuredPlot, 'saved calibration gets a compact measured plot');
    assert.equal(measuredPlot.querySelectorAll('circle').length, 2);
    assert.match(measuredPlot.textContent, /20% duty: 600 rpm measured/);
    const firstPoint = d.querySelector('#curve-chart [data-point="0"]');
    firstPoint.dispatchEvent(new w.Event('focus'));
    assert.match(d.querySelector('.tn-curve-point-readout').textContent, /Point 1.*°C.*requested/);
    assert.equal(d.querySelector('main.monitor').dataset.theme, 'light');
    w.localStorage.setItem('ugreen-truenas-monitor.display', JSON.stringify({ theme: 'dark' }));
    w.dispatchEvent(new w.StorageEvent('storage', { key: 'ugreen-truenas-monitor.display' }));
    assert.equal(d.querySelector('main.monitor').dataset.theme, 'dark');
    const beforePick = d.querySelector('#profile-json').value;
    const pointPicker = d.querySelector('[aria-label="Select curve point 2"]');
    pointPicker.click();
    assert.equal(pointPicker.getAttribute('aria-pressed'), 'true');
    assert.match(d.querySelector('.tn-curve-point-readout').textContent, /Point 2/);
    assert.equal(d.querySelector('#profile-json').value, beforePick);
    const selected = d.querySelector('#curve-chart [data-point="1"]');
    const originalDuty = selected.getAttribute('aria-valuenow');
    selected.ownerSVGElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 223, height: 200 });
    const pointer = (type, x, y, id = 1) => {
        const event = new w.MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
        Object.defineProperty(event, 'pointerId', { value: id });
        return event;
    };
    selected.dispatchEvent(pointer('pointerdown', 100, 100));
    w.dispatchEvent(pointer('pointermove', 102, 102));
    firstPoint.dispatchEvent(pointer('pointerdown', 100, 100, 2));
    w.dispatchEvent(pointer('pointermove', 150, 50, 2));
    assert.equal(d.querySelector('#curve-chart [data-point="1"]').getAttribute('aria-valuenow'), originalDuty, 'jitter and another finger do not edit');
    w.dispatchEvent(pointer('pointercancel', 102, 102));
    w.dispatchEvent(pointer('pointermove', 150, 50));
    assert.equal(d.querySelector('#curve-chart [data-point="1"]').getAttribute('aria-valuenow'), originalDuty, 'cancel ends the drag');
    d.querySelector('[data-fan-mode=quiet]').click();
    assert.equal(d.querySelector('[data-fan-mode=quiet]').getAttribute('aria-pressed'), 'true');
    assert.equal(d.querySelector('[aria-label="Point 1 duty %"]').value, '42');
    assert.equal(d.querySelector('#fan-preset-page').hidden, false);
    resize.get('fan-preset-page')();
    assert.equal(d.querySelector('.tn-preset-curves svg').getAttribute('viewBox'), '0 0 173 200');
    plotWidth = 373;
    resize.get('fan-preset-page')();
    assert.equal(d.querySelector('.tn-preset-curves svg').getAttribute('viewBox'), '0 0 373 200');
    const stableChart = d.querySelector('.tn-preset-curves svg');
    resize.get('fan-preset-page')();
    assert.equal(d.querySelector('.tn-preset-curves svg'), stableChart, 'unchanged geometry does not replace charts');
    assert.equal(d.querySelector('.tn-script-editor [data-script-save]').disabled, true);
    assert.equal(
        d.querySelector('[data-fan-key=cpu_input]').closest('.tn-fan-group'),
        d.querySelector('[data-fan-key=cpu_on_missing]').closest('.tn-fan-group')
    );
    assert.notEqual(
        d.querySelector('[data-fan-key=cpu_input]').closest('.tn-fan-group'),
        d.querySelector('[data-fan-key=case_input]').closest('.tn-fan-group')
    );
    assert.match(d.querySelector('.tn-preset-live').textContent, /1234 rpm.*45% measured/);
    assert.equal(d.querySelectorAll('.tn-measured-duty').length, 1);
    assert.equal(d.querySelectorAll('.tn-source-target').length, 2);
    assert.match(d.querySelector('#fan-preset-page').textContent, /Sampled draft: 70 °C/);
    assert.equal(d.querySelectorAll('.tn-source-samples img').length, 0);
    assert.equal(d.querySelectorAll('.tn-missing-target').length, 2);
    assert.match(d.querySelector('.tn-missing-summary').textContent, /not a detected failure/);
    assert.match(d.querySelector('.tn-mixed-summary').textContent, /CPU safeguard/);
    const customize = d.querySelector('#fan-customize-preset');
    customize.focus();
    rpm = 1500;
    await timers.get(5000)();
    await flush();
    assert.equal(d.activeElement.id, 'fan-customize-preset');
    assert.match(d.querySelector('.tn-preset-live').textContent, /1500 rpm/);
    assert.equal(d.querySelector('[aria-label="Point 1 duty %"]').value, '42');
    assert.equal(d.querySelector('#fan-step-2').hidden, true);
    d.querySelector('[data-fan-section=fan-curves]').click();
    assert.equal(d.activeElement, d.querySelector('#fan-preset-page'));
    tabs[1].dispatchEvent(new w.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    assert.equal(d.activeElement, tabs[1]);
    assert.equal(d.querySelectorAll('#fan-preset-page svg').length, 2);
    assert.match(d.querySelector('#fan-preset-page').textContent, /15% requested → 55% target/);
    assert.match(d.querySelector('[data-rpm-point]').textContent, /42% requested → 55% target/);
    d.querySelector('#profile-preview').click();
    await flush();
    await flush();
    const preview = calls.find(call => call.action === 'profile.preview');
    assert.equal(preview.profile.fan.min_pct, '35');
    assert.equal(preview.profile.fan.mode, 'quiet');
    assert.match(preview.profile.fan.cpu_curve, /^30:42/);
    assert.match(d.querySelector('#fan-draft-state').textContent, /Preview ready/);
    assert.equal(d.querySelector('#profile-apply').disabled, false);
    d.querySelector('#profile-apply').click();
    await flush();
    await flush();
    assert.equal(calls.filter(call => call.action === 'profile.apply').length, 1);
    assert.match(d.querySelector('#fan-draft-state').textContent, /No pending/);
    const minimum = d.querySelector('#fan-minimum-field input');
    minimum.value = '45';
    minimum.dispatchEvent(new w.Event('input', { bubbles: true }));
    d.querySelector('#profile-discard').click();
    await flush();
    await flush();
    assert.equal(d.querySelector('#fan-minimum-field input').value, '25');
    assert.match(d.querySelector('#fan-draft-state').textContent, /No pending/);
    d.querySelector('[data-fan-mode=performance]').click();
    const writes = calls.filter(call => call.action === 'profile.apply').length;
    d.querySelector('#fan-customize-preset').click();
    assert.equal(d.querySelector('[data-fan-key=mode]').value, 'custom');
    assert.equal(d.querySelector('#fan-preset-page').hidden, true);
    assert.equal(d.querySelectorAll('.tn-custom-missing-target').length, 1);
    assert.match(d.querySelector('.tn-custom-missing-summary').textContent, /not a detected failure/);
    assert.equal(d.querySelector('[aria-label="Point 1 duty %"]').value, '35');
    assert.equal(calls.filter(call => call.action === 'profile.apply').length, writes);
    d.querySelector('#profile-preview').click();
    await flush();
    await flush();
    const customized = calls.filter(call => call.action === 'profile.preview').at(-1).profile.fan;
    assert.equal(customized.cpu_curve, '40:35,55:50,65:70,75:90,85:100');
    assert.equal(customized.case_curve, '30:35,36:45,42:65,48:90,52:100');
    assert.equal(customized['fan.fan1.min_run'], '55');
    assert.equal(customized.mode, 'custom');
    d.querySelector('[data-fan-mode=bios]').click();
    assert.equal(d.querySelectorAll('#fan-preset-page svg').length, 0);
    d.querySelector('[data-fan-mode=full]').click();
    assert.equal(d.querySelectorAll('#fan-preset-page svg').length, 0);
    d.querySelector('[data-fan-mode=quiet]').click();
    const sensorPicker = d.querySelector('[data-fan-key=cpu_input]').closest('.tn-sensor-picker');
    const selectedSource = () => sensorPicker.querySelector('input[type=checkbox][value=cpu]');
    selectedSource().focus();
    assert.equal(d.activeElement, selectedSource());
    inputFailure = true;
    await timers.get(15000)();
    await flush();
    assert.equal(d.activeElement, selectedSource(), 'refresh must preserve focus on a saved source');
    assert.equal(selectedSource().checked, true);
    assert.match(selectedSource().parentElement.textContent, /unavailable/);
    assert.equal(d.querySelector('[data-fan-key=cpu_input]').value, 'max:cpu|gpu');
    assert.equal(d.querySelectorAll('.tn-source-target').length, 0);
    fresh = false;
    await timers.get(5000)();
    await flush();
    assert.match(d.querySelector('#fan-minimum-guidance').textContent, /measure first/);
    assert.doesNotMatch(d.querySelector('#fan-minimum-guidance').textContent, /≈/);
    assert.doesNotMatch(d.querySelector('#fan-preset-page').textContent, /≈/);
    assert.equal(d.querySelectorAll('.tn-measured-duty').length, 0);
    assert.match(d.querySelector('.tn-preset-live').textContent, /unavailable/);
    const source = d.querySelector('[data-fan-key=cpu_input]');
    const picker = source.closest('.tn-sensor-picker');
    const testButton = picker.querySelector('button');
    const result = picker.querySelector('[role=status]');
    const beforeTests = calls.filter(call => call.action === 'inputs.test').length;
    assert.equal(beforeTests, 0);
    testButton.click();
    await flush();
    await flush();
    assert.match(result.textContent, /42/);
    assert.equal(calls.filter(call => call.action === 'inputs.test').length, 1);
    testMode = 'fail';
    testButton.click();
    await flush();
    await flush();
    assert.equal(calls.filter(call => call.action === 'inputs.test').length, 2);
    assert.doesNotMatch(result.textContent, /42/);
    testMode = 'pending';
    testButton.click();
    await flush();
    assert.equal(testButton.disabled, true);
    source.value = 'gpu';
    source.dispatchEvent(new w.Event('input', { bubbles: true }));
    finishTest();
    await flush();
    await flush();
    assert.equal(result.textContent, '');
    assert.equal(testButton.disabled, false);
    delayApply = true;
    d.querySelector('#profile-preview').click();
    await flush();
    await flush();
    d.querySelector('#profile-apply').click();
    await flush();
    assert.equal(typeof finishApply, 'function');
    const editor = d.querySelector('#profile-json');
    const changed = JSON.parse(editor.value);
    changed.fan.min_pct = '47';
    editor.value = JSON.stringify(changed);
    editor.dispatchEvent(new w.Event('input', { bubbles: true }));
    finishApply();
    await flush();
    await flush();
    assert.equal(d.querySelector('#admin-message').textContent, 'Done.', 'acknowledged apply survives invalidation of the in-flight preview');
    assert.equal(JSON.parse(editor.value).fan.min_pct, '47', 'newer draft remains unsaved');
    assert.match(d.querySelector('#fan-draft-state').textContent, /Unsaved/);
    assert.equal(d.querySelector('#profile-apply').disabled, true, 'new draft needs its own preview');
    dom.window.close();
    console.log('PASS stepper keyboard navigation, measured minimum guidance, preserved drafts and combined preview/apply');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
