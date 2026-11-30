type Request = (body: Record<string, unknown>) => Promise<any>;
/** Editing never tests a script or changes the fan's selected expression. */
export function mountScriptEditor(parent: HTMLElement, request: Request, refresh: () => Promise<void>) {
    const host = document.createElement('details');
    host.className = 'tn-script-editor';
    const heading = document.createElement('summary');
    heading.textContent = 'Install or edit a sensor script';
    const help = document.createElement('p');
    help.textContent =
        'Load a named script, or load an unused name to create one. Saving does not execute or select it. Stop the fan service before editing. Scripts output one temperature in °C, within two seconds and 64 bytes; network and device access are unavailable. Existing files are backed up.';
    const name = document.createElement('input');
    name.type = 'text';
    name.maxLength = 32;
    name.pattern = '[a-z0-9_-]{1,32}';
    name.setAttribute('aria-label', 'Sensor script name');
    const code = document.createElement('textarea');
    code.rows = 12;
    code.spellcheck = false;
    code.setAttribute('aria-label', 'Sensor script contents');
    code.style.width = '100%';
    code.style.boxSizing = 'border-box';
    const load = document.createElement('button');
    load.type = 'button';
    load.textContent = 'Load script / new name';
    const save = document.createElement('button');
    save.type = 'button';
    save.textContent = 'Save script';
    save.setAttribute('data-script-save', '');
    save.disabled = true;
    const backups = document.createElement('select');
    backups.setAttribute('aria-label', 'Sensor script backup');
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.textContent = 'Restore selected backup';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Delete script (keep backup)';
    const recovery = document.createElement('p');
    recovery.textContent =
        'Restore or delete after saving or reloading your edits. Delete keeps a backup and leaves source selections unchanged; a missing script follows its configured fallback rule. The newest 100 backups are listed.';
    const preview = document.createElement('button');
    preview.type = 'button';
    preview.textContent = 'Preview backup';
    const download = document.createElement('button');
    download.type = 'button';
    download.textContent = 'Export previewed backup';
    const previewCode = document.createElement('textarea');
    previewCode.readOnly = true;
    previewCode.rows = 10;
    previewCode.setAttribute('aria-label', 'Backup preview (read only)');
    previewCode.hidden = true;
    const previewInfo = document.createElement('p');
    previewInfo.className = 'unc-muted';
    let previewed: { name: string; content: string; sha256: string } | null = null;
    let previewVersion = 0;
    const clearPreview = () => {
        previewed = null;
        previewVersion++;
        previewCode.value = '';
        previewCode.hidden = true;
        previewInfo.textContent = '';
    };
    const setBackups = (items: Array<{ name: string; sha256: string; modified: number }> = []) => {
        clearPreview();
        clearRetention();
        backups.replaceChildren(
            ...items.map(item => {
                const option = document.createElement('option');
                option.value = item.name;
                option.dataset.sha256 = item.sha256;
                option.textContent = new Date(item.modified * 1000).toLocaleString() + ' · ' + item.sha256.slice(0, 12);
                return option;
            })
        );
    };
    const keep = document.createElement('input');
    keep.type = 'number';
    keep.min = '1';
    keep.max = '100';
    keep.step = '1';
    keep.value = '10';
    keep.setAttribute('aria-label', 'Recent backups to keep');
    const reviewRetention = document.createElement('button');
    reviewRetention.type = 'button';
    reviewRetention.textContent = 'Review retention';
    const applyRetention = document.createElement('button');
    applyRetention.type = 'button';
    applyRetention.textContent = 'Permanently delete reviewed backups';
    const confirmation = document.createElement('input');
    confirmation.type = 'checkbox';
    const retentionNote = document.createElement('p');
    retentionNote.setAttribute('role', 'status');
    const retentionFiles = document.createElement('textarea');
    retentionFiles.readOnly = true;
    retentionFiles.rows = 5;
    retentionFiles.hidden = true;
    retentionFiles.setAttribute('aria-label', 'Backups marked for permanent deletion');
    let retentionPlan: { token: string; keep: number; remove: Array<{ name: string; sha256: string }> } | null = null;
    function clearRetention() {
        retentionPlan = null;
        confirmation.checked = false;
        retentionNote.textContent = '';
        retentionFiles.value = '';
        retentionFiles.hidden = true;
    }
    let loadedContent = '';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    let loadedName: string | null = null,
        expected: string | null = null,
        revision = 0,
        busy = false;
    const buttons = () => {
        load.disabled = busy;
        save.disabled = busy || loadedName !== name.value;
        const clean = loadedName === name.value && code.value === loadedContent;
        restore.disabled = busy || !clean || !backups.value;
        remove.disabled = busy || !clean || expected === null;
        backups.disabled = busy || loadedName !== name.value;
        preview.disabled = busy || loadedName !== name.value || !backups.value;
        download.disabled = busy || !previewed;
        reviewRetention.disabled = busy || loadedName !== name.value;
        keep.disabled = busy;
        confirmation.disabled = busy || !retentionPlan?.remove.length;
        applyRetention.disabled = busy || !retentionPlan?.remove.length || !confirmation.checked;
    };
    document.addEventListener('native-work-finished', buttons);
    name.oninput = () => {
        revision++;
        loadedName = null;
        clearPreview();
        clearRetention();
        status.textContent = 'Load this name before saving.';
        buttons();
    };
    code.oninput = () => {
        revision++;
        status.textContent = 'Unsaved script changes.';
        buttons();
    };
    load.onclick = async () => {
        if (busy) return;
        const version = revision,
            selected = name.value;
        busy = true;
        buttons();
        status.textContent = 'Loading script…';
        try {
            const reply = await request({ action: 'scripts.read', name: selected });
            if (revision !== version) return;
            loadedName = selected;
            expected = reply.sha256;
            code.value = reply.exists ? reply.content : '#!/bin/sh\n# Print a measured temperature in degrees Celsius.\n';
            loadedContent = code.value;
            setBackups(reply.backups);
            status.textContent = reply.exists ? 'Loaded. Edit, then save; execution is separate.' : 'New script. Enter its contents, then save.';
        } catch (error) {
            if (revision === version) status.textContent = String(error);
        } finally {
            busy = false;
            buttons();
        }
    };
    save.onclick = async () => {
        if (busy || loadedName !== name.value) return;
        const version = revision,
            selected = name.value,
            content = code.value;
        busy = true;
        buttons();
        status.textContent = 'Saving script…';
        try {
            const reply = await request({ action: 'scripts.save', name: selected, content, expected });
            // Preserve edits made during the request but advance the revision for the file just saved.
            if (loadedName === selected) {
                expected = reply.sha256;
                loadedContent = content;
            }
            if (revision === version)
                status.textContent = `Saved ${selected}. Select script:${selected} in a source picker and use Test source once.${reply.backup ? ' · Previous contents backed up.' : ''}`;
            try {
                await refresh();
                const files = await request({ action: 'scripts.read', name: selected });
                if (loadedName === selected) setBackups(files.backups);
            } catch {
                if (revision === version) status.textContent += ' · Sensor list refresh failed; the script was saved.';
            }
        } catch (error) {
            if (revision === version) status.textContent = String(error);
        } finally {
            busy = false;
            buttons();
        }
    };
    const recover = async (action: 'restore' | 'delete') => {
        if (busy || loadedName !== name.value || code.value !== loadedContent || (action === 'restore' ? !backups.value : expected === null)) return;
        const selected = name.value,
            version = revision;
        const body: Record<string, unknown> = { action: `scripts.${action}`, name: selected, expected };
        if (action === 'restore') {
            body.backup = backups.value;
            body.backup_expected = backups.selectedOptions[0]?.dataset.sha256;
        }
        busy = true;
        buttons();
        status.textContent = action === 'restore' ? 'Restoring script…' : 'Deleting script with backup…';
        try {
            const reply = await request(body);
            if (loadedName === selected) {
                expected = reply.sha256;
                loadedContent = reply.content;
                setBackups(reply.backups);
                if (revision === version) {
                    code.value = reply.content;
                    status.textContent =
                        action === 'restore'
                            ? 'Restored. Testing remains separate.'
                            : 'Deleted. A backup is available to restore; source selections are unchanged.';
                }
            }
            try {
                await refresh();
            } catch {
                if (revision === version) status.textContent += ' · Sensor list refresh failed; the operation completed.';
            }
        } catch (error) {
            if (revision === version) status.textContent = String(error);
        } finally {
            busy = false;
            buttons();
        }
    };
    restore.onclick = () => recover('restore');
    remove.onclick = () => recover('delete');
    preview.onclick = async () => {
        if (busy || loadedName !== name.value || !backups.value) return;
        clearPreview();
        const version = previewVersion,
            selected = name.value,
            backup = backups.value,
            hash = backups.selectedOptions[0]?.dataset.sha256;
        busy = true;
        buttons();
        previewInfo.textContent = 'Loading backup…';
        try {
            const reply = await request({ action: 'scripts.backup', name: selected, backup, backup_expected: hash });
            if (version !== previewVersion || loadedName !== selected || backups.value !== backup) return;
            if (reply.name !== backup || reply.sha256 !== hash || typeof reply.content !== 'string') throw new Error('Backup identity changed; reload it.');
            previewed = reply;
            previewCode.value = reply.content;
            previewCode.hidden = false;
            previewInfo.textContent = `${reply.bytes} bytes · SHA-256 ${reply.sha256} · Read only; current script and draft are unchanged.`;
        } catch (error) {
            if (version === previewVersion) previewInfo.textContent = String(error);
        } finally {
            busy = false;
            buttons();
        }
    };
    download.onclick = () => {
        if (busy || !previewed) return;
        const url = URL.createObjectURL(new Blob([previewed.content], { type: 'text/plain;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = previewed.name.slice(1) + '.txt';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    keep.oninput = () => {
        clearRetention();
        buttons();
    };
    confirmation.onchange = buttons;
    reviewRetention.onclick = async () => {
        if (busy || loadedName !== name.value) return;
        clearRetention();
        const selected = name.value,
            count = Number(keep.value);
        if (!Number.isInteger(count) || count < 1 || count > 100) {
            retentionNote.textContent = 'Choose 1–100 recent backups to keep.';
            buttons();
            return;
        }
        busy = true;
        buttons();
        retentionNote.textContent = 'Reviewing backups…';
        try {
            const reply = await request({ action: 'scripts.retention.preview', name: selected, keep: count });
            if (loadedName !== selected || name.value !== selected) return;
            retentionPlan = reply;
            retentionNote.textContent = `${reply.remove.length} of ${reply.total} backups marked for permanent deletion. Keep the newest ${count}; the active script is unchanged.`;
            retentionFiles.value = reply.remove.map((row: { name: string; sha256: string }) => `${row.name} · SHA-256 ${row.sha256}`).join('\n');
            retentionFiles.hidden = !reply.remove.length;
        } catch (error) {
            if (loadedName === selected) retentionNote.textContent = String(error);
        } finally {
            busy = false;
            buttons();
        }
    };
    applyRetention.onclick = async () => {
        if (busy || !retentionPlan?.remove.length || !confirmation.checked || loadedName !== name.value) return;
        const selected = name.value,
            plan = retentionPlan;
        busy = true;
        buttons();
        try {
            const reply = await request({ action: 'scripts.retention.apply', name: selected, keep: plan.keep, token: plan.token, confirm: true });
            clearRetention();
            clearPreview();
            if (loadedName === selected) retentionNote.textContent = `Deleted ${reply.removed} backups; ${reply.retained} retained. Active script unchanged.`;
            try {
                const files = await request({ action: 'scripts.read', name: selected });
                if (loadedName === selected) {
                    setBackups(files.backups);
                    retentionNote.textContent = `Deleted ${reply.removed} backups; ${reply.retained} retained. Active script unchanged.`;
                }
            } catch {
                if (loadedName === selected) retentionNote.textContent += ' · Reload to refresh the backup list.';
            }
        } catch (error) {
            if (loadedName === selected) {
                clearRetention();
                retentionNote.textContent = String(error);
            }
        } finally {
            busy = false;
            buttons();
        }
    };
    backups.onchange = () => {
        clearPreview();
        buttons();
    };
    buttons();
    const grid = document.createElement('div');
    grid.className = 'tn-script-grid';
    const editor = document.createElement('section');
    editor.className = 'tn-script-panel';
    const archive = document.createElement('section');
    archive.className = 'tn-script-panel';
    const editorTitle = document.createElement('h4');
    editorTitle.textContent = 'Current script';
    const backupTitle = document.createElement('h4');
    backupTitle.textContent = 'Backups';
    const label = (text: string, control: HTMLElement) => {
        const row = document.createElement('label');
        row.className = 'tn-script-field';
        const title = document.createElement('span');
        title.textContent = text;
        row.append(title, control);
        return row;
    };
    const toolbar = (...controls: HTMLElement[]) => {
        const row = document.createElement('div');
        row.className = 'tn-script-actions';
        row.append(...controls);
        return row;
    };
    editor.append(editorTitle, label('Script name', name), toolbar(load), label('Contents', code), toolbar(save), status);
    archive.append(backupTitle, recovery, label('Saved version', backups), toolbar(preview, download), previewInfo, previewCode, toolbar(restore, remove));
    const retention = document.createElement('details');
    retention.className = 'tn-retention';
    const retentionHeading = document.createElement('summary');
    retentionHeading.textContent = 'Backup retention';
    const confirmLabel = document.createElement('label');
    confirmLabel.className = 'tn-retention-confirm';
    confirmLabel.append(confirmation, document.createTextNode('I understand the reviewed backups will be permanently deleted.'));
    retention.append(
        retentionHeading,
        label('Recent backups to keep (1–100)', keep),
        toolbar(reviewRetention),
        retentionNote,
        retentionFiles,
        confirmLabel,
        toolbar(applyRetention)
    );
    archive.append(retention);
    grid.append(editor, archive);
    host.append(heading, help, grid);
    parent.append(host);
    return host;
}
