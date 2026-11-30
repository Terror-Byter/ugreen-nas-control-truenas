// Exercise the live dashboard poll so expiring hardware data also clears its LED rows.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM || 'jsdom');

const panel = {
    disk4: { mode: 'off', brightness: 255, rgb: [18, 52, 86] },
    disk2: { mode: 'breath', brightness: 1, rgb: [255, 0, 0] },
    disk1: { mode: 'blink', brightness: 180, rgb: [0, 0, 255] },
    power: { mode: 'on', brightness: 255, rgb: [255, 255, 255] },
    disk3: { mode: 'on', brightness: 10, rgb: [0, 0, 0] },
    netdev: { mode: 'on', brightness: 0, rgb: [0, 255, 0] }
};
const html = fs.readFileSync('truenas/public/index.html', 'utf8');
async function check(language) {
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window,
        d = w.document;
    try {
        Object.defineProperty(w.navigator, 'language', { value: language });
        w.AbortSignal = AbortSignal;
        let next,
            values = panel;
        w.setTimeout = fn => {
            next = fn;
        };
        w.fetch = async () => ({
            ok: true,
            json: async () => ({
                model: 'DXP4800 GT',
                observed_at: new Date().toISOString(),
                temperatures: [],
                fans: [],
                leds: values
            })
        });
        for (const asset of ['i18n', 'monitor']) w.eval(fs.readFileSync('.build/truenas/' + asset + '.js', 'utf8'));
        await new Promise(resolve => setImmediate(resolve));
        const rows = () => [...d.querySelectorAll('#leds tbody tr')];
        assert.equal(rows().length, 6);
        assert.equal(d.querySelector('#leds table').getAttribute('aria-labelledby'), 'led-label');
        assert.equal(d.querySelectorAll('#leds [scope="col"]').length, 4);
        assert.equal(d.querySelectorAll('#leds [scope="row"]').length, 6);
        const modes =
            language === 'en'
                ? ['Static', 'Static', 'Blink', 'Breathe', 'Static', 'Off']
                : ['Statisch', 'Statisch', 'Blinken', 'Atmen', 'Statisch', 'Deaktiviert'];
        assert.deepEqual(
            rows().map(row => row.cells[1].textContent),
            modes
        );
        assert.match(rows()[1].cells[2].textContent, /0\/255/);
        assert.match(rows()[3].cells[2].textContent, /1\/255/);
        assert.equal(rows()[5].cells[3].textContent, '#123456');
        assert.equal(rows()[5].querySelector('.led-swatch').style.backgroundColor, 'rgb(18, 52, 86)');

        values = {};
        await next();
        assert.ok(rows().every(row => row.cells[1].colSpan === 3));
        assert.equal(d.querySelectorAll('#leds .led-swatch').length, 0);
        values = panel;
        await next();
        assert.deepEqual(
            rows().map(row => row.cells[1].textContent),
            modes
        );
    } finally {
        w.close();
    }
}
(async () => {
    await check('en');
    await check('de');
    console.log('PASS six labelled LED channels, four translated register modes, brightness, RGB, missing readback and recovery');
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
