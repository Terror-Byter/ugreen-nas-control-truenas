import { initNativeText } from './native-text';
import { mountScriptEditor } from './script-editor';
import { mountPresetPages } from './fan-presets';
import { mountFanFlow } from './fan-flow';
import { updateSensorChoices, configureInputTest } from './sensor-picker';
import type { Snapshot } from './monitor';
import { mountLEDPreview } from './led-preview';
import { initShell } from './shell';
initShell(true);
import { initAdminAppearance } from './preferences';
initAdminAppearance();
import { mountLEDForm } from './led-form';
import { mountFanForm } from './fan-form';
import { mountCurveEditor } from './curve-editor';
type Status = {
    native_status?: {
        state: string;
        sources?: Record<string, boolean>;
        disk_count?: number;
        scans?: unknown[];
        warnings?: number;
        critical?: number;
        disks?: Record<string, { identity: string; state: string; errors: number; smart: boolean; scanning: boolean }>;
    };
    led_settings?: Record<string, string>;
    led_sha256?: string;
    led_backups?: string[];
    settings_sha256: string;
    services: Record<string, string>;
    settings: Record<string, string | boolean>;
    backups: string[];
};
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
const message = document.getElementById('admin-message')!;
let state: Status | null = null;
let editRevision = 0;
let savedProfile = '';
let presetPages: ReturnType<typeof mountPresetPages> | undefined;
let fanFlow: ReturnType<typeof mountFanFlow> | undefined;
function refreshFanFlow(): void {
    presetPages?.refresh();
    fanFlow?.refresh(fanEditor.dirty() || curveEditor.dirty() || input('profile-json').value !== savedProfile, !!preview);
}
let working = false;
type CalibrationProgress = { state?: string; running?: boolean; fan?: string; pct?: number; step?: number; steps?: number; reason?: string };
let calibrationProgress: CalibrationProgress | null = null;
let calibrationRevision = 0;
function syncCalibrationControls(): void {
    button('calibration-start').disabled = working || !calibrationProgress || calibrationProgress.running === true;
    // Keep cancellation available if the connection was lost during a start request.
    button('calibration-cancel').disabled = working || calibrationProgress?.running === false;
}
let preview: { token: string; expected: string; source: string } | null = null;
const drawLEDPreview = mountLEDPreview();
function refreshLEDPreview(): void {
    const draft = document.getElementById('led-draft-state');
    if (draft)
        draft.textContent =
            ledEditor.dirty() || (state && input('led-json').value !== JSON.stringify(state.led_settings || {}, null, 2))
                ? 'Unsaved LED changes'
                : 'Saved LED settings';
    try {
        drawLEDPreview({ ...JSON.parse(input('led-json').value), ...ledEditor.patch() });
    } catch {
        drawLEDPreview(null);
    }
}
function refreshFanEditors(): void {
    fanEditor.load();
    try {
        curveEditor.load();
    } catch (error) {
        document.getElementById('curve-message')!.textContent = error instanceof Error ? error.message : 'Curve unavailable';
    }
    refreshFanFlow();
}
function collectFanDraft(): void {
    const fields = fanEditor.patch(),
        curves = curveEditor.patch();
    if (!Object.keys(fields).length && !Object.keys(curves).length) return;
    const profile = JSON.parse(input('profile-json').value);
    profile.fan = { ...profile.fan, ...fields, ...curves, ...(fields.mode ? { mode: fields.mode } : {}) };
    input('profile-json').value = JSON.stringify(profile, null, 2);
    refreshFanEditors();
}
const mqttBools = ['mqtt_enabled', 'mqtt_tls', 'mqtt_control', 'mqtt_control_updates', 'mqtt_control_containers'];
const mqttTexts = ['mqtt_host', 'mqtt_port', 'mqtt_user', 'mqtt_name', 'mqtt_interval'];

function connection(connected: boolean): void {
    const line = document.getElementById('admin-connection');
    if (line) {
        line.textContent = connected ? 'Connected to NAS' : 'Connection unavailable · displayed settings may be out of date';
        line.dataset.state = connected ? 'connected' : 'offline';
    }
}
async function request(body?: Record<string, unknown>): Promise<any> {
    const readOnly =
        !body || ['profile.import', 'inputs.list', 'profile.export', 'calibration.status', 'panel.read', 'power.read', 'host.cleanup.plan', 'host.cleanup.status'].includes(String(body.action));
    let response: Response | undefined;
    for (let attempt = 0; attempt < (readOnly ? 2 : 1); attempt++) {
        try {
            response = await fetch(
                'control.php',
                body
                    ? {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json', 'X-UGREEN-Control': '1' },
                          body: JSON.stringify(body),
                          credentials: 'same-origin'
                      }
                    : { cache: 'no-store', credentials: 'same-origin' }
            );
            if (readOnly && attempt === 0 && [502, 503, 504].includes(response.status)) continue;
            break;
        } catch {
            response = undefined;
        }
    }
    if (!response) {
        connection(false);
        throw new Error(
            readOnly
                ? 'Connection interrupted. Your draft is kept. Reload settings to reconnect.'
                : 'Connection interrupted. The change may have reached the NAS. Your draft is kept; reload settings and compare before trying again.'
        );
    }
    if (response.status === 401) {
        connection(false);
        throw new Error('Administrator authentication is required. Reload this page to sign in.');
    }
    let value;
    try {
        value = await response.json();
    } catch {
        connection(false);
        throw new Error('The NAS returned an unreadable response. Reload settings before retrying.');
    }
    connection(response.status < 500);
    if (!response.ok || value.ok !== true) throw new Error(value.error || 'Request failed');
    return value.result;
}

function invalidate(): void {
    editRevision++;
    preview = null;
    button('profile-apply').disabled = true;
    refreshFanFlow();
}

const settingIds = [...mqttBools, ...mqttTexts, 'mqtt_pass', 'mqtt-clear-password', 'fan-enabled', 'led-enabled', 'button-enabled', 'button-hold'];
const settingBaseline = new Map<string, string>();
const fieldValue = (id: string) => (input(id).type === 'checkbox' ? String(input(id).checked) : input(id).value);
const settingDrafts = () => settingIds.filter(id => settingBaseline.has(id) && fieldValue(id) !== settingBaseline.get(id));
let ledRevision: string | undefined;
async function reload(discard: string[] = [], discardLED = false): Promise<void> {
    const retained = new Map(
        settingDrafts()
            .filter(id => !discard.includes(id))
            .map(id => [id, fieldValue(id)])
    );
    const keepLED = !discardLED && state && (ledEditor.dirty() || input('led-json').value !== JSON.stringify(state.led_settings || {}, null, 2));
    state = (await request()) as Status;
    invalidate();
    input('preserve-led-shutdown').checked = state.settings.preserve_led_shutdown !== '0';
    input('fan-enabled').checked = state.settings.fan_control === '1';
    for (const key of mqttBools) input(key).checked = state.settings[key] === '1';
    for (const key of mqttTexts) input(key).value = String(state.settings[key] || (key === 'mqtt_port' ? '1883' : key === 'mqtt_interval' ? '5' : ''));
    input('mqtt_pass').value = '';
    input('mqtt_pass').placeholder = state.settings.mqtt_password_set ? 'Saved password retained if blank' : 'No password saved';
    input('mqtt-clear-password').checked = false;
    document.getElementById('native-led-status')!.textContent =
        state.native_status?.state === 'fresh'
            ? `Live NAS status · ${state.native_status.disk_count ?? 0} storage devices · ${state.native_status.warnings ?? 0} warnings · ${state.native_status.critical ?? 0} critical alerts`
            : 'Native status is unavailable; check sensor freshness on the monitoring page.';
    renderNativeDisks();
    input('led-enabled').checked = state.settings.native_led_enabled === '1';
    input('button-enabled').checked = state.settings.panel_power_shutdown === '1';
    input('button-hold').value = String(state.settings.panel_power_hold || '1.5');
    if (!keepLED) {
        input('led-json').value = JSON.stringify(state.led_settings || {}, null, 2);
        ledRevision = state.led_sha256;
    }
    const ledBackups = document.getElementById('led-backup') as HTMLSelectElement;
    ledBackups.replaceChildren(...(state.led_backups || []).map(name => new Option(name, name)));
    for (const name of ['fan', 'mqtt', 'led', 'button'])
        document.getElementById(`${name}-state`)!.textContent = `Service: ${state.services[name] || 'unknown'}`;
    const backups = document.getElementById('backup') as HTMLSelectElement;
    backups.replaceChildren(...state.backups.map(name => new Option(name, name)));
    button('rollback').disabled = !state.backups.length;
    if (!keepLED) ledEditor.load();
    for (const id of settingIds) settingBaseline.set(id, fieldValue(id));
    for (const [id, value] of retained) {
        if (input(id).type === 'checkbox') input(id).checked = value === 'true';
        else input(id).value = value;
    }
    refreshLEDPreview();
}

async function work(action: () => Promise<void>): Promise<void> {
    if (working) return;
    working = true;
    document.getElementById('main-content')?.setAttribute('aria-busy', 'true');
    const controls = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).map(control => ({ control, disabled: control.disabled }));
    const fields = Array.from(document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input,select,textarea')).map(control => ({
        control,
        disabled: control.disabled
    }));
    for (const { control } of fields) control.disabled = true;
    for (const { control } of controls) control.disabled = true;
    message.textContent = 'Working…';
    try {
        await action();
        message.textContent = 'Done.';
    } catch (error) {
        message.textContent = error instanceof Error ? error.message : 'Request failed';
        invalidate();
    } finally {
        for (const { control, disabled } of fields) control.disabled = disabled;
        for (const { control, disabled } of controls) control.disabled = disabled;
        button('profile-apply').disabled = !preview;
        button('rollback').disabled = !state?.backups.length;
        button('led-rollback').disabled = !state?.led_backups?.length;
        document.dispatchEvent(new Event('native-work-finished'));
        working = false;
        document.getElementById('main-content')?.setAttribute('aria-busy', 'false');
        syncCalibrationControls();
        if (button('identify-start')) button('identify-start').disabled = !input('identify-ready').checked;
        refreshFanFlow();
    }
}

button('admin-reload').onclick = () => void work(reload);
input('profile-json').addEventListener('input', invalidate);
button('profile-load').onclick = () => {
    input('profile-json').value = JSON.stringify(
        { schema: 1, kind: 'ugreen-nas-fan-profile', model: 'DXP4800 GT', fan: { mode: input('profile-preset').value } },
        null,
        2
    );
    invalidate();
    document.getElementById('profile-diff')!.textContent = '';
    refreshFanEditors();
};
button('profile-saved').onclick = () =>
    void work(async () => {
        const result = await request({ action: 'profile.export' });
        input('profile-json').value = JSON.stringify(result, null, 2);
        savedProfile = input('profile-json').value;
        invalidate();
        refreshFanEditors();
    });
button('profile-discard').onclick = () => button('profile-saved').click();
button('profile-preview').onclick = () =>
    void work(async () => {
        collectFanDraft();
        const source = input('profile-json').value;
        const revision = editRevision;
        const result = await request({ action: 'profile.preview', profile: JSON.parse(source) });
        if (source !== input('profile-json').value || revision !== editRevision) throw new Error('Profile changed while previewing; preview again.');
        document.getElementById('profile-diff')!.textContent = JSON.stringify(
            { diff: result.diff, warnings: result.warnings, not_imported: result.not_imported },
            null,
            2
        );
        preview = { token: result.token, expected: result.settings_sha256, source };
    });
button('profile-apply').onclick = () =>
    void work(async () => {
        const submitted = preview;
        if (!submitted || submitted.source !== input('profile-json').value) throw new Error('Preview this profile first.');
        await request({ action: 'profile.apply', profile: JSON.parse(submitted.source), token: submitted.token, expected: submitted.expected });
        savedProfile = submitted.source;
        await reload();
    });
button('fan-save').onclick = () =>
    void work(async () => {
        await request({ action: 'settings.patch', values: { fan_control: input('fan-enabled').checked ? '1' : '0' }, expected: state?.settings_sha256 });
        await reload();
    });
button('mqtt-save').onclick = () =>
    void work(async () => {
        const values: Record<string, string> = {};
        for (const key of mqttBools) values[key] = input(key).checked ? '1' : '0';
        for (const key of mqttTexts) values[key] = input(key).value;
        if (input('mqtt_pass').value || input('mqtt-clear-password').checked)
            values.mqtt_pass = input('mqtt-clear-password').checked ? '' : input('mqtt_pass').value;
        await request({ action: 'settings.patch', values, expected: state?.settings_sha256 });
        await reload([...mqttBools, ...mqttTexts, 'mqtt_pass', 'mqtt-clear-password']);
    });
for (const control of document.querySelectorAll<HTMLButtonElement>('[data-start],[data-stop]'))
    control.onclick = () =>
        void work(async () => {
            const start = control.dataset.start;
            await request(
                start
                    ? { action: 'service.start', service: start, expected: state?.settings_sha256 }
                    : { action: 'service.stop', service: control.dataset.stop }
            );
            await reload();
        });
button('rollback').onclick = () =>
    void work(async () => {
        await request({ action: 'settings.rollback', backup: input('backup').value, expected: state?.settings_sha256 });
        await reload();
    });

const curveEditor = mountCurveEditor(invalidate);

button('led-enable-save').onclick = () =>
    void work(async () => {
        await request({ action: 'settings.patch', values: { native_led_enabled: input('led-enabled').checked ? '1' : '0' }, expected: state?.settings_sha256 });
        await reload();
    });
button('button-save').onclick = () =>
    void work(async () => {
        await request({
            action: 'settings.patch',
            values: { panel_power_shutdown: input('button-enabled').checked ? '1' : '0', panel_power_hold: input('button-hold').value },
            expected: state?.settings_sha256
        });
        await reload();
    });
button('led-save').onclick = () =>
    void work(async () => {
        await request({ action: 'led.patch', values: { ...JSON.parse(input('led-json').value), ...ledEditor.patch() }, expected: ledRevision });
        await reload([], true);
    });
button('led-rollback').onclick = () =>
    void work(async () => {
        await request({ action: 'led.rollback', backup: input('led-backup').value, expected: ledRevision });
        await reload([], true);
    });

configureInputTest(spec => request({ action: 'inputs.test', spec }));
const fanEditor = mountFanForm(invalidate);
fanFlow = mountFanFlow();
mountScriptEditor(document.getElementById('fan-flow')!, request, async () => updateSensorChoices(await request({ action: 'inputs.list' })));
presetPages = mountPresetPages();
document.getElementById('fan-form-load')!.addEventListener('click', refreshFanFlow);

const ledEditor = mountLEDForm(refreshLEDPreview);
input('led-json').addEventListener('input', refreshLEDPreview);

void work(reload).then(() => {
    if (!state) return;
    button('led-form-load').click();
    const preset = new URLSearchParams(location.search).get('preset');
    if (preset && ['bios', 'quiet', 'standard', 'performance', 'full'].includes(preset)) {
        input('profile-preset').value = preset;
        button('profile-load').click();
        message.textContent = 'Preset loaded as a draft. Preview and apply to save it.';
    } else if (preset === 'custom' || (!preset && (!location.hash || location.hash === '#fans'))) {
        button('profile-saved').click();
    }
});

window.addEventListener('beforeunload', event => {
    if (
        fanEditor.dirty() ||
        curveEditor.dirty() ||
        ledEditor.dirty() ||
        preview ||
        settingDrafts().length ||
        input('profile-json').value !== savedProfile ||
        (state && input('led-json').value !== JSON.stringify(state.led_settings || {}, null, 2))
    ) {
        event.preventDefault();
        event.returnValue = '';
    }
});

// Read-only refreshes never reload forms or discard edits.
async function refreshFanLive(): Promise<void> {
    try {
        const response = await fetch('status.php', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error('Telemetry unavailable');
        const value = (await response.json()) as Snapshot;
        const age = Date.now() - Date.parse(value.observed_at);
        const fresh = Number.isFinite(age) && age >= -5000 && age < 15000 && value.sources?.tach?.state === 'fresh' && Array.isArray(value.fans) ? value : null;
        curveEditor.live(fresh);
        presetPages?.live(fresh);
        fanFlow?.live(fresh);
        refreshFanFlow();
    } catch {
        curveEditor.live(null);
        presetPages?.live(null);
        fanFlow?.live(null);
        refreshFanFlow();
    }
    window.setTimeout(() => {
        void refreshFanLive();
    }, 5000);
}
async function refreshInputs(): Promise<void> {
    try {
        updateSensorChoices(await request({ action: 'inputs.list' }));
    } catch {
        updateSensorChoices(null);
    }
    window.setTimeout(() => {
        void refreshInputs();
    }, 15000);
}
void refreshFanLive();
void refreshInputs();

// Calibration polling never reloads forms or overwrites graphical drafts.
function renderCalibrationProgress(value: CalibrationProgress): void {
    calibrationProgress = value;
    fanFlow?.progress(value.running === true, value.state);
    refreshFanFlow();
    const label = document.getElementById('calibration-progress')!;
    const states: Record<string, string> = {
        idle: 'Ready to measure',
        running: 'Measuring fans',
        done: 'Measurement complete',
        aborted: 'Measurement stopped',
        interrupted: 'Measurement interrupted'
    };
    const names: Record<string, string> = { fan1: 'CPU fan', fan3: 'Case fan' };
    const steps = Number.isFinite(value.steps) && value.steps! > 0 ? value.steps! : 0;
    const step = Number.isFinite(value.step) ? Math.max(0, Math.min(steps, value.step!)) : 0;
    label.textContent =
        (states[value.state || ''] || 'Calibration status unavailable') +
        (value.running && value.fan ? ` · ${names[value.fan] || value.fan} · ${value.pct ?? 0}% · step ${step}/${steps}` : '') +
        (value.reason ? ` · ${value.reason.replaceAll('_', ' ')}` : '');
    const bar = document.getElementById('calibration-meter')!;
    bar.hidden = !value.running;
    bar.setAttribute('aria-valuemax', String(steps || 1));
    if (steps) bar.setAttribute('aria-valuenow', String(step));
    else bar.removeAttribute('aria-valuenow');
    bar.setAttribute('aria-valuetext', label.textContent);
    (bar.firstElementChild as HTMLElement).style.width = `${steps ? (step / steps) * 100 : 0}%`;
    syncCalibrationControls();
}
button('calibration-start').onclick = () =>
    work(async () => {
        if (fanEditor.dirty() || curveEditor.dirty() || preview) throw new Error('Save or discard fan drafts before measuring RPM.');
        if (!state) throw new Error('Reload settings first.');
        calibrationRevision++;
        calibrationProgress = null;
        renderCalibrationProgress(await request({ action: 'calibration.start', expected: state.settings_sha256 }));
    });
button('calibration-cancel').onclick = () =>
    work(async () => {
        calibrationRevision++;
        calibrationProgress = null;
        renderCalibrationProgress(await request({ action: 'calibration.cancel' }));
    });
async function refreshCalibration(): Promise<void> {
    const revision = calibrationRevision;
    try {
        const progress = await request({ action: 'calibration.status' });
        if (revision === calibrationRevision) renderCalibrationProgress(progress);
    } catch {
        if (revision !== calibrationRevision) {
            window.setTimeout(() => void refreshCalibration(), 6000);
            return;
        }
        calibrationProgress = null;
        document.getElementById('calibration-meter')!.hidden = true;
        syncCalibrationControls();
        document.getElementById('calibration-progress')!.textContent = 'Calibration status unavailable · reload before starting another measurement';
    }
    window.setTimeout(() => {
        void refreshCalibration();
    }, 6000);
}
void refreshCalibration();

for (const link of document.querySelectorAll<HTMLButtonElement>('[data-fan-section]')) {
    link.onclick = () => {
        let target = document.getElementById(link.dataset.fanSection!);
        const presetPage = document.getElementById('fan-preset-page');
        if (target?.id === 'fan-curves' && presetPage && !presetPage.hidden) target = presetPage;
        if (!target) return;
        fanFlow?.show(target);
        for (let parent: HTMLElement | null = target; parent; parent = parent.parentElement) {
            if (parent instanceof HTMLDetailsElement) parent.open = true;
        }
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
}

if (button('panel-read'))
    button('panel-read').onclick = () =>
        void work(async () => {
            const result = await request({ action: 'panel.read' });
            document.getElementById('panel-result')!.textContent =
                `Power: ${result.power} · Reset: ${result.reset} · Read at ${new Date().toLocaleTimeString()}`;
        });
function showPower(result: { readable?: boolean; mode?: string; last_set?: { mode: string; time: number }; verified?: boolean }): void {
    const label = (mode?: string) => ({ on: 'Power on', off: 'Stay off', last: 'Restore previous state' })[mode ?? ''] ?? 'Unknown';
    document.getElementById('power-result')!.textContent = result.readable
        ? 'Current board setting: ' + label(result.mode) + (result.verified === false ? ' · The board did not confirm the requested change.' : '')
        : result.last_set
          ? `Last sent: ${label(result.last_set.mode)} · ${new Date(result.last_set.time * 1000).toLocaleString()}. Hardware readback is unavailable.`
          : 'No previous command recorded. Hardware readback is unavailable.';
}
if (button('power-read')) button('power-read').onclick = () => void work(async () => showPower(await request({ action: 'power.read' })));
const syncPowerSave = () => {
    if (button('power-save')) button('power-save').disabled = working || !state || !input('power-confirm').checked;
};
if (input('power-confirm')) input('power-confirm').onchange = syncPowerSave;
if (input('power-mode'))
    input('power-mode').onchange = () => {
        input('power-confirm').checked = false;
        syncPowerSave();
    };
document.addEventListener('native-work-finished', () => {
    if (button('power-save')) button('power-save').disabled = !state || !input('power-confirm').checked;
});
if (button('power-save'))
    button('power-save').onclick = () =>
        void work(async () => {
            if (!state || !input('power-confirm').checked) throw new Error('Confirm the selected power recovery setting first.');
            input('power-confirm').checked = false;
            showPower(await request({ action: 'power.set', mode: input('power-mode').value, expected: state.settings_sha256, confirm: true }));
        });

if (button('led-discard')) button('led-discard').onclick = () => void work(() => reload([], true));
if (button('mqtt-discard')) button('mqtt-discard').onclick = () => void work(() => reload([...mqttBools, ...mqttTexts, 'mqtt_pass', 'mqtt-clear-password']));

function renderNativeDisks(): void {
    const host = document.getElementById('native-disk-status');
    if (!host) return;
    host.replaceChildren();
    const snapshot = state?.native_status;
    if (!snapshot?.disks || snapshot.state !== 'fresh') {
        host.textContent = 'Drive status is unavailable.';
        return;
    }
    const heading = document.createElement('h3');
    heading.textContent = 'Drive health';
    host.append(heading);
    const note = document.createElement('p');
    note.textContent =
        'Acknowledging accepts the current warning counts for the LED indicator. New or increasing counts warn again. TrueNAS alerts and pool errors are unchanged.';
    host.append(note);
    for (const [name, disk] of Object.entries(snapshot.disks)) {
        const row = document.createElement('div');
        row.className = 'tn-disk-health';
        const text = document.createElement('span');
        text.textContent = `${name} · ${disk.state} · ${disk.errors} errors${disk.smart ? ' · SMART warning' : ''}${disk.scanning ? ' · Scrub/resilver active' : ''}`;
        row.append(text);
        if (disk.errors > 0 || disk.smart) {
            const acknowledge = document.createElement('button');
            acknowledge.type = 'button';
            acknowledge.textContent = 'Acknowledge current counts';
            acknowledge.disabled = !/^[a-f0-9]{64}$/.test(disk.identity) || !['disks', 'pools', 'alerts'].every(key => snapshot.sources?.[key]);
            acknowledge.onclick = () =>
                void work(async () => {
                    await request({
                        action: 'smart.ack',
                        device: name,
                        identity: disk.identity,
                        errors: disk.errors,
                        smart: disk.smart,
                        expected: state?.led_sha256
                    });
                    await reload();
                });
            row.append(acknowledge);
        }
        host.append(row);
    }
    if (!Object.keys(snapshot.disks).length) host.append('No storage devices reported.');
}

function downloadProfile(profile: unknown, name: string): void {
    const blob = new Blob([JSON.stringify(profile, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob),
        link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
if (button('profile-export'))
    button('profile-export').onclick = () => void work(async () => downloadProfile(await request({ action: 'profile.export' }), 'ugreen-fan-profile.json'));
if (button('profile-export-draft'))
    button('profile-export-draft').onclick = () =>
        void work(async () => {
            collectFanDraft();
            downloadProfile(JSON.parse(input('profile-json').value), 'ugreen-fan-draft.json');
        });
if (input('profile-file'))
    input('profile-file').onchange = () => {
        const file = input('profile-file').files?.[0];
        if (!file) return;
        void work(async () => {
            try {
                if (file.size > 32768) throw new Error('Choose a fan profile smaller than 32 KiB.');
                const content = await file.text();
                let profile;
                try {
                    profile = JSON.parse(content);
                } catch {
                    /* Native converter also accepts upstream INI formats. */
                }
                let report = 'Imported native JSON profile.';
                if (!profile || profile.kind !== 'ugreen-nas-fan-profile') {
                    const converted = await request({ action: 'profile.import', content });
                    if (!converted.profile || typeof converted.profile !== 'object' || Array.isArray(converted.profile))
                        throw new Error('The native converter did not return a fan profile.');
                    profile = { schema: 1, kind: 'ugreen-nas-fan-profile', model: converted.model, fan: converted.profile };
                    report = [
                        converted.title || 'Converted fan profile',
                        ...(converted.warnings || []),
                        ...(converted.not_imported || []).map((item: string | { file?: string; key?: string; reason?: string }) =>
                            typeof item === 'string' ? item : [item.file, item.key, item.reason].filter(Boolean).join(': ')
                        )
                    ].join('\n');
                }
                if (!profile.fan || typeof profile.fan !== 'object' || Array.isArray(profile.fan)) throw new Error('Choose a valid fan profile.');
                const importReport = document.getElementById('profile-import-report');
                if (importReport) importReport.textContent = report;
                input('profile-json').value = JSON.stringify(profile, null, 2);
                invalidate();
                refreshFanEditors();
                document.getElementById('fan-form-message')!.textContent = 'Imported as a draft. Preview validates the profile before you apply it.';
            } finally {
                input('profile-file').value = '';
            }
        });
    };

if (button('mqtt-test'))
    button('mqtt-test').onclick = () =>
        void work(async () => {
            const values: Record<string, string> = {};
            for (const key of ['mqtt_host', 'mqtt_port', 'mqtt_user', 'mqtt_pass']) values[key] = input(key).value;
            values.mqtt_tls = input('mqtt_tls').checked ? '1' : '0';
            const result = await request({ action: 'mqtt.test', values, clear_password: input('mqtt-clear-password').checked });
            document.getElementById('mqtt-test-result')!.textContent = result.connected
                ? 'Connected successfully. Draft settings were not saved.'
                : 'Connection failed: ' + (result.reason || 'Broker did not accept the connection.');
        });

if (button('identify-start')) {
    const syncIdentify = () => {
        button('identify-start').disabled = working || !input('identify-ready').checked;
    };
    input('identify-ready').onchange = syncIdentify;
    input('identify-bay').onchange = () => {
        input('identify-ready').checked = false;
        syncIdentify();
    };
    button('identify-start').onclick = () =>
        void work(async () => {
            if (!input('identify-ready').checked) throw new Error('Confirm you are looking at the LEDs.');
            const result = await request({ action: 'led.identify', bay: input('identify-bay').value, expected: ledRevision, confirm: true });
            input('identify-ready').checked = false;
            button('identify-start').disabled = true;
            document.getElementById('identify-result')!.textContent =
                'Identification requested for ' + result.bay + ' for 15 seconds. The previous appearance is restored automatically.';
        });
    button('identify-stop').onclick = () =>
        void work(async () => {
            await request({ action: 'led.identify.stop', bay: input('identify-bay').value });
            document.getElementById('identify-result')!.textContent = 'Identification stopped and restoration completed for the selected bay.';
        });
}

initNativeText();

button('preserve-led-save').onclick = () =>
    void work(async () => {
        await request({
            action: 'settings.patch',
            values: { preserve_led_shutdown: input('preserve-led-shutdown').checked ? '1' : '0' },
            expected: state?.settings_sha256
        });
        await reload();
    });

const nativeCleanupButton = document.querySelector<HTMLButtonElement>('#native-cleanup');
nativeCleanupButton?.addEventListener('click', async () => {
    const status = document.getElementById('native-cleanup-status')!;
    nativeCleanupButton.disabled = true;
    try {
        const plan = await request({ action: 'host.cleanup.plan' });
        const tasks = Array.isArray(plan.tasks) ? plan.tasks.length : 0;
        if (!window.confirm(
            `Remove NAS Control’s native services and ${tasks} boot tasks? Cooling will return to firmware control. ` +
            'TrueNAS management may reconnect briefly. This dashboard, saved settings and NAS data will remain.'
        )) return;
        await request({ action: 'host.cleanup.apply', expected: plan.expected, confirm: true });
        status.textContent = 'Stopping native services and removing their boot tasks…';
        for (let attempt = 0; attempt < 60; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            let receipt;
            try {
                receipt = await request({ action: 'host.cleanup.status' });
            } catch {
                continue;
            }
            if (receipt.state === 'complete') {
                status.textContent = 'Native services and boot tasks removed. Settings and dashboard retained.';
                return;
            }
            if (receipt.state === 'failed') throw new Error('Cleanup did not finish. Check the TrueNAS host log before trying again.');
        }
        throw new Error('Cleanup was requested but could not be verified. Check the TrueNAS host log before trying again.');
    } catch (error) {
        status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
        nativeCleanupButton.disabled = false;
    }
});
