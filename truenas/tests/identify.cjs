const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const dom = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), { url: 'https://nas/admin.html#led-settings', runScripts: 'outside-only' });
const w = dom.window,
    d = w.document,
    calls = [];
w.setTimeout = () => {};
w.fetch = async (url, options) => {
    const body = options?.body ? JSON.parse(options.body) : null;
    if (body) calls.push(body);
    return {
        ok: true,
        status: 200,
        json: async () => ({
            ok: true,
            result:
                body?.action === 'led.identify'
                    ? { bay: body.bay, seconds: 15 }
                    : { settings_sha256: 'fan', led_sha256: 'led', settings: {}, led_settings: {}, services: {}, backups: [] }
        })
    };
};
const tick = () => new Promise(r => setImmediate(r));
(async () => {
    w.eval(fs.readFileSync('.build/truenas/admin.js', 'utf8'));
    await tick();
    await tick();
    assert.equal(
        calls.some(c => c.action.startsWith('led.identify')),
        false
    );
    assert.equal(d.querySelector('#identify-start').disabled, true);
    d.querySelector('#identify-ready').click();
    assert.equal(d.querySelector('#identify-start').disabled, false);
    d.querySelector('#identify-bay').value = 'disk2';
    d.querySelector('#identify-bay').dispatchEvent(new w.Event('change'));
    assert.equal(d.querySelector('#identify-start').disabled, true);
    d.querySelector('#identify-ready').click();
    d.querySelector('#identify-start').click();
    await tick();
    assert.deepEqual(
        calls.find(c => c.action === 'led.identify'),
        { action: 'led.identify', bay: 'disk2', expected: 'led', confirm: true }
    );
    assert.equal(d.querySelector('#identify-start').disabled, true);
    assert.equal(d.querySelector('#identify-ready').checked, false);
    d.querySelector('#identify-stop').click();
    await tick();
    assert.deepEqual(
        calls.find(c => c.action === 'led.identify.stop'),
        { action: 'led.identify.stop', bay: 'disk2' }
    );
    assert.equal(d.querySelector('#identify-start').disabled, true);
    dom.window.close();
    console.log('PASS bay identification requires renewed observation, binds revision, permits cancellation and never runs automatically');
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
