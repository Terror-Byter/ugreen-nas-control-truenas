const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const flush = () => new Promise(r => setImmediate(r));
(async () => {
    const dom = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), { url: 'https://nas/admin.html#fans', runScripts: 'outside-only' });
    const w = dom.window,
        d = w.document,
        timers = new Map(),
        calls = [];
    w.AbortSignal = AbortSignal;
    w.setTimeout = (fn, ms) => {
        timers.set(ms, fn);
        return ms;
    };
    let offline = false;
    let calibration = {
        fan1: [
            [20, 600],
            [50, 1500],
            [100, 3000]
        ]
    };
    let inventoryFresh = true;
    const inputs = {
        ok: true,
        options: [
            { spec: 'auto', kind: 'auto', label: 'auto', reading: 27, usable: true },
            { spec: 'cpu', kind: 'cpu', label: 'CPU', reading: 54, usable: true },
            { spec: 'nvme', kind: 'nvme', label: 'NVMe', reading: 40, usable: true }
        ],
        disks: [{ name: 'nvme0', temp: 40, nvme: true, standby: false }, { name: 'disk1', temp: 80, nvme: false, standby: true }],
        groups: {}
    };
    w.fetch = async (url, options) => {
        if (url === 'status.php') {
            if (offline) throw Error('offline');
            return {
                ok: true,
                json: async () => ({
                    observed_at: new Date().toISOString(),
                    sources: { tach: { state: 'fresh' }, inventory: { state: inventoryFresh ? 'fresh' : 'expired' } },
                    fans: [{ channel: 'fan1', rpm: 1234 }],
                    control: { firmware_curve: { fan1: false }, duty_percent: { fan1: 45 } },
                    inventory: { daemon: { cpu_temp: 54 }, calibration }
                })
            };
        }
        const body = options?.body ? JSON.parse(options.body) : {};
        calls.push(body);
        const result =
            body.action === 'inputs.list'
                ? inputs
                : body.action === 'profile.export'
                  ? { fan: { cpu_curve: '30:25,90:100', case_curve: '30:30,60:100', cpu_input: 'cpu', future: 'keep' } }
                  : body.action === 'profile.preview'
                    ? { token: 'x', settings_sha256: 's' }
                    : { settings: {}, services: {}, backups: [], led_settings: {}, settings_sha256: 's' };
        return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
    };
    for (const name of ['i18n', 'admin']) w.eval(fs.readFileSync('.build/truenas/' + name + '.js', 'utf8'));
    await flush();
    await flush();
    assert.match(d.querySelector('#curve-chart').textContent, /1234 rpm/);
    assert.ok(d.querySelector('#curve-chart .now-dot'));
    assert.ok(d.querySelector('#curve-chart .rpm-axis'));
    assert.match(d.querySelector('[data-rpm-point="0"]').textContent, /750 rpm/);
    assert.equal(d.querySelectorAll('#curve-calibration tbody tr').length, 3);
    assert.match(d.querySelector('#curve-calibration caption').textContent, /CPU fan/);
    assert.match(d.querySelector('#curve-calibration').textContent, /600–3000 rpm measured · 3 samples/);
    calibration = {
        fan1: [
            [20, 600],
            [50, 500],
            [100, 3000]
        ]
    };
    await timers.get(5000)();
    await flush();
    assert.equal(d.querySelector('#curve-chart .rpm-axis'), null, 'non-monotonic samples have no inverse RPM axis');
    assert.equal(d.querySelectorAll('#curve-calibration tbody tr').length, 3, 'raw measurements remain visible');
    calibration = {
        fan1: [
            [20, 600],
            [20, 700]
        ]
    };
    await timers.get(5000)();
    await flush();
    assert.match(d.querySelector('#curve-calibration').textContent, /No valid calibration/);
    calibration = {
        fan1: [
            [20, 600],
            [50, 1500],
            [100, 3000]
        ]
    };
    inventoryFresh = false;
    await timers.get(5000)();
    await flush();
    assert.equal(d.querySelector('#curve-chart .rpm-axis'), null, 'stale inventory clears the calibration axis');
    inventoryFresh = true;

    const source = d.querySelector('[data-fan-key="cpu_input"]');
    const picker = source.closest('.tn-sensor-picker');
    const select = picker.querySelector('select');
    assert.equal(select.querySelector('option[value=auto]').textContent, 'Automatic');
    select.value = 'disk_max';
    select.dispatchEvent(new w.Event('change'));
    const sleeping = picker.querySelector('input[value=disk1]').parentElement;
    assert.match(sleeping.textContent, /standby/i, 'standby disk does not advertise a cached temperature as live');
    assert.doesNotMatch(sleeping.textContent, /80/);
    assert.match(picker.querySelector('input[value=nvme0]').parentElement.textContent, /40/);
    select.value = 'max';
    select.dispatchEvent(new w.Event('change'));
    for (const check of picker.querySelectorAll('input[type=checkbox]')) {
        check.checked = true;
        check.dispatchEvent(new w.Event('change'));
    }
    assert.equal(source.value, 'max:cpu|nvme');
    offline = true;
    await timers.get(5000)();
    await flush();
    assert.doesNotMatch(d.querySelector('#curve-chart').textContent, /1234 rpm/);
    assert.equal(d.querySelector('#curve-chart .now-dot'), null);
    await timers.get(15000)();
    await flush();
    assert.equal(source.value, 'max:cpu|nvme');
    d.querySelector('#profile-preview').click();
    await flush();
    const preview = calls.find(c => c.action === 'profile.preview');
    assert.equal(preview.profile.fan.cpu_input, 'max:cpu|nvme');
    assert.equal(preview.profile.fan.future, 'keep');
    assert.equal(
        calls.some(c => ['profile.apply', 'service.start'].includes(c.action)),
        false
    );
    d.querySelector('#profile-json').value = JSON.stringify({ fan: { mode: 'bios' } });
    d.querySelector('#curve-load').click();
    offline = false;
    await timers.get(5000)();
    await flush();
    assert.match(d.querySelector('#curve-chart').textContent, /1234 rpm/);
    assert.equal(d.querySelector('#curve-chart .curve'), null, 'no fabricated BIOS curve');
    dom.window.close();
    console.log('PASS live measured RPM/duty, stale overlay clearing, graphical mixed-source selection, polling draft preservation and preview-only saves');
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
