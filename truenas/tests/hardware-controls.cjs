const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const dom = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), { url: 'https://nas/admin.html#settings', runScripts: 'outside-only' });
const w = dom.window,
    d = w.document,
    calls = [];
w.setTimeout = () => {};
w.fetch = async (url, options) => {
    const body = options?.body ? JSON.parse(options.body) : null;
    if (body) calls.push(body);
    let result = { settings_sha256: 'revision', settings: {}, services: {}, backups: [], led_settings: {} };
    if (body?.action === 'panel.read') result = { power: 'released', reset: 'unreadable' };
    if (body?.action === 'power.read') result = { readable: false, last_set: null };
    if (body?.action === 'power.set') result = { readable: false, last_set: { mode: body.mode, time: 1000 } };
    return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
};
const tick = () => new Promise(r => setImmediate(r));
(async () => {
    w.eval(fs.readFileSync('.build/truenas/admin.js', 'utf8'));
    await tick();
    assert.equal(
        calls.some(c => c.action.startsWith('power.') || c.action === 'panel.read'),
        false,
        'no automatic hardware accesses'
    );
    d.querySelector('#panel-read').click();
    await tick();
    assert.match(d.querySelector('#panel-result').textContent, /Power: released.*Reset: unreadable/);
    d.querySelector('#power-read').click();
    await tick();
    assert.match(d.querySelector('#power-result').textContent, /No previous command.*readback is unavailable/);
    assert.equal(d.querySelector('#power-save').disabled, true);
    d.querySelector('#power-confirm').click();
    assert.equal(d.querySelector('#power-save').disabled, false);
    d.querySelector('#power-mode').value = 'on';
    d.querySelector('#power-mode').dispatchEvent(new w.Event('change'));
    assert.equal(d.querySelector('#power-save').disabled, true, 'changing the mode requires renewed review');
    d.querySelector('#power-confirm').click();
    d.querySelector('#power-save').click();
    await tick();
    assert.deepEqual(
        calls.find(c => c.action === 'power.set'),
        { action: 'power.set', mode: 'on', expected: 'revision', confirm: true }
    );
    assert.match(d.querySelector('#power-result').textContent, /Last sent: Power on.*readback is unavailable/);
    assert.equal(d.querySelector('#power-save').disabled, true);
    dom.window.close();
    console.log('PASS explicit panel read, honest AC-loss readback, revision-bound save and renewed confirmation');
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
