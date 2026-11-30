// Run with the browser bundles in .build/truenas and jsdom available to Node.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM || 'jsdom');
const fixture = file => JSON.parse(execFileSync('php', ['truenas/tests/' + file, '--json']));
const extra = fixture('inventory.php');
const snapshot = { ...fixture('monitor.php'), ...extra };
const html = fs.readFileSync('truenas/public/index.html', 'utf8');
const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window,
    d = w.document;
w.CSS ??= { escape: s => s };
w.AbortSignal = AbortSignal;
let delayHour,
    next,
    online = true,
    current = snapshot;
w.setTimeout = fn => {
    next = fn;
};
w.fetch = async url => {
    if (!online) throw Error('offline');
    if (url === 'status.php') return { ok: true, json: async () => current };
    const range = new URL(url, 'https://example.test').searchParams.get('range');
    assert.ok(['1h', '24h'].includes(range));
    if (range === '1h' && delayHour) await delayHour;
    return { ok: true, json: async () => extra.history[range] };
};
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
    for (const name of ['i18n', 'monitor']) w.eval(fs.readFileSync('.build/truenas/' + name + '.js', 'utf8'));
    await tick();
    assert.equal(d.querySelector('#rear-label').textContent, 'Rear');
    assert.equal(d.querySelectorAll('#rear .r-lan').length, 2);
    assert.equal(d.querySelectorAll('#case .unc-nbay:not(.empty)').length, 1);
    assert.match(d.querySelector('#system').textContent, /Fixture CPU/);
    assert.match(d.querySelector('#inside').textContent, /Fixture NVMe/);
    assert.match(d.querySelector('#inside').textContent, /Fixture RAM/);
    assert.match(d.querySelector('#readings').textContent, /Fixture SATA/);
    const sensorlessLink = d.querySelector('[data-group="net"] [title="eth1"]');
    assert.ok(sensorlessLink && sensorlessLink.textContent.includes('eth1'));
    assert.equal(sensorlessLink.querySelectorAll('.unc-t').length, 0);
    assert.match(d.querySelector('#safety').textContent, /88 °C/);
    assert.match(d.querySelector('#safety').textContent, /Custom curve/);
    assert.match(d.querySelector('#safety').textContent, /22:00 – 06:00/);
    assert.match(d.querySelector('#safety').textContent, /25% \/ 900/);
    assert.match(d.querySelector('#leds').textContent, /Power.*180|Power.*255/);
    assert.match(d.querySelector('#system').textContent, /Fixture tool · fans · driver loaded/);
    assert.match(d.querySelector('#safety').textContent, /follows NVMe · 35 °C/);
    const health = d.querySelector('#source-health');
    current = { ...snapshot, sources: { tach: { state: 'fresh', age_seconds: 1 }, panel: { state: 'expired', age_seconds: 32 }, inventory: null } };
    await next();
    await tick();
    assert.equal(health.hidden, false);
    assert.match(health.textContent, /Fan controllerFresh.*1 sec/);
    assert.match(health.textContent, /Front-panel LEDsExpired.*32 sec/);
    assert.match(health.textContent, /Hardware inventoryReading unavailable/);
    const alert = d.querySelector('#cooling-alert');
    assert.equal(alert.hidden, true);
    current = {
        ...snapshot,
        inventory: {
            ...snapshot.inventory,
            daemon: {
                ...snapshot.inventory.daemon,
                cpu_temp: 47,
                quiet_active: true,
                cap: 42,
                job: 'parity',
                missing_sources: ['gpu', 'nic']
            }
        }
    };
    await next();
    await tick();
    const safety = d.querySelector('#safety');
    assert.match(safety.textContent, /CPU · Temperature47 °C/);
    assert.match(safety.textContent, /Quiet hours cap42 %/);
    assert.match(safety.textContent, /Parity check running/);
    assert.match(safety.textContent, /GPU \(not available\)/);
    assert.match(safety.textContent, /Network \(not available\)/);
    w.UNC_TEMP_UNIT = 'f';
    w.UNC_TEMP_BOTH = true;
    current.inventory.profile = { ...current.inventory.profile, nvme_offset: '5', disk_crit: 'unknown', cpu_curve: '40:30,60:70' };
    await next();
    await tick();
    assert.match(safety.textContent, /CPU · Temperature117 °F \(47 °C\)/);
    assert.match(safety.textContent, /follows NVMe · 95 °F \(35 °C\)/);
    assert.match(safety.textContent, /190 °F \(88 °C\)/);
    assert.match(safety.textContent, /NVMe offset9 °F \(5 °C\)/);
    assert.match(safety.textContent, /Hard disksunknown/);
    assert.match(safety.textContent, /°C \/ %40:30,60:70/);
    w.UNC_TEMP_UNIT = 'c';
    w.UNC_TEMP_BOTH = false;
    current = {
        ...snapshot,
        inventory: {
            ...snapshot.inventory,
            daemon: {
                mode: 'custom',
                conflict: ['Controller A'],
                unapplied: 'cpu_hot',
                targets: {}
            }
        }
    };
    await next();
    await tick();
    assert.equal(alert.hidden, false);
    assert.match(alert.textContent, /CPU reached the emergency limit/);
    assert.match(alert.textContent, /fans were not set to 100 %.*Controller A/);
    assert.match(d.querySelector('#safety').textContent, /Controller A also controls/);
    current = { ...snapshot, inventory: { ...snapshot.inventory, daemon: null } };
    await next();
    await tick();
    assert.equal(alert.hidden, true);
    assert.equal(alert.textContent, '');
    assert.doesNotMatch(safety.textContent, /47 °C|Quiet hours cap|Parity check running|GPU \(not available\)/);
    const repeated = { ...snapshot.inventory.hardware.memory[0], locator: 'DIMM 0', configured_mt: 2667 };
    current = { ...snapshot, inventory: { ...snapshot.inventory, hardware: { ...snapshot.inventory.hardware, memory: [repeated, repeated] } } };
    await next();
    await tick();
    assert.doesNotMatch(d.querySelector('#inside').textContent, /Fixture RAM/);
    assert.equal((d.querySelector('#system').textContent.match(/2667 MT\/s/g) || []).length, 2);
    const original = Date.parse(snapshot.observed_at);
    current = { ...snapshot, observed_at: new Date(original + 5000).toISOString(), traffic: { enp4s0: { rx: '9007199255365993', tx: '12345' }, eth99: { rx: '0', tx: '0' } } };
    await next();
    await tick();
    assert.match(d.querySelector('#system').textContent, /RX 1 · TX 0 Mbit/);
    current = { ...snapshot, observed_at: new Date(original + 10000).toISOString(), traffic: { enp4s0: { rx: '9007199255990993', tx: '12345' }, eth99: null } };
    await next();
    await tick();
    assert.match(d.querySelector('#system').textContent, /RX 1 · TX 0 Mbit/, 'one missing traffic row must not clear valid telemetry');
    assert.match(d.querySelector('#system').textContent, /Fixture CPU/);
    current = { ...snapshot, observed_at: new Date(original + 15000).toISOString(), traffic: { enp4s0: { rx: '0', tx: '0' } } };
    await next();
    await tick();
    assert.doesNotMatch(d.querySelector('#system').textContent, /RX /);
    let exported;
    w.URL.createObjectURL = blob => {
        exported = blob;
        return 'blob:fixture';
    };
    w.URL.revokeObjectURL = () => {};
    w.HTMLAnchorElement.prototype.click = function () {
        assert.equal(this.download, 'diag.md');
    };
    const pollAgain = next;
    d.querySelector('#download').click();
    assert.ok(exported instanceof w.Blob);
    next = pollAgain;
    const panel = d.querySelector('#history-panel');
    panel.open = true;
    panel.dispatchEvent(new w.Event('toggle'));
    await tick();
    assert.equal(panel.querySelectorAll('svg.unc-hist-svg polyline.rpmline').length, 1);
    assert.match(panel.querySelector('.unc-hist-table tbody').textContent, /971/);
    assert.match(panel.querySelector('[data-legend]').textContent, /CPU/);
    assert.ok(panel.querySelector('svg[aria-label]'));
    panel.querySelector('[data-range="24h"]').click();
    await tick();
    assert.match(panel.textContent, /daemon is not running/);
    let finish;
    delayHour = new Promise(resolve => {
        finish = resolve;
    });
    panel.querySelector('[data-range="1h"]').click();
    panel.querySelector('[data-range="24h"]').click();
    await tick();
    finish();
    await tick();
    assert.match(panel.querySelector('[data-body]').textContent, /daemon is not running/);
    assert.equal(panel.querySelector('svg.unc-hist-svg'), null);
    online = false;
    await next();
    await tick();
    assert.equal(health.hidden, true);
    assert.equal(health.textContent, '');
    assert.equal(d.querySelectorAll('#case .unc-nbay:not(.empty)').length, 0);
    assert.doesNotMatch(d.querySelector('#inside').textContent, /Fixture NVMe|Fixture RAM/);
    assert.doesNotMatch(d.querySelector('#safety').textContent, /88 °C/);
    online = true;
    current = { ...snapshot, inventory: null };
    await next();
    await tick();
    assert.equal(d.querySelectorAll('#case .unc-nbay').length, 4);
    assert.doesNotMatch(d.querySelector('#inside').textContent, /empty/i);
    const bayLabels = () => Array.from(d.querySelectorAll('#case .unc-nbay .info'), node => node.textContent);
    assert.deepEqual(bayLabels(), ['—', '—', '—', '—']);
    const emptyBays = [1, 2, 3, 4].map(bay => ({ bay, present: false }));
    const withBays = bays => ({ ...snapshot, nvme: [], inventory: { ...snapshot.inventory, hardware: { ...snapshot.inventory.hardware, bays } } });
    current = withBays(emptyBays);
    await next();
    await tick();
    assert.deepEqual(bayLabels(), ['empty', 'empty', 'empty', 'empty']);
    assert.match(d.querySelector('#case-note').textContent, /SATA.*not detected/);
    const withNVMe = nvme => ({
        ...withBays(emptyBays),
        inventory: { ...snapshot.inventory, hardware: { ...snapshot.inventory.hardware, bays: emptyBays, nvme } }
    });
    const mapped = {
        ...snapshot.inventory.hardware.nvme[0],
        pci_path: ['0000:00:01.6', '0000:0c:00.0'],
        namespaces: [
            { id: 'nvme0n1', size_bytes: 500000000000 },
            { id: 'nvme0n2', size_bytes: null }
        ]
    };
    const unmapped = { ...mapped, id: 'nvme2', model: 'Unmapped SSD', slot: 'pcie', namespaces: [] };
    current = withNVMe([mapped, unmapped]);
    await next();
    await tick();
    assert.deepEqual(bayLabels(), ['—', '—', '—', '—']);
    assert.match(d.querySelector('#system').textContent, /0000:00:01.6 → 0000:0c:00.0/);
    assert.match(d.querySelector('#system').textContent, /nvme0n1500 GB.*nvme0n2—/);
    assert.match(d.querySelector('#system').textContent, /Unmapped SSD/);
    assert.doesNotMatch(d.querySelector('#inside').textContent, /Unmapped SSD/);
    current = withNVMe([mapped, { ...unmapped, slot: mapped.slot }]);
    await next();
    await tick();
    assert.doesNotMatch(d.querySelector('#inside').textContent, /Fixture NVMe|Unmapped SSD/);
    current = withBays([emptyBays[2]]);
    await next();
    await tick();
    assert.deepEqual(bayLabels(), ['—', '—', 'empty', '—']);
    assert.match(d.querySelector('#case-note').textContent, /Bay 3.*empty/);
    current = snapshot;
    await next();
    await tick();
    assert.match(d.querySelector('#inside').textContent, /Fixture NVMe/);
    console.log('PASS chassis, SATA, DIMMs, safety, history plot, range switch, missing inventory and polling recovery');
})()
    .catch(e => {
        console.error(e);
        process.exitCode = 1;
    })
    .finally(() => w.close());
