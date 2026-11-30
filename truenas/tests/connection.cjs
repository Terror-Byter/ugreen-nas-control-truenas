const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const flush = () => new Promise(r => setImmediate(r));
(async () => {
    const dom = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), { url: 'https://nas/admin.html#led-settings', runScripts: 'outside-only' });
    const w = dom.window,
        d = w.document;
    let reads = 0,
        writes = 0,
        offline = false;
    w.fetch = async (url, options) => {
        if (url === 'status.php') throw Error('telemetry offline');
        const body = options?.body ? JSON.parse(options.body) : null;
        if (body?.action === 'inputs.list') return { ok: true, status: 200, json: async () => ({ ok: true, result: { options: [], disks: [] } }) };
        if (!body) {
            reads++;
            if (reads === 1 || offline) throw TypeError('Failed to fetch');
        }
        if (body?.action === 'led.patch') {
            writes++;
            throw TypeError('Failed to fetch');
        }
        return {
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                result: {
                    settings: {},
                    services: { led: 'active' },
                    backups: [],
                    settings_sha256: 's',
                    led_sha256: 'l',
                    led_settings: { mode: 'manual', power_color: '255 255 255' }
                }
            })
        };
    };
    for (const name of ['i18n', 'admin']) w.eval(fs.readFileSync('.build/truenas/' + name + '.js', 'utf8'));
    await flush();
    await flush();
    assert.equal(reads, 2, 'one read-only recovery attempt');
    assert.equal(d.querySelector('#admin-connection').dataset.state, 'connected');
    const color = d.querySelector('[data-led-key=power_color]');
    color.value = '#ff0000';
    color.dispatchEvent(new w.Event('input'));
    assert.match(d.querySelector('#led-draft-state').textContent, /Unsaved/);
    d.querySelector('#led-save').click();
    await flush();
    assert.equal(writes, 1, 'a write must never be automatically retried');
    assert.equal(color.value, '#ff0000', 'failed writes preserve graphical drafts');
    assert.match(d.querySelector('#admin-message').textContent, /may have reached the NAS/);
    assert.equal(d.querySelector('#admin-connection').dataset.state, 'offline');
    const powerButton = [...d.querySelectorAll('.tn-led-channel-links button')].find(b => b.textContent === 'Power');
    powerButton.click();
    assert.equal(d.querySelector('#led-channel-power').open, true);
    assert.equal(writes, 1, 'channel navigation is browser-only');
    offline = true;
    d.querySelector('#admin-reload').click();
    await flush();
    assert.match(d.querySelector('#admin-message').textContent, /draft is kept/);
    assert.equal(color.value, '#ff0000');
    dom.window.close();
    console.log('PASS transient read recovery, no write retry, uncertain-save feedback, preserved drafts and browser-only LED channel navigation');
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
