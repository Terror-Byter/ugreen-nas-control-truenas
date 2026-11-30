const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const tick = () => new Promise(r => setImmediate(r));
(async () => {
    for (const name of ['monitor', 'admin']) {
        const dom = new JSDOM(fs.readFileSync('truenas/public/' + (name === 'monitor' ? 'index' : 'admin') + '.html', 'utf8'), {
            url: name === 'admin' ? 'https://nas/admin.html#settings' : 'https://nas/',
            runScripts: 'outside-only'
        });
        const w = dom.window,
            d = w.document;
        w.CSS ??= { escape: x => x };
        w.AbortSignal = AbortSignal;
        w.setTimeout = () => {};
        for (const id of [
            'display-language',
            'display-language-label',
            'native-disk-status',
            'panel-read',
            'panel-result',
            'power-read',
            'power-result',
            'power-mode',
            'power-confirm',
            'power-save',
            'led-discard',
            'mqtt-discard',
            'mqtt-test',
            'mqtt-test-result',
            'profile-export',
            'profile-export-draft',
            'profile-file'
        ])
            d.getElementById(id)?.remove();
        w.fetch = async url => ({
            ok: true,
            status: 200,
            json: async () =>
                url === 'status.php'
                    ? { observed_at: new Date().toISOString(), model: 'DXP4800 GT', fans: [], temperatures: [] }
                    : { ok: true, result: { settings: {}, services: {}, backups: [], led_settings: {}, settings_sha256: 'first' } }
        });
        for (const asset of ['i18n', name]) w.eval(fs.readFileSync('.build/truenas/' + asset + '.js', 'utf8'));
        await tick();
        await tick();
        if (name === 'monitor') assert.match(d.querySelector('#sample').textContent, /Online/);
        else {
            assert.equal(d.querySelector('#admin-connection').dataset.state, 'connected');
            assert.equal(d.querySelector('#admin-message').textContent, 'Done.');
        }
        dom.window.close();
    }
    console.log('PASS newer scripts tolerate previously cached monitor/admin markup');
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
