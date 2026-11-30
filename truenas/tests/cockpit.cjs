const fs = require('node:fs');
const assert = require('node:assert/strict');
const { JSDOM } = require(process.env.UNC_JSDOM);
const { cockpitMarkup } = require('../build-cockpit.ts');
const start = '<div class="unc" id="unc">';
const end = '<script src="upstream.js">';
assert.equal(cockpitMarkup('header' + start + 'body' + end), start + 'body');
assert.throws(() => cockpitMarkup('header' + end), /cockpit root/, 'missing parent markup must fail the build');
assert.throws(() => cockpitMarkup(end + start + 'body'), /script boundary/);

const html = fs.readFileSync('.build/truenas/cockpit/cockpit.html', 'utf8');
const bundle = fs.readFileSync('.build/truenas/cockpit/cockpit.js', 'utf8');
async function check(lang) {
    const dom = new JSDOM(html, { url: 'https://nas/cockpit.html', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    w.localStorage.setItem('ugreen-truenas-language', lang);
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    const fixture = require('./fixtures/cockpit.cjs')();
    if (lang === 'de' || lang === 'fr') {
        fixture.snapshot.control.watchdog_armed = true;
        fixture.snapshot.inventory.watchdog = { state: lang === 'de' ? 'not_effective' : 'armed', timeout: 300, interval: 60 };
    }
    if (lang === 'it') fixture.snapshot.control = null;
    const nvme = slot => fixture.snapshot.inventory.hardware.nvme.find(d => d.slot === slot);
    fixture.snapshot.nvme = [
        { id: nvme('m2-2').id, model: nvme('m2-2').model, composite: 43, extra: [] },
        { id: nvme('m2-1').id, model: lang === 'de' ? 'Different SSD' : nvme('m2-1').model, composite: 46, extra: [] }
    ];
    if (lang === 'it') fixture.snapshot.inventory.hardware.bays = null;
    if (lang === 'en') {
        const bay = fixture.snapshot.inventory.hardware.bays.find(b => b.present);
        bay.temp = null;
        fixture.commands['ui.bays'].bays = [{ bay: bay.bay, device: bay.device, standby: false, temp: 51.5 }];
    }
    if (lang === 'en') fixture.snapshot.dimm_temperatures = [{ slot: 2, celsius: 39.5 }];
    fixture.commands['inputs.list'].options.push({ spec: 'hdd', kind: 'hdd', label: 'HDD (hottest)', reading: 42, usable: true });
    const savedNightLevel = lang === 'en' ? '0' : lang === 'de' ? '19' : undefined;
    if (savedNightLevel !== undefined) {
        fixture.admin.led_settings.night_brightness = savedNightLevel;
        fixture.admin.services.led = 'active';
        fixture.commands['led.patch'] = fixture.admin;
    }
    const calls = [],
        errors = [];
    let holdLedPatch;
    w.fetch = async (url, options) => {
        let data;
        if (String(url).startsWith('status.php')) data = fixture.snapshot;
        else if (String(url).startsWith('history.php')) data = fixture.history;
        else {
            const body = JSON.parse(options.body);
            calls.push(body);
            if (lang === 'fr' && body.action === 'inputs.list')
                return { ok: false, status: 503, json: async () => ({ error: 'Sensor fixture unavailable' }) };            assert.ok(Object.hasOwn(fixture.commands, body.action), 'unexpected API action ' + body.action);
            if (body.action === 'led.patch') {
                if (holdLedPatch) await holdLedPatch;
                Object.assign(fixture.admin.led_settings, body.values);
            }
            data = { ok: true, result: fixture.commands[body.action] };
        }
        return { ok: true, status: 200, json: async () => structuredClone(data) };
    };
    w.structuredClone = structuredClone;
    w.ResizeObserver = class {
        observe() {}
        disconnect() {}
    };
    w.addEventListener('error', e => errors.push(e.message));
    try {
        w.eval(bundle);
        await new Promise(r => setTimeout(r, 100));
        assert.deepEqual(errors, []);
        assert.equal(w.document.documentElement.lang, lang);
        const portCredit = w.document.querySelector('[data-port-maintainer]');
        const upstreamCredit = w.document.querySelector('[data-upstream-maintainers]');
        assert.equal(portCredit.textContent.trim(), 'Terror-Byter, Mike (Sproxsie)');
        assert.equal(portCredit.querySelector('a').href, 'https://github.com/Terror-Byter', 'the first credit links to the repo owner');
        assert.match(upstreamCredit.textContent, /Alexander Schubert, Jens Thomas/);
        assert.notEqual(portCredit.previousElementSibling.textContent, upstreamCredit.previousElementSibling.textContent);

        const watchdog = w.document.querySelector('#unc-fm-watchdog');
        assert.ok(watchdog, 'watchdog card is rendered');
        if (lang === 'en') {
            assert.match(watchdog.textContent, /Not armed/);
            assert.match(watchdog.textContent, /reboot the NAS normally from TrueNAS/);
            assert.doesNotMatch(watchdog.textContent, /BIOS does not arm/);
            assert.equal(watchdog.querySelector('button'), null, 'no live arming or reboot control');
        } else if (lang === 'de' || lang === 'fr' || lang === 'it') {
            const key = lang === 'it' ? 'watchdog.none' : 'watchdog.state.' + (lang === 'de' ? 'not_effective' : 'armed');
            assert.ok(watchdog.textContent.includes(w.UNC_I18N[lang][key]), key);
        }

        if (lang === 'en') {
            const bay = w.document.querySelector('#unc-hero .unc-nbay.is-populated');
            assert.ok(bay.querySelector('.no + [data-bay-temperature] + .role + .size'), 'upstream order: bay, reading, drive name, capacity');
            assert.ok(bay.querySelector('[data-bay-temperature].hot, [data-bay-temperature].warm'), 'a high temperature retains the upstream warning tint');
            const allBays = [...w.document.querySelectorAll('#unc-hero .unc-nbay.is-populated')];
            const standby = allBays.find(b => b.querySelector('[data-bay-temperature].standby'));
            assert.ok(standby?.querySelector('.no + .info.standby + .role + .size'), 'known standby takes the same slot');
            assert.equal(standby.querySelector('.unc-temperature-value'), null, 'standby is not styled as a numeric temperature');
            assert.equal(bay.querySelector('.unc-temperature-value').textContent, '51.5 °C');
            assert.ok(bay.querySelector('.bar'), 'keep the LED bar distinct');
            assert.ok(w.document.querySelector('#unc-ov-net .unc-temperature-value') || w.document.querySelector('#unc-ov-net .unc-stat'), 'network still rendered');
        }
        assert.equal(w.document.querySelector('#unc-title').textContent.trim(), w.UNC_I18N[lang]['nav.overview']);
        for (const name of [
            'overview',
            'case',
            'sensors',
            'curves',
            'history',
            'safety',
            'led:overview',
            'led:drives',
            'led:schedules',
            'led:system',
            'panel',
            'settings',
            'feedback',
            'about'
        ]) {
            w.document.querySelector(`[data-nav="${name}"]`).click();
            await new Promise(r => setTimeout(r, 35));
            assert.deepEqual(errors, [], lang + ' ' + name);
            if (name === 'curves') {
                for (const group of ['cpu', 'case']) {
                    const selector = w.document.querySelector(`#unc-fi-${group}-src`);
                    if (lang === 'fr') {
                        const control = w.document.querySelector(`#unc-fi-${group}-miss`);
                        assert.ok(control && !control.disabled, 'sensor endpoint failure must leave the configured fallback editable');
                        assert.match(control.closest('.unc-fan-inputs').textContent, /Sensor fixture unavailable/);
                        assert.equal(w.document.querySelector(`[data-live="${group}"]`).hidden, true, 'no live reading during sensor outage');
                    } else {
                        assert.equal(selector.querySelectorAll('option[value="hdd"]').length, 1);
                    }
                    assert.equal(selector.value, 'auto', 'adding a source does not select it');
                }
                if (lang === 'en') {
                    const selector = w.document.querySelector('#unc-fi-case-src');
                    selector.value = 'max';
                    selector.dispatchEvent(new w.Event('change', { bubbles: true }));
                    assert.equal(w.document.querySelectorAll('[data-fi-part="hdd"][data-group="case"]').length, 1);
                    assert.equal(w.document.querySelector('[data-fi-part="hdd"][data-group="case"]').checked, false);
                }
            }
            if (name === 'led:schedules' && savedNightLevel !== undefined) {
                const d = w.document;
                const brightness = d.querySelector('#ulc-night-brightness');
                assert.equal(brightness.value, lang === 'en' ? '0' : '7', 'display native brightness as a percentage, including zero');
                const start = d.querySelector('#ulc-night-start');
                start.value = '21:00';
                start.dispatchEvent(new w.Event('change', { bubbles: true }));
                await new Promise(r => setTimeout(r, 35));
                assert.equal(calls.filter(c => c.action === 'led.patch').at(-1).values.night_brightness, savedNightLevel, 'changing the time must not alter the dim level');
                brightness.value = '40';
                brightness.dispatchEvent(new w.Event('change', { bubbles: true }));
                await new Promise(r => setTimeout(r, 35));
                assert.equal(calls.filter(c => c.action === 'led.patch').at(-1).values.night_brightness, '102', 'moving the slider still changes brightness');
                if (lang === 'en') {
                    let release;
                    holdLedPatch = new Promise(resolve => { release = resolve; });
                    start.value = '20:00';
                    start.dispatchEvent(new w.Event('change', { bubbles: true }));
                    await new Promise(r => setTimeout(r, 35));
                    const end = d.querySelector('#ulc-night-end');
                    end.value = '06:15';
                    end.dispatchEvent(new w.Event('change', { bubbles: true }));
                    d.querySelector('#ulc-night-card').contains(d.activeElement) && d.activeElement.blur();
                    holdLedPatch = undefined;
                    release();
                    await new Promise(r => setTimeout(r, 60));
                    const edits = calls.filter(c => c.action === 'led.patch').slice(-2);
                    assert.equal(edits[0].values.night_start, '20:00');
                    assert.equal(edits[1].values.night_end, '06:15', 'the first save must not overwrite the queued end-time edit');
                }
            }
            if (name === 'case') {
                if (lang === 'it') {
                    const bays = [...w.document.querySelectorAll('#unc-hero .unc-nbay .info.empty')];
                    assert.equal(bays.length, 4);
                    assert.ok(bays.every(bay => bay.textContent === '—'), 'unknown bay occupancy is not evidence of an empty bay');
                    assert.equal(w.document.querySelectorAll('#unc-drive-list .unc-dcard').length, 4);
                }
                assert.equal(w.document.querySelector('[data-host-os]').lastChild.textContent, 'TRUENAS');
                assert.equal(w.document.querySelector('[data-ram-temp="1"]'), null, 'no badge for sensorless RAM');
                const ram = w.document.querySelector('[data-ram-temp="2"]');
                if (lang === 'en') {
                    assert.match(ram.textContent, /39.5/);
                    assert.equal(ram.querySelector('rect').getAttribute('y'), '7');
                } else assert.equal(ram, null, 'no fake temperature when API omits sensors');
                for (const [slot, celsius, y] of [[1, 46, 409], [2, 43, 501]]) {
                    const badge = w.document.querySelector(`[data-m2-temp="${slot}"]`);
                    if (lang === 'de' && slot === 1) {
                        assert.equal(badge.textContent, '—', 'an ID reused by a different model must not inherit the other SSD temperature');
                        continue;
                    }
                    assert.match(badge.textContent, new RegExp(String(celsius)), 'temperature matched by controller ID and model, not response order');
                    assert.equal(badge.querySelector('rect').getAttribute('x'), '100');
                    assert.equal(badge.querySelector('rect').getAttribute('y'), String(y));
                }
            }
        }
        for (const element of w.document.querySelectorAll('[data-i18n]')) assert.ok(!element.textContent.includes('Unraid'), lang + ' ' + element.dataset.i18n);
        assert.ok(calls.length > 0);
    } finally {
        w.close();
    }
}
(async () => {
    for (const lang of ['en', 'de', 'es', 'fr', 'it', 'nl', 'zh']) await check(lang);
    console.log('PASS original page routes in seven languages, native adapter readings and no implicit mutations');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
