// Exercise the bundled dashboard in a browser DOM, including a reload with saved display preferences.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM || 'jsdom');
const html = fs.readFileSync('.build/truenas/monitor-preview.html', 'utf8');
const key = 'ugreen-truenas-monitor.display';

function openPreview(saved, language) {
    let change;
    const system = {
        matches: true,
        addEventListener: (_, listener) => {
            change = listener;
        }
    };
    const dom = new JSDOM(html, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        url: 'https://fixture.test/',
        beforeParse(window) {
            window.matchMedia = () => system;
            window.CSS ??= { escape: value => value };
            if (saved) window.localStorage.setItem(key, saved);
            if (language) window.localStorage.setItem('ugreen-truenas-language', language);
            window.fetch = () => {
                throw new Error('Unexpected network request');
            };
        }
    });
    return {
        dom,
        setSystemLight(light) {
            system.matches = light;
            change();
        }
    };
}

async function checkLiveRedraw() {
    let polls = 0;
    let nextPoll;
    const dom = new JSDOM(html.replace('id="offline-snapshot"', 'id="mock-poll"'), {
        runScripts: 'dangerously',
        url: 'https://fixture.test/',
        beforeParse(window) {
            window.AbortSignal = AbortSignal;
            window.setTimeout = callback => {
                nextPoll = callback;
            };
            window.fetch = async url => {
                assert.equal(url, 'status.php');
                if (++polls === 3) throw new Error('Offline');
                const sample = JSON.parse(window.document.getElementById('mock-poll').textContent);
                sample.observed_at = new Date(polls * 5000).toISOString();
                sample.traffic = { enp4s0: { rx: String(polls * 625000), tx: '0' } };
                return { ok: true, json: async () => sample };
            };
        }
    });
    try {
        await new Promise(setImmediate);
        await nextPoll();
        const d = dom.window.document;
        const unit = d.querySelector('#display-unit');
        const stamp = d.querySelector('#sample').textContent;
        const system = d.querySelector('#system');
        assert.match(system.textContent, /RX 1 · TX 0 Mbit/);
        unit.value = 'f';
        unit.dispatchEvent(new dom.window.Event('change'));
        assert.match(system.textContent, /RX 1 · TX 0 Mbit/);
        assert.equal(d.querySelector('#sample').textContent, stamp);
        assert.equal(polls, 2);
        await nextPoll();
        unit.value = 'c';
        unit.dispatchEvent(new dom.window.Event('change'));
        assert.match(d.querySelector('#sample').textContent, /unavailable/);
        assert.doesNotMatch(d.querySelector('#readings').textContent, /°C|°F/);
        assert.doesNotMatch(system.textContent, /RX 1/);
    } finally {
        dom.window.close();
    }
}

(async () => {
    await checkLiveRedraw();
    const { dom, setSystemLight } = openPreview('{broken');
    let saved;
    try {
        const w = dom.window;
        const d = w.document;
        const theme = d.querySelector('#display-theme');
        const unit = d.querySelector('#display-unit');
        const both = d.querySelector('#display-both');
        const monitor = d.querySelector('#monitor');
        const changed = control => control.dispatchEvent(new w.Event('change'));
        assert.equal(monitor.dataset.theme, 'dark');
        assert.equal(unit.value, 'c');
        assert.equal(both.checked, false);
        theme.value = 'system';
        changed(theme);
        assert.equal(monitor.dataset.theme, 'light');
        setSystemLight(false);
        assert.equal(monitor.dataset.theme, 'dark');
        theme.value = 'light';
        changed(theme);
        assert.equal(monitor.dataset.theme, 'light');
        const history = d.querySelector('#history-panel');
        history.open = true;
        history.dispatchEvent(new w.Event('toggle'));
        await new Promise(setImmediate);
        assert.match(history.querySelector('tbody').textContent, /52 °C/);
        unit.value = 'f';
        changed(unit);
        both.checked = true;
        changed(both);
        assert.match(d.querySelector('#readings').textContent, /110.8 °F \(43.75 °C\)/);
        assert.match(d.querySelector('#case').textContent, /99 °F/);
        assert.match(d.querySelector('#safety').textContent, /190 °F \(88 °C\)/);
        assert.match(history.querySelector('tbody').textContent, /126 °F \(52 °C\)/);
        saved = w.localStorage.getItem(key);
        w.localStorage.setItem(key, JSON.stringify({ theme: 'system', unit: 'c', both: false }));
        w.dispatchEvent(new w.StorageEvent('storage', { key }));
        assert.equal(monitor.dataset.theme, 'dark', 'theme changes made in another tab apply immediately');
        assert.equal(unit.value, 'c');
        assert.equal(both.checked, false);
        assert.match(history.querySelector('tbody').textContent, /52 °C/);
        assert.doesNotMatch(history.querySelector('tbody').textContent, /°F/);
        w.localStorage.removeItem(key);
        w.dispatchEvent(new w.StorageEvent('storage', { key: null }));
        assert.equal(theme.value, 'dark', 'clearing storage restores display defaults');

    } finally {
        dom.window.close();
    }
    const reload = openPreview(saved);
    try {
        const d = reload.dom.window.document;
        assert.equal(d.querySelector('#monitor').dataset.theme, 'light');
        assert.equal(d.querySelector('#display-unit').value, 'f');
        assert.equal(d.querySelector('#display-both').checked, true);
        assert.match(d.querySelector('#readings').textContent, /110.8 °F \(43.75 °C\)/);
    } finally {
        reload.dom.window.close();
    }
    const german = openPreview(saved, 'de');
    assert.equal(german.dom.window.document.documentElement.lang, 'de');
    assert.equal(german.dom.window.document.querySelector('#display-language').value, 'de');
    assert.match(german.dom.window.document.querySelector('#display-language-label').textContent, /Sprache/);
    german.dom.window.close();
    console.log('PASS browser-local themes, system appearance changes, display units, history redraw and preference persistence');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
