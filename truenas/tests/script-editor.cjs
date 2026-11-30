const assert = require('node:assert/strict');
const { JSDOM } = require(process.env.UNC_JSDOM);
const dom = new JSDOM('<main></main>');
global.document = dom.window.document;
const { mountScriptEditor } = require('../script-editor.ts');
(async () => {
    const calls = [];
    let pending,
        refreshes = 0;
    const host = mountScriptEditor(
        document.querySelector('main'),
        async body => {
            calls.push(body);
            if (body.action === 'scripts.read') return { exists: false, sha256: null };
            return await new Promise(resolve => (pending = resolve));
        },
        async () => {
            refreshes++;
        }
    );
    const name = host.querySelector('input'),
        code = host.querySelector('textarea');
    const button = text => [...host.querySelectorAll('button')].find(b => b.textContent === text);
    const load = button('Load script / new name'),
        save = button('Save script'),
        restore = button('Restore selected backup'),
        remove = button('Delete script (keep backup)');
    assert.equal(save.disabled, true);
    name.value = 'probe';
    name.oninput();
    await load.onclick();
    code.value = '#!/bin/sh\necho 42\n';
    code.oninput();
    const request = save.onclick();
    assert.equal(save.disabled, true);
    code.value = '#!/bin/sh\necho 43\n';
    code.oninput();
    pending({ sha256: 'a', backup: null });
    await request;
    assert.equal(code.value, '#!/bin/sh\necho 43\n');
    const next = save.onclick();
    assert.equal(calls.at(-1).expected, 'a');
    pending({ sha256: 'b', backup: 'backup' });
    await next;
    assert.equal(refreshes, 2);
    assert.equal(calls.filter(x => x.action === 'inputs.test').length, 0);
    assert.equal(remove.disabled, false);
    code.value += '# edit';
    code.oninput();
    assert.equal(remove.disabled, true);
    code.value = '#!/bin/sh\necho 43\n';
    code.oninput();
    const deleting = remove.onclick();
    assert.equal(calls.at(-1).action, 'scripts.delete');
    const backup = { name: '.backup-probe-' + '0'.repeat(32), sha256: 'b', modified: 1000 };
    pending({ exists: false, sha256: null, content: '', backups: [backup] });
    await deleting;
    assert.equal(code.value, '');
    assert.equal(remove.disabled, true);
    assert.equal(restore.disabled, false);
    const restoring = restore.onclick();
    assert.equal(calls.at(-1).backup_expected, 'b');
    assert.equal(calls.at(-1).expected, null);
    pending({ exists: true, sha256: 'b', content: '#!/bin/sh\necho 43\n', backups: [backup] });
    await restoring;
    assert.match(code.value, /43/);
    assert.equal(remove.disabled, false);
    const preview = button('Preview backup'),
        download = button('Export previewed backup');
    assert.equal(download.disabled, true);
    const previewing = preview.onclick();
    assert.equal(calls.at(-1).action, 'scripts.backup');
    pending({ name: backup.name, sha256: 'b', content: '#!/bin/sh\necho 43\n', bytes: 18 });
    await previewing;
    assert.equal(download.disabled, false);
    let exported;
    URL.createObjectURL = blob => {
        exported = blob;
        return 'blob:fixture';
    };
    URL.revokeObjectURL = () => {};
    dom.window.HTMLAnchorElement.prototype.click = function () {
        assert.match(this.download, /backup-probe-.*\.txt/);
    };
    download.onclick();
    assert.equal(await exported.text(), '#!/bin/sh\necho 43\n');
    assert.equal(code.value, '#!/bin/sh\necho 43\n');
    const keep = host.querySelector('[aria-label="Recent backups to keep"]');
    const reviewRetention = button('Review retention'),
        applyRetention = button('Permanently delete reviewed backups');
    const confirmation = host.querySelector('.tn-retention-confirm input');
    keep.value = '2';
    keep.oninput();
    const reviewing = reviewRetention.onclick();
    pending({ token: 'plan', keep: 2, total: 3, remove: [backup] });
    await reviewing;
    assert.equal(applyRetention.disabled, true);
    confirmation.checked = true;
    confirmation.onchange();
    assert.equal(applyRetention.disabled, false);
    keep.value = '3';
    keep.oninput();
    assert.equal(applyRetention.disabled, true);
    const rereview = reviewRetention.onclick();
    pending({ token: 'new-plan', keep: 3, total: 4, remove: [backup] });
    await rereview;
    confirmation.checked = true;
    confirmation.onchange();
    const pruning = applyRetention.onclick();
    assert.equal(calls.at(-1).confirm, true);
    assert.equal(calls.at(-1).token, 'new-plan');
    pending({ removed: 1, retained: 3 });
    await pruning;
    assert.equal(code.value, '#!/bin/sh\necho 43\n');
    assert.equal(applyRetention.disabled, true);
    // Reintroduce the fixture backup for the delayed-preview regression.
    const choice = document.createElement('option');
    choice.value = backup.name;
    choice.dataset.sha256 = 'b';
    host.querySelector('select').append(choice);
    const delayed = preview.onclick();
    name.value = 'other';
    name.oninput();
    pending({ name: backup.name, sha256: 'b', content: 'stale', bytes: 5 });
    await delayed;
    assert.equal(download.disabled, true);
    assert.equal(host.querySelector('[aria-label="Backup preview (read only)"]').hidden, true);
    name.value = 'other';
    name.oninput();
    assert.equal(save.disabled, true);
    console.log('PASS script editor explicit load/save, stale revision, preserved edits and no execution');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
