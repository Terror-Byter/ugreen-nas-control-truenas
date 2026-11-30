const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require(process.env.UNC_JSDOM);
(async () => {
    const temporary = '.build/truenas/native-text-test.ts';
    fs.writeFileSync(temporary, "import {initNativeText} from '../../truenas/native-text'; initNativeText();");
    const entry = await Bun.build({ entrypoints: [temporary], target: 'browser', format: 'iife' });
    fs.unlinkSync(temporary);
    assert.ok(entry.success);
    for (const lang of ['de', 'es', 'fr', 'it', 'nl', 'zh']) {
        const dom = new JSDOM(fs.readFileSync('truenas/public/admin.html', 'utf8'), { url: 'https://nas/native.html', runScripts: 'outside-only' });
        const w = dom.window;
        w.localStorage.setItem('ugreen-truenas-language', lang);
        w.eval(fs.readFileSync('.build/truenas/i18n.js', 'utf8'));
        const original = w.document.querySelector('#profile-json');
        original.value = 'Backup\nSave script';
        w.eval(await entry.outputs[0].text());
        assert.notEqual(w.document.querySelector('#admin-reload').textContent, 'Reload settings');
        assert.equal(original.value, 'Backup\nSave script');
        const button = w.document.createElement('button');
        button.textContent = 'Save script';
        w.document.body.append(button);
        const input = w.document.createElement('textarea');
        input.setAttribute('aria-label', 'Sensor script contents');
        input.value = 'Save script';
        w.document.body.append(input);
        await new Promise(r => setTimeout(r, 0));
        assert.notEqual(button.textContent, 'Save script');
        button.textContent = 'Live NAS status · 3 storage devices · 2 warnings · 1 critical alerts';
        await new Promise(r => setTimeout(r, 0));
        assert.ok(!button.textContent.includes('storage devices'));
        assert.ok(button.textContent.includes('3'));
        assert.ok(!button.textContent.includes('critical alerts'));
        const stable = button.textContent;
        await new Promise(r => setTimeout(r, 0));
        assert.equal(button.textContent, stable);
        assert.notEqual(input.getAttribute('aria-label'), 'Sensor script contents');
        assert.equal(input.value, 'Save script');
        w.close();
    }
    console.log('PASS native labels/help in six translated languages, dynamic controls and untouched settings/script contents');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
