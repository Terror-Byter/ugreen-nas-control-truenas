const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const fixture = require('./fixtures/cockpit.cjs')();
const dom = new JSDOM(fs.readFileSync('.build/truenas/cockpit/cockpit.html', 'utf8'), {
    url: 'https://nas/cockpit.html', runScripts: 'outside-only', pretendToBeVisual: true
});
const w = dom.window;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let visible = true, focused = true, failStatus = false, probe = 'reachable', probes = 0;
Object.defineProperty(w.document, 'visibilityState', { get: () => visible ? 'visible' : 'hidden' });
w.document.hasFocus = () => focused;
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
w.ResizeObserver = class { observe() {} disconnect() {} };
w.structuredClone = structuredClone;
w.fetch = async (url, options) => {
    if (url === 'cockpit.html') {
        assert.equal(options.method, 'HEAD');
        probes++;
        if (probe === 'unreachable') throw new Error('network unavailable');
        return { status: probe === 'auth' ? 401 : 200, ok: probe !== 'auth' };
    }
    if (url === 'status.php') {
        if (failStatus) throw new Error('telemetry unavailable');
        return { ok: true, json: async () => structuredClone(fixture.snapshot) };
    }
    const body = JSON.parse(options.body);
    assert.ok(Object.hasOwn(fixture.commands, body.action), body.action);
    return { ok: true, json: async () => ({ ok: true, result: structuredClone(fixture.commands[body.action]) }) };
};
const badge = () => w.document.querySelector('#unc-online');
async function poll() { w.dispatchEvent(new w.Event('focus')); await wait(35); }
async function check() {
    w.eval(fs.readFileSync('.build/truenas/cockpit/cockpit.js', 'utf8'));
    await wait(120);
    assert.equal(badge().dataset.connection, 'head.online');
    assert.ok(w.document.querySelector('#unc-hero .unc-nbay.is-populated'));
    visible = false; focused = false;
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    assert.equal(badge().dataset.connection, 'head.paused');
    assert.equal(probes, 0, 'pausing does not make a health request');
    visible = true; focused = true; failStatus = true;
    await poll();
    assert.equal(badge().dataset.connection, 'head.delayed');
    assert.ok(w.document.querySelector('#unc-hero .unc-nbay.is-populated'), 'last good data is retained');
    probe = 'auth';
    await poll();
    assert.equal(badge().dataset.connection, 'head.sign_in');
    probe = 'unreachable';
    await poll(); await poll();
    assert.equal(badge().dataset.connection, 'head.reconnecting');
    await poll();
    assert.equal(badge().dataset.connection, 'head.offline');
    focused = false;
    w.dispatchEvent(new w.Event('blur'));
    assert.equal(badge().dataset.connection, 'head.reconnecting');
    focused = true; failStatus = false;
    await poll();
    assert.equal(badge().dataset.connection, 'head.online');
    console.log('PASS live dashboard: pause, delayed telemetry, sign-in, confirmed offline and reconnect without reload');
}
check().catch(e => { console.error(e); process.exitCode=1; }).finally(() => w.close());
