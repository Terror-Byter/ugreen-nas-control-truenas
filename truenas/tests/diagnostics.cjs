// Exercise the download button and inspect the resulting Markdown, including absent telemetry.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM || 'jsdom');
const fixture = file => JSON.parse(execFileSync('php', ['truenas/tests/' + file, '--json']));
const snapshot = { ...fixture('monitor.php'), ...fixture('inventory.php') };
Object.assign(snapshot.inventory.system, { hostname: 'private-host', bios: 'GT BIOS', kernel: 'fixture-kernel' });
Object.assign(snapshot.inventory.hardware.bays[0], { id: 'private-drive-serial' });
snapshot.inventory.hardware.net = [{ name: 'enxaabbccddeeff', link: true, speed_mbit: 2500, ip: '10.0.0.99' }];
Object.assign(snapshot.inventory.hardware.nvme[0], {
    pci_path: ['0000:00:01.6', '0000:0c:00.0'],
    namespaces: [{ id: 'nvme0n1', size_bytes: 500000000000, nguid: 'private-nguid' }]
});
snapshot.temperatures.push({ driver: 'enxaabbccddeeff', channel: 'temp1', label: 'PHY Temperature', celsius: 48 });
snapshot.control = { watchdog_armed: false, firmware_curve: { fan1: true, fan3: false }, duty_percent: { fan1: 99, fan3: 0 } };
snapshot.inventory.watchdog = { state: 'off', timeout: 0, interval: 0 };
snapshot.inventory.daemon.unapplied = 'cpu_hot';
snapshot.inventory.daemon.conflict = ['Other controller'];
snapshot.inventory.profile.secret = 'private-key';

async function check(sample, simulated) {
    const dom = new JSDOM(fs.readFileSync('truenas/public/index.html', 'utf8'), { runScripts: 'outside-only' });
    const w = dom.window;
    try {
        const d = w.document;
        w.CSS ??= { escape: value => value };
        w.fetch = async () => ({ ok: true, json: async () => sample });
        w.AbortSignal = AbortSignal;
        if (simulated) {
            const fixture = d.createElement('script');
            fixture.type = 'application/json';
            fixture.id = 'offline-snapshot';
            fixture.textContent = JSON.stringify(sample);
            d.body.append(fixture);
        }
        let blob;
        w.URL.createObjectURL = value => {
            blob = value;
            return 'blob:diag';
        };
        w.HTMLAnchorElement.prototype.click = function () {
            assert.equal(this.download, 'diag.md');
            assert.equal(this.href, 'blob:diag');
        };
        for (const name of ['i18n', 'monitor']) w.eval(fs.readFileSync('.build/truenas/' + name + '.js', 'utf8'));
        await new Promise(resolve => setImmediate(resolve));
        d.querySelector('#download').click();
        assert.equal(blob.type, 'text/markdown');
        return await new Promise((resolve, reject) => {
            const reader = new w.FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsText(blob);
        });
    } finally {
        w.close();
    }
}
(async () => {
    const report = await check(snapshot, false);
    for (const value of [
        'Live readings',
        'Fixture CPU',
        'fixture-kernel',
        'GT BIOS',
        '16384 MiB',
        'Fixture SATA',
        'Fixture NVMe',
        'PCIe 0000:00:01.6 → 0000:0c:00.0',
        'NVMe namespace = nvme0n1 · 500000000000 bytes',
        '2500 Mbit/s',
        '977 RPM · firmware curve',
        '0 RPM · manual · 0% observed duty',
        'fan1 requested duty = 40%',
        'Unapplied emergency = cpu_hot',
        'Fan control yielded to = Other controller',
        'Detected conflict = Fixture tool · module · fan',
        'Controller watchdog = off',
        'Watchdog service = off',
        'power = on · 180/255 · RGB 255, 255, 255'
    ])
        assert.ok(report.includes(value), value);
    assert.doesNotMatch(report, /private-|enxaabbccddeeff|10\.0\.0\.99|99% observed duty/);
    const missing = await check({ ...snapshot, inventory: null, control: null, fans: [], leds: {} }, true);
    assert.match(missing, /Simulated readings/);
    assert.match(missing, /Controller watchdog = unavailable/);
    assert.match(missing, /Bay inventory = unavailable/);
    assert.match(missing, /Detected conflicts = unavailable/);
    assert.doesNotMatch(missing, /Fixture tool|undefined|97[79] RPM/);
    console.log('PASS diag.md download, firmware and manual telemetry, inventory, omissions and missing readings');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
