const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
(async () => {
    const fixture = require('./fixtures/cockpit.cjs')();
    const dom = new JSDOM(fs.readFileSync('.build/truenas/cockpit/cockpit.html', 'utf8'), {
        url: 'https://nas/',
        runScripts: 'outside-only',
        pretendToBeVisual: true
    });
    const w = dom.window,
        calls = [],
        errors = [];
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    w.structuredClone = structuredClone;
    w.ResizeObserver = class {
        observe() {}
        disconnect() {}
    };
    w.confirm = () => true;
    fixture.commands['led.shutdown.test'] = { ok: true };
    w.addEventListener('error', e => errors.push(e.message));
    let heldWrite;
    let heldTelemetry;
    let telemetryOffline = false;
    let heldBays;
    let heldLEDStatus;
    w.fetch = async (url, options) => {
        let result;
        if (String(url).startsWith('status.php')) {
            if (telemetryOffline) throw new Error('fixture telemetry unavailable');
            if (heldTelemetry) await heldTelemetry;
            result = fixture.snapshot;
        } else if (String(url).startsWith('history.php')) result = fixture.history;
        else {
            const body = JSON.parse(options.body);
            calls.push(body);
            if (body.action === 'ui.bays' && heldBays) await heldBays;
            if (body.action === 'ui.led' && heldLEDStatus) await heldLEDStatus;
            if (heldWrite?.action === body.action && !(await heldWrite.result))
                return { ok: false, status: 409, json: async () => ({ ok: false, error: 'fixture rejected save' }) };
            if (body.action === 'settings.patch') {
                assert.equal(body.expected, fixture.admin.settings_sha256);
                Object.assign(fixture.admin.settings, body.values);
                fixture.admin.settings_sha256 += 'x';
                result = { changed: true };
            } else if (body.action === 'service.start' || body.action === 'service.stop') {
                if (body.action === 'service.start') assert.equal(body.expected, fixture.admin.settings_sha256);
                fixture.admin.services[body.service] = body.action === 'service.start' ? 'active' : 'inactive';
                result = fixture.admin;
            } else if (body.action === 'profile.preview') result = { token: 'preview', settings_sha256: fixture.admin.settings_sha256 };
            else if (body.action === 'profile.apply') {
                assert.equal(body.expected, fixture.admin.settings_sha256);
                fixture.profile.fan = body.profile.fan;
                fixture.commands['ui.config'].settings.mode = body.profile.fan.mode;
                fixture.admin.settings_sha256 += 'x';
                result = { changed: true, settings_sha256: fixture.admin.settings_sha256 };
            } else if (body.action === 'led.patch') {
                assert.equal(body.expected, fixture.admin.led_sha256);
                Object.assign(fixture.admin.led_settings, body.values);
                fixture.admin.led_sha256 += 'x';
                // The runtime status can still lag the saved settings, and the physical
                // snapshot remains static for this test.
                result = fixture.admin;
            } else {
                assert.ok(Object.hasOwn(fixture.commands, body.action), 'unexpected action ' + body.action);
                result = fixture.commands[body.action];
            }
            result = { ok: true, result };
        }
        return { ok: true, status: 200, json: async () => structuredClone(result) };
    };
    const settle = () => new Promise(r => setTimeout(r, 80));
    try {
        w.eval(fs.readFileSync('.build/truenas/cockpit/cockpit.js', 'utf8'));
        await settle();
        const fan = w.document.querySelector('#unc-fan-enabled'),
            led = w.document.querySelector('#unc-led-enabled');
        assert.equal(fan.checked, false, 'stopped service must offer activation despite boot opt-in');
        assert.equal(led.checked, false);
        fan.checked = true;
        fan.dispatchEvent(new w.Event('change', { bubbles: true }));
        await settle();
        assert.equal(fixture.admin.services.fan, 'active');
        assert.equal(fan.checked, true);
        led.checked = true;
        led.dispatchEvent(new w.Event('change', { bubbles: true }));
        await settle();
        assert.equal(fixture.admin.services.led, 'active');
        assert.ok(calls.some(c => c.action === 'service.start' && c.service === 'led'));
        const mode = name => w.document.querySelector(`#unc-modes-fans [data-mode="${name}"]`);
        const effect = name => w.document.querySelector(`#ulc [data-effects="system"] [data-effect="${name}"]`);
        let finishSave;
        let releaseTelemetry;
        heldTelemetry = new Promise(resolve => (releaseTelemetry = resolve));
        heldWrite = { action: 'profile.apply', result: new Promise(resolve => (finishSave = resolve)) };
        mode('quiet').click();
        assert.equal(mode('quiet').classList.contains('active'), true, 'select immediately before the request resolves');
        assert.equal(mode('quiet').getAttribute('aria-pressed'), 'true');
        assert.equal(mode('quiet').classList.contains('is-saving'), false, 'no temporary outline');
        const otherQuiet = w.document.querySelector('#unc-modes [data-mode="quiet"]');
        assert.equal(otherQuiet.getAttribute('aria-pressed'), 'true', 'both copies show the same selection');
        mode('performance').click();
        await settle();
        assert.equal(calls.filter(c => c.action === 'profile.apply').length, 1, 'do not overlap fan writes');
        assert.equal(mode('quiet').classList.contains('active'), true);

        finishSave(true);
        await settle();
        assert.equal(mode('quiet').classList.contains('active'), true, 'acknowledged selection does not wait for telemetry');
        releaseTelemetry();
        heldTelemetry = undefined;
        await settle();

        heldWrite = { action: 'profile.apply', result: new Promise(resolve => (finishSave = resolve)) };
        mode('performance').click();
        assert.equal(mode('performance').getAttribute('aria-pressed'), 'true');
        assert.equal(mode('quiet').getAttribute('aria-pressed'), 'false');
        finishSave(false);
        await settle();
        assert.equal(mode('performance').getAttribute('aria-pressed'), 'false');
        assert.equal(mode('quiet').classList.contains('active'), true, 'a rejected save restores the previous confirmed mode');
        assert.match(w.document.body.textContent, /fixture rejected save/);

        heldWrite = undefined;
        const d = w.document;
        d.querySelector('[data-nav="curves"]').click();
        await settle();
        const cpu = d.querySelector('[data-curve="cpu"] svg[data-chart]');
        const cs = d.querySelector('[data-curve="case"] svg[data-chart]');
        const input = (svg, index, field) => svg.closest('[data-curve]').querySelector(`[data-i="${index}"][data-field="${field}"]`);
        for (const svg of [cpu, cs]) {
            Object.defineProperty(svg, 'clientWidth', { value: 500 });
            svg.getScreenCTM = () => ({ inverse: () => ({}) });
            // Real SVGPoint coordinates are prototype properties, not enumerable own properties.
            class SVGPointFixture {
                #x = 0;
                #y = 0;
                get x() { return this.#x; }
                get y() { return this.#y; }
                set x(value) { this.#x = value; }
                set y(value) { this.#y = value; }
                matrixTransform() { return this; }
            }
            svg.createSVGPoint = () => new SVGPointFixture();
            let held = null;
            svg.setPointerCapture = id => { held = id; };
            svg.hasPointerCapture = id => held === id;
            svg.releasePointerCapture = () => { held = null; };
        }
        assert.equal(cpu.querySelector('[data-drag-point]'), null, 'preset is read-only until Customize');
        d.querySelector('#unc-customize').click();
        const writes = () => calls.filter(c => c.action === 'profile.apply').length;
        const beforeDrag = writes();
        const send = (target, name, x, y, pointerId = 1) => {
            const e = new w.MouseEvent(name, { bubbles: true, cancelable: true, clientX: x, clientY: y });
            Object.defineProperties(e, { pointerId: { value: pointerId }, isPrimary: { value: true } });
            target.dispatchEvent(e);
        };
        for (const svg of [cpu, cs]) {
            const point = svg.querySelector('[data-drag-point="0"]');
            const x = Number(point.getAttribute('cx')), y = Number(point.getAttribute('cy'));
            const t = input(svg, 0, 'temp'), pct = input(svg, 0, 'pct');
            const before = [t.value, pct.value];
            send(point, 'pointerdown', x, y);
            send(svg, 'pointermove', x, y);
            send(svg, 'pointermove', x + 1, y + 1);
            send(svg, 'pointerup', x + 1, y + 1);
            assert.deepEqual([t.value, pct.value], before, 'clicking a point must not clear or edit its values');
            send(svg.querySelector('[data-drag-point="0"]'), 'pointerdown', x, y);
            assert.ok(svg.hasPointerCapture(1));
            send(svg, 'pointermove', x + 600, y - 500, 2);
            assert.notEqual(pct.value, '100', 'an unrelated pointer cannot move the curve');
            send(svg, 'pointermove', x + 600, y - 500);
            assert.equal(t.value, String(Number(input(svg, 1, 'temp').value) - 1), 'clamp before the next point');
            assert.equal(pct.value, '100', 'clamp duty');
            assert.equal(svg.querySelector('.point-hit[data-drag-point="0"]').getAttribute('cy'), '24', 'chart follows the drag');
            send(svg, 'pointermove', x + 1, y + 15);
            assert.ok(Number(pct.value) < 100, 'drag continues after the circles have been redrawn');
            send(svg, 'pointerup', x + 1, y + 15);
            assert.ok(!svg.hasPointerCapture(1));
            const after = pct.value;
            send(svg, 'pointermove', x, y + 40);
            assert.equal(pct.value, after, 'release stops editing');
        }
        assert.equal(writes(), beforeDrag, 'dragging only updates the draft');
        const curveFromRows = svg => [...svg.closest('[data-curve]').querySelectorAll('input[data-field="temp"]')]
            .map((temp, i) => `${temp.value}:${input(svg, i, 'pct').value}`).join(',');
        const cpuDraft = curveFromRows(cpu), caseDraft = curveFromRows(cs);
        d.querySelector('#unc-curves-save').click();
        await settle();
        assert.equal(writes(), beforeDrag + 1, 'one explicit curve save');
        assert.equal(fixture.profile.fan.mode, 'custom');
        assert.equal(fixture.profile.fan.cpu_curve, cpuDraft);
        assert.equal(fixture.profile.fan.case_curve, caseDraft);

        w.location.hash = '#led:overview';
        w.dispatchEvent(new w.HashChangeEvent('hashchange'));
        await settle();
        heldWrite = { action: 'led.patch', result: new Promise(resolve => (finishSave = resolve)) };
        assert.equal(effect('rainbow').disabled, false);
        effect('rainbow').click();
        assert.equal(effect('rainbow').classList.contains('is-saving'), false, 'no separate pending outline');
        assert.equal(effect('rainbow').classList.contains('active'), false);
        effect('temperature').click();
        finishSave(false);
        await settle();
        assert.equal(effect('rainbow').classList.contains('active'), false, 'a rejected effect must not appear active');
        assert.equal(calls.filter(c => c.action === 'led.patch').length, 1);

        let releaseBays;
        let releaseLEDStatus;
        heldBays = new Promise(resolve => (releaseBays = resolve));
        heldLEDStatus = new Promise(resolve => (releaseLEDStatus = resolve));
        heldWrite = undefined;
        effect('rainbow').click();
        await settle();
        assert.equal(effect('rainbow').classList.contains('active'), true, 'a saved effect highlights before any status or inventory read');
        releaseLEDStatus();
        heldLEDStatus = undefined;
        releaseBays();
        heldBays = undefined;
        await settle();
        assert.equal(effect('rainbow').classList.contains('active'), true, 'old physical status cannot overwrite a saved effect');
        effect('blink').click();
        await settle();
        assert.equal(effect('blink').classList.contains('active'), true, 'manual effect selection also follows the saved settings');
        assert.equal(effect('rainbow').classList.contains('active'), false);
        effect('rainbow').click();
        await settle();
        assert.equal(effect('rainbow').getAttribute('aria-pressed'), 'true', 'selected color animation');
        assert.equal(effect('blink').getAttribute('aria-pressed'), 'false', 'Rainbow cancels Blink');
        assert.equal(fixture.admin.led_settings.power_effect, 'none', 'the native apply must stop the old blink, not just hide it');
        assert.equal(effect('static').getAttribute('aria-pressed'), 'false', 'static is not a second effect');
        effect('temperature').click();
        await settle();
        assert.equal(effect('temperature').getAttribute('aria-pressed'), 'true');
        assert.equal(effect('rainbow').getAttribute('aria-pressed'), 'false');
        assert.equal(effect('blink').getAttribute('aria-pressed'), 'false', 'Temperature is exclusive');
        assert.equal(fixture.admin.led_settings.power_effect, 'none');
        effect('rainbow').click();
        await settle();
        assert.equal(effect('blink').getAttribute('aria-pressed'), 'false', 'leaving Temperature does not revive Blink');
        effect('off').click();
        await settle();
        assert.equal(effect('off').getAttribute('aria-pressed'), 'true');
        assert.equal(effect('rainbow').getAttribute('aria-pressed'), 'false');
        assert.equal(effect('blink').getAttribute('aria-pressed'), 'false', 'off should not falsely show a stored blink as active');
        effect('rainbow').click();
        await settle();
        assert.equal(effect('rainbow').getAttribute('aria-pressed'), 'true', 'selecting an effect after Off makes it visible');
        assert.notEqual(fixture.admin.led_settings.power_brightness, '0');
        w.document.querySelector('[data-nav="led:system"]').click();
        await settle();
        const shutdown = w.document.querySelector('#ulc-shutdown-test');
        const color = w.document.querySelector('#ulc-shutdown-color input[type="text"]');
        const countShutdownTest = () => calls.filter(c => c.action === 'led.shutdown.test').length;
        color.value = 'invalid';
        shutdown.click();
        await settle();
        assert.equal(countShutdownTest(), 0, 'invalid settings must not start a test with an old color');
        color.value = '#223344';
        heldWrite = { action: 'led.patch', result: Promise.resolve(false) };
        shutdown.click();
        await settle();
        assert.equal(countShutdownTest(), 0, 'a failed save must not start a test');
        heldWrite = undefined;
        color.value = '#223344';
        shutdown.click();
        await settle();
        assert.equal(countShutdownTest(), 1, 'a successful save still permits the confirmed test');
        assert.equal(fixture.admin.led_settings.shutdown_color, '34 51 68');
        w.ULC.show('overview');
        await settle();
        const lamp = w.document.querySelector('#ulc [data-view="overview"] [data-led="power"]');
        assert.match(lamp.title, /#[0-9A-F]{6}/);
        assert.equal(lamp.classList.contains('off'), false);
        const panel = fixture.snapshot.leds;
        fixture.snapshot.leds = {};
        w.ULC.show('overview');
        await settle();
        assert.doesNotMatch(lamp.title, /#[0-9A-F]{6}/, 'unavailable panel must not keep its last color tooltip');
        assert.equal(lamp.classList.contains('off'), true, 'clear stale glow from the missing reading');
        assert.equal(lamp.dataset.fx, undefined, 'clear stale animation');
        fixture.snapshot.leds = panel;
        w.ULC.show('overview');
        await settle();
        assert.match(lamp.title, /#[0-9A-F]{6}/);
        assert.equal(lamp.classList.contains('off'), false);
        telemetryOffline = true;
        w.ULC.show('overview');
        await settle();
        assert.doesNotMatch(lamp.title, /#[0-9A-F]{6}/, 'failed telemetry fetch clears stale color');
        assert.equal(lamp.classList.contains('off'), true);
        telemetryOffline = false;
        w.ULC.show('overview');
        await settle();
        assert.match(lamp.title, /#[0-9A-F]{6}/, 'live color returns after recovery');
        assert.deepEqual(errors, []);
        console.log('PASS native control activation, immediate selection feedback, confirmed saves and rejected write recovery');
    } finally {
        w.close();
    }
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
