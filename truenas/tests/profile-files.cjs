const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
const dom = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), { url: 'https://nas/admin.html#fans', runScripts: 'outside-only' });
const w = dom.window,
    d = w.document,
    calls = [],
    downloads = [];
const profile = {
    schema: 1,
    kind: 'ugreen-nas-fan-profile',
    model: 'DXP4800 GT',
    fan: { mode: 'custom', cpu_curve: '40:30,80:100', case_curve: '30:25,60:100' }
};
w.setTimeout = () => {};
w.Blob = class {
    constructor(parts) {
        this.parts = parts;
    }
};
w.URL.createObjectURL = blob => {
    downloads.push(blob.parts.join(''));
    return 'blob:fixture';
};
w.URL.revokeObjectURL = () => {};
w.HTMLAnchorElement.prototype.click = () => {};
w.fetch = async (url, options) => {
    const body = options?.body ? JSON.parse(options.body) : null;
    if (body) calls.push(body);
    return {
        ok: true,
        status: 200,
        json: async () => ({
            ok: true,
            result:
                body?.action === 'profile.import'
                    ? {
                          profile: profile.fan,
                          model: profile.model,
                          title: 'Converted legacy settings',
                          warnings: ['Review minimum speed'],
                          not_imported: [{ file: 'legacy.cfg', key: 'service', reason: 'Service enablement is separate' }]
                      }
                    : body?.action === 'profile.export'
                      ? profile
                      : { settings_sha256: 'first', settings: {}, services: {}, backups: [], led_settings: {} }
        })
    };
};
const tick = () => new Promise(r => setImmediate(r));
(async () => {
    w.eval(fs.readFileSync('.build/truenas/admin.js', 'utf8'));
    await tick();
    await tick();
    const file = d.querySelector('#profile-file');
    const imported = { ...profile, notes: 'preserve me', fan: { ...profile.fan, min_pct: '30' } };
    Object.defineProperty(file, 'files', { configurable: true, value: [{ size: 400, text: async () => JSON.stringify(imported) }] });
    file.dispatchEvent(new w.Event('change'));
    await tick();
    assert.deepEqual(JSON.parse(d.querySelector('#profile-json').value), imported);
    assert.equal(
        calls.some(c => ['profile.apply', 'settings.patch'].includes(c.action)),
        false
    );
    assert.equal(d.querySelector('#profile-apply').disabled, true);
    d.querySelector('#profile-export-draft').click();
    await tick();
    assert.deepEqual(JSON.parse(downloads[0]), imported);
    d.querySelector('#profile-export').click();
    await tick();
    assert.deepEqual(JSON.parse(downloads[1]), profile);
    Object.defineProperty(file, 'files', {
        configurable: true,
        value: [
            {
                size: 50000,
                text: async () => {
                    throw Error('must not read oversized input');
                }
            }
        ]
    });
    file.dispatchEvent(new w.Event('change'));
    await tick();
    assert.match(d.querySelector('#admin-message').textContent, /32 KiB/);
    assert.deepEqual(JSON.parse(d.querySelector('#profile-json').value), imported);
    Object.defineProperty(file, 'files', { configurable: true, value: [{ size: 30, text: async () => 'MODE=custom\nMIN=30' }] });
    file.dispatchEvent(new w.Event('change'));
    await tick();
    await tick();
    assert.deepEqual(JSON.parse(d.querySelector('#profile-json').value).fan, profile.fan);
    assert.match(d.querySelector('#profile-import-report').textContent, /Review minimum speed/);
    assert.match(d.querySelector('#profile-import-report').textContent, /legacy.cfg: service: Service enablement is separate/);
    assert.doesNotMatch(d.querySelector('#profile-import-report').textContent, /object Object/);
    assert.equal(calls.filter(c => c.action === 'profile.import').length, 1);
    assert.equal(
        calls.some(c => c.action === 'profile.apply'),
        false
    );
    dom.window.close();
    console.log('PASS profile file imports stay drafts, saved/draft exports differ, oversized imports preserve edits');
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
