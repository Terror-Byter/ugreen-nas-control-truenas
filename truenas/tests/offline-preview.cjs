// Exercise the built, self-contained preview without a listening HTTP server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM, VirtualConsole } = require(process.env.UNC_JSDOM || 'jsdom');
const html = fs.readFileSync('.build/truenas/monitor-preview.html', 'utf8');

async function check(language) {
    const errors = [];
    const console = new VirtualConsole();
    console.on('jsdomError', error => errors.push(error.message));
    const dom = new JSDOM(html, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        virtualConsole: console,
        beforeParse(window) {
            Object.defineProperty(window.navigator, 'language', { value: language });
            window.CSS ??= { escape: id => id };
            window.fetch = () => {
                errors.push('unexpected network request');
                throw Error('offline');
            };
        }
    });
    try {
        const d = dom.window.document;
        assert.equal(d.documentElement.lang, language);
        const panel = d.querySelector('#history-panel');
        panel.open = true;
        panel.dispatchEvent(new dom.window.Event('toggle'));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(panel.querySelectorAll('tbody tr').length, 2);
        assert.match(panel.querySelector('tbody tr').textContent, /971/);
        assert.ok(panel.querySelector('svg[aria-label]').getAttribute('aria-label').includes('36'));
        for (const [id, path] of [
            ['license-link', 'LICENSE'],
            ['credits-link', 'docs/third-party.md']
        ]) {
            const link = d.getElementById(id);
            assert.ok(link.textContent && link.download);
            assert.deepEqual(Buffer.from(link.href.split(',')[1], 'base64'), fs.readFileSync(path));
        }
        assert.deepEqual(errors, []);
    } finally {
        dom.window.close();
    }
}

(async () => {
    for (const language of ['en', 'de', 'es', 'fr', 'it', 'nl', 'zh']) await check(language);
    console.log('PASS offline history and exact license and credits downloads in all seven languages');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
