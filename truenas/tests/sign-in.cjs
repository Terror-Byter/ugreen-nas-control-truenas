const fs = require('node:fs');
const assert = require('node:assert/strict');
const { JSDOM } = require(process.env.UNC_JSDOM);
const dir = 'truenas/public/';
const dom = new JSDOM(fs.readFileSync(dir + 'sign-in.html', 'utf8'), {
    url: 'https://nas/sign-in.html', runScripts: 'outside-only'
});
const w = dom.window;
const requests = [];
w.fetch = async (url, options) => {
    requests.push({ url, options });
    return options.method === 'POST'
        ? { ok: false, json: async () => ({ error: 'Invalid credentials' }) }
        : { ok: true, json: async () => ({ username: 'Admin', available: true, guest: false, authenticated: false }) };
};
(async () => {
    try {
        w.eval(fs.readFileSync(dir + 'sign-in.js', 'utf8'));
        const get = id => w.document.getElementById(id);
        assert.equal(get('sign-in').method, 'post', 'a script failure must not put credentials in a URL');
        assert.equal(get('remember').checked, false);
        assert.match(get('remember').parentElement.textContent, /Keep me signed in for 30 days/);
        get('remember').checked = true;
        get('password').value = 'fixture-only';
        get('sign-in').dispatchEvent(new w.Event('submit', { cancelable: true }));
        for (let i = 0; i < 25 && get('password').value; i++) await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(get('password').value, '');
        assert.equal(get('status').textContent, 'Invalid credentials');
        assert.deepEqual(JSON.parse(requests.at(-1).options.body),
            { action: 'signin', username: 'Admin', current: 'fixture-only', remember: true });
        console.log('PASS sign-in form, optional persistent login and password clearing');
    } finally { w.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
