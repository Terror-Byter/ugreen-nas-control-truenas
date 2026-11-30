const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { JSDOM } = require(process.env.UNC_JSDOM);
const flush = () => new Promise(resolve => setTimeout(resolve, 20));
(async () => {
    const html = fs.readFileSync('truenas/public/index.html', 'utf8');
    const dom = new JSDOM(html, { url: 'https://nas/', runScripts: 'outside-only' });
    const w = dom.window,
        d = w.document;
    w.CSS ??= { escape: s => s };
    w.AbortSignal = AbortSignal;
    const snapshot = JSON.parse(execFileSync('php', ['truenas/tests/monitor.php', '--json']));
    Object.assign(snapshot, JSON.parse(execFileSync('php', ['truenas/tests/inventory.php', '--json'])));
    let poll,
        online = true;
    w.setTimeout = fn => {
        poll = fn;
    };
    w.fetch = async url => {
        if (!online) throw Error('offline');
        return { ok: true, json: async () => (url === 'status.php' ? snapshot : snapshot.history['1h']) };
    };
    for (const name of ['i18n', 'monitor']) w.eval(fs.readFileSync('.build/truenas/' + name + '.js', 'utf8'));
    await flush();
    assert.match(d.querySelector('#overview-cooling').textContent, /CPU fan/);
    assert.equal(d.querySelector('#readings').closest('section').hidden, true);
    w.location.hash = 'sensors';
    await flush();
    assert.equal(d.querySelector('#readings').closest('section').hidden, false);
    assert.equal(d.querySelector('.panels').hidden, true);
    assert.equal(d.querySelector('nav [data-page="sensors"]').getAttribute('aria-current'), 'page');
    w.location.hash = 'history';
    await flush();
    assert.equal(d.querySelector('#history-panel').hidden, false);
    assert.equal(d.querySelectorAll('#case').length, 1);
    online = false;
    await poll();
    await flush();
    assert.match(d.querySelector('#overview-cooling').textContent, /unavailable/);
    assert.doesNotMatch(d.querySelector('#overview-cooling').textContent, /977/);
    dom.window.close();

    const admin = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), {
        url: 'https://nas/admin.html?preset=full#fans',
        runScripts: 'outside-only'
    });
    const a = admin.window,
        ad = a.document,
        calls = [];
    a.fetch = async (url, options) => {
        calls.push(options?.body);
        return {
            ok: true,
            status: 200,
            json: async () => ({
                ok: true,
                result: { settings_sha256: 'saved', settings: {}, services: {}, backups: [], led_settings: { mode: 'status', night_enabled: '0' } }
            })
        };
    };
    a.eval(fs.readFileSync('.build/truenas/admin.js', 'utf8'));
    await flush();
    assert.equal(JSON.parse(ad.querySelector('#profile-json').value).fan.mode, 'full');
    assert.equal(ad.querySelector('#profile-apply').disabled, true);
    assert.ok(
        calls.every(body => !body || ['inputs.list', 'calibration.status'].includes(JSON.parse(body).action)),
        'opening a preset must not write to the NAS'
    );
    a.location.hash = 'night';
    await flush();
    assert.ok([...ad.querySelectorAll('[data-led-pages="night"]')].every(el => !el.hidden));
    assert.ok([...ad.querySelectorAll('[data-led-pages="led-settings"]')].every(el => el.hidden));
    const night = [...ad.querySelectorAll('[data-led-pages="night"] input')].find(el => el.type === 'checkbox');
    night.checked = true;
    night.dispatchEvent(new a.Event('input'));
    a.location.hash = 'alerts';
    await flush();
    a.location.hash = 'night';
    await flush();
    assert.equal(night.checked, true, 'navigation preserves unsaved fields');
    ad.querySelector('#led-form-use').click();
    assert.equal(JSON.parse(ad.querySelector('#led-json').value).night_enabled, '1');
    assert.ok(
        calls.every(body => !body || ['inputs.list', 'calibration.status'].includes(JSON.parse(body).action)),
        'editing and copying drafts must not save implicitly'
    );
    admin.window.close();
    console.log('PASS sidebar routing, stale overview clearing, preset drafts, LED page filtering and unsaved field preservation');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
