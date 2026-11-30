const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const dom = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), { url: 'https://nas/admin.html#settings', runScripts: 'outside-only' });
const w = dom.window,
    d = w.document,
    calls = [];
w.setTimeout = () => {};
let state = {
    settings_sha256: 'first',
    settings: { mqtt_host: 'saved.example', mqtt_password_set: true },
    services: {},
    backups: [],
    led_sha256: 'led-first',
    led_settings: { mode: 'manual', power_color: '255 255 255' }
};
w.fetch = async (url, options) => {
    const body = options?.body ? JSON.parse(options.body) : null;
    if (body) calls.push(body);
    if (body?.action === 'settings.patch') state = { ...state, settings_sha256: 'next', settings: { ...state.settings, ...body.values } };
    return { ok: true, status: 200, json: async () => ({ ok: true, result: state }) };
};
const tick = () => new Promise(r => setImmediate(r));
(async () => {
    w.eval(fs.readFileSync('.build/truenas/admin.js', 'utf8'));
    await tick();
    d.querySelector('#mqtt_host').value = 'draft.example';
    d.querySelector('#mqtt_pass').value = 'fixture-password';
    const color = d.querySelector('[data-led-key="power_color"]');
    color.value = '#ff0000';
    color.dispatchEvent(new w.Event('input'));
    d.querySelector('#fan-save').click();
    await tick();
    assert.equal(d.querySelector('#mqtt_host').value, 'draft.example');
    assert.equal(d.querySelector('#mqtt_pass').value, 'fixture-password');
    assert.equal(d.querySelector('[data-led-key="power_color"]'), color, 'unrelated saves retain the LED editor and focusable controls');
    assert.equal(color.value, '#ff0000');
    const leaving = new w.Event('beforeunload', { cancelable: true });
    w.dispatchEvent(leaving);
    assert.equal(leaving.defaultPrevented, true);
    d.querySelector('#mqtt-save').click();
    await tick();
    assert.equal(d.querySelector('#mqtt_pass').value, '', 'clear password draft only after its own successful save');
    assert.equal(color.value, '#ff0000');
    state = { ...state, led_sha256: 'externally-changed' };
    d.querySelector('#admin-reload').click();
    await tick();
    d.querySelector('#led-save').click();
    await tick();
    assert.equal(calls.find(c => c.action === 'led.patch').expected, 'led-first', 'retained drafts must not adopt a newer LED revision');
    d.querySelector('#mqtt_host').value = 'discard.example';
    d.querySelector('#mqtt-discard').click();
    await tick();
    assert.equal(d.querySelector('#mqtt_host').value, 'draft.example');
    dom.window.close();
    console.log('PASS unrelated saves preserve MQTT/password/LED drafts, unload protection and LED revision binding');
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
