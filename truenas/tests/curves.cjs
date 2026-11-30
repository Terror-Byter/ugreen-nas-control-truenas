// Exercise the read-only curve panel with the same upstream formats as the native publisher.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM || 'jsdom');
const dom = new JSDOM(fs.readFileSync('truenas/public/index.html', 'utf8'), { runScripts: 'outside-only' });
const w = dom.window;
const d = w.document;
let poll,
    profile = {};
w.setTimeout = callback => {
    poll = callback;
};
w.AbortSignal = AbortSignal;
w.fetch = async () => ({
    ok: true,
    json: async () => ({
        model: 'DXP4800 GT',
        observed_at: new Date().toISOString(),
        fans: [],
        temperatures: [],
        inventory: { profile, system: {}, hardware: { memory: [], net: [], nvme: [], bays: [] } }
    })
});
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
    for (const name of ['i18n', 'monitor']) w.eval(fs.readFileSync('.build/truenas/' + name + '.js', 'utf8'));
    await tick();
    const curves = d.querySelector('#curves');
    assert.match(curves.textContent, /saved software profile is unavailable/);
    profile = {
        resolved_mode: 'custom',
        resolved_fan1_curve: '40:30,60:75',
        resolved_fan3_curve: '0:100',
        resolved_fan1_input: 'script',
        resolved_fan1_min_run: '30',
        resolved_fan3_on_missing: 'hold'
    };
    await poll();
    assert.equal(curves.querySelectorAll('svg polyline').length, 2);
    assert.match(curves.textContent, /40 °C → 30% · 60 °C → 75%/);
    assert.match(curves.textContent, /0 °C → 100%/);
    assert.match(curves.textContent, /Keep last speed/);
    assert.match(curves.textContent, /Lowest running speed · 30 %/);
    w.UNC_TEMP_UNIT = 'f';
    await poll();
    assert.match(curves.textContent, /104 °F → 30% · 140 °F → 75%/);
    profile = { resolved_mode: 'bios', resolved_fan1_curve: '0:100' };
    await poll();
    assert.equal(curves.querySelectorAll('svg').length, 0);
    assert.match(curves.textContent, /BIOS/);
    profile = { resolved_mode: 'custom', resolved_fan1_curve: '40:10,not-a-point,50:30' };
    await poll();
    assert.equal(curves.querySelectorAll('svg').length, 0);
    console.log('PASS saved curves, channel settings, full duty, units, unknown settings and BIOS mode');
})()
    .catch(e => {
        console.error(e);
        process.exitCode = 1;
    })
    .finally(() => w.close());
