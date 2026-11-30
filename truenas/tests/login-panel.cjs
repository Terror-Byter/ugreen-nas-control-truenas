const fs = require('node:fs');
const assert = require('node:assert/strict');
const { JSDOM } = require(process.env.UNC_JSDOM);
const source = '.build/truenas/cockpit/';
const html = fs.readFileSync(source + 'cockpit.html', 'utf8');
const bundle = fs.readFileSync(source + 'cockpit.js', 'utf8');
async function until(condition) {
    for (let i = 0; i < 80; i++) {
        if (condition()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('Login panel did not reach the expected state');
}
async function check(admin) {
    const fixture = require('./fixtures/cockpit.cjs')();
    const w = new JSDOM(html, {
        url: 'https://nas/' + (admin ? 'admin.html#settings' : 'cockpit.html'),
        runScripts: 'outside-only', pretendToBeVisual: true
    }).window;
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    w.structuredClone = structuredClone;
    w.confirm = () => true;
    const requests = [];
    w.fetch = async (url, options = {}) => {
        requests.push({ url: String(url), method: options.method || 'GET', body: options.body || '' });
        let result;
        if (String(url) === 'login.php') {
            const body = JSON.parse(options.body || '{}');
            result = { ok: true, available: true, authenticated: admin, guest: body.action === 'guest' ? body.enabled : true, username: 'Admin' };
        } else if (String(url).startsWith('status.php')) result = fixture.snapshot;
        else if (String(url) === 'control.php') result = { ok: true, result: fixture.commands[JSON.parse(options.body).action] };
        else result = fixture.history;
        return { ok: true, status: 200, json: async () => structuredClone(result) };
    };
    try {
        w.eval(bundle);
        const q = id => w.document.querySelector(id);
        const form = type => q('[data-login-form="' + type + '"]');
        const submit = type => form(type).dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
        await until(() => q('#unc-login-username').textContent === 'Username: Admin');
        assert.equal(q('#unc-login-panel').previousElementSibling.hasAttribute('data-nofan-model'), true);
        assert.ok(q('#unc-login-panel').nextElementSibling.querySelector('#unc-language'));
        assert.equal(q('#unc-login-guest').checked, true);
        if (!admin) {
            await until(() => requests.some(v => v.url.startsWith('status.php')));
            assert.equal(q('.unc-login-banner a').getAttribute('href'), 'admin.html');
            assert.equal(requests.some(v => v.url === 'control.php'), false, 'guest must not trigger HTTP Basic');
            assert.equal(form('guest').hidden, true);
            assert.equal(form('password').hidden, true);
            return;
        }
        assert.equal(q('.unc-login-banner'), null);
        assert.equal(form('guest').hidden, false);
        assert.equal(form('password').hidden, false);
        const css = w.document.createElement('style');
        css.textContent = fs.readFileSync(source + 'cockpit.css', 'utf8');
        w.document.head.append(css);
        for (const id of ['unc-login-current', 'unc-login-new', 'unc-login-confirm']) {
            const field = q('#' + id);
            assert.equal(field.type, 'password');
            assert.equal(field.labels.length, 1);
            assert.equal(w.getComputedStyle(field).display, 'block');
            assert.match(w.getComputedStyle(field).minHeight, /^(44px|2\.75rem)$/);
        }
        q('#unc-login-guest-current').value = 'current-test';
        q('#unc-login-guest').checked = false;
        submit('guest');
        await until(() => q('#unc-login-status').textContent === 'Guest View preference updated.');
        assert.deepEqual(JSON.parse(requests.find(v => v.url === 'login.php' && v.method === 'POST').body),
            { action: 'guest', enabled: false, current: 'current-test' });
        q('#unc-login-current').value = 'current-test';
        q('#unc-login-new').value = 'fixture-password-1';
        q('#unc-login-confirm').value = 'fixture-password-2';
        submit('password');
        assert.match(q('#unc-login-status').textContent, /do not match/);
        assert.equal(requests.filter(v => v.url === 'login.php' && v.method === 'POST').length, 1);
        q('#unc-login-confirm').value = q('#unc-login-new').value;
        submit('password');
        await until(() => q('#unc-login-status').textContent.includes('Password changed'));
        assert.deepEqual(JSON.parse(requests.filter(v => v.url === 'login.php' && v.method === 'POST').at(-1).body),
            { action: 'password', current: 'current-test', password: 'fixture-password-1' });
        assert.equal(q('#unc-login-current').value, '');
        assert.equal(q('#unc-login-new').value, '');
    } finally { w.close(); }
}
(async () => {
    await check(false);
    await check(true);
    console.log('PASS Guest View placement, public read-only flow, sign-in link and administrator credential controls');
})().catch(error => { console.error(error); process.exitCode = 1; });
