import { buildSpec, specMode, specDisks, specParts } from '../web/src/features/nas/fan/input-spec';
import type { FanInputsResponse } from '../web/src/core/contract-fan-inputs';
import { deg } from '../web/src/core/format';
import { t } from '../web/src/features/nas/text';
let report: FanInputsResponse | null = null;
let sampledAt = 0;
export function sampledInputs(): FanInputsResponse | null {
    return Date.now() - sampledAt < 30000 ? report : null;
}
type InputTest = (spec: string) => Promise<{ reading?: number | null; usable?: boolean; detail?: string }>;
let runTest: InputTest | undefined;
export function configureInputTest(test: InputTest): void {
    runTest = test;
}
const pickers = new Map<HTMLElement, () => void>();
export function updateSensorChoices(value: FanInputsResponse | null): void {
    report = value && Array.isArray(value.options) && Array.isArray(value.disks) ? value : null;
    sampledAt = Date.now();
    document.dispatchEvent(new Event('fan-input-samples'));
    for (const [host, draw] of pickers) {
        if (!host.isConnected) pickers.delete(host);
        else draw();
    }
}
export function sensorPicker(source: HTMLInputElement): HTMLElement {
    const host = document.createElement('div');
    host.className = 'tn-sensor-picker';
    const select = document.createElement('select');
    select.setAttribute('aria-label', source.dataset.fanKey + ' sensor source');
    const choices = document.createElement('div');
    const note = document.createElement('small');
    const advanced = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Advanced sensor expression';
    advanced.append(summary, source);
    const test = document.createElement('button');
    test.type = 'button';
    test.textContent = 'Test source once';
    const result = document.createElement('p');
    result.setAttribute('role', 'status');
    const testNote = document.createElement('small');
    testNote.textContent =
        'Explicit test: scripts run with native timeout/output limits and no network or device access. Tests do not save settings. Automatic tests use saved offsets and ignored drives, not the current draft.';
    let revision = 0;
    source.addEventListener('input', () => {
        revision++;
        result.textContent = '';
    });
    source.addEventListener('change', () => {
        revision++;
        result.textContent = '';
    });
    test.onclick = async () => {
        const spec = !source.value || source.value === 'auto' ? (/^(cpu_|fan\.fan1\.)/.test(source.dataset.fanKey || '') ? 'cpu' : 'auto') : source.value,
            version = revision;
        if (!runTest) return;
        test.disabled = true;
        result.textContent = 'Testing source…';
        try {
            const reply = await runTest(spec);
            if (revision !== version || !host.isConnected) return;
            result.textContent =
                reply.usable && typeof reply.reading === 'number' && Number.isFinite(reply.reading)
                    ? `Test result · ${deg(reply.reading)} · ${spec}`
                    : `No reading · ${reply.detail || spec}`;
        } catch (error) {
            if (revision === version && host.isConnected) result.textContent = error instanceof Error ? error.message : 'Source test failed';
        } finally {
            test.disabled = false;
        }
    };
    host.append(select, choices, note, advanced, testNote, test, result);
    const commit = (value: string) => {
        source.value = value;
        source.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const draw = () => {
        const mode = specMode(source.value);
        const options = new Map([
            ['auto', 'Automatic'],
            ['disk_max', 'Hottest selected drive'],
            ['disk_avg', 'Average selected drives'],
            ['max', 'Hottest of several sources']
        ]);
        for (const o of report?.options ?? []) {
            if (o.kind === 'auto') continue; // The native option's reading belongs to the case fallback, not both groups.
            options.set(o.spec, o.label + (o.reading == null ? (o.usable ? ' · not sampled' : ' · unavailable') : ' · ' + deg(o.reading)));
        }
        if (!options.has(mode)) options.set(mode, mode + ' · saved expression');
        select.replaceChildren(...[...options].map(([value, label]) => new Option(label, value)));
        select.value = mode;
        // Refreshes replace the checkboxes. Keep keyboard users on the same source
        // (or the mode selector if a previously offered source has disappeared).
        const active = choices.ownerDocument.activeElement;
        const focusedChoice = active instanceof HTMLInputElement && choices.contains(active) ? active.value : undefined;
        let nextFocus: HTMLInputElement | undefined;
        choices.replaceChildren();
        const selected = new Set((mode === 'max' ? specParts(source.value) : specDisks(source.value)).filter(Boolean));
        const rows =
            mode === 'max'
                ? (report?.options ?? []).filter(o => !['auto', 'max'].includes(o.kind)).map(o => ({ value: o.spec, label: o.label }))
                : mode.startsWith('disk_')
                  ? (report?.disks ?? []).map(d => ({
                        value: d.name,
                        label: d.name + ' · ' + (d.standby ? t('inputs.standby') : d.temp == null ? 'unavailable' : deg(d.temp))
                    }))
                  : [];
        for (const value of selected) if (!rows.some(row => row.value === value)) rows.push({ value, label: value + ' · unavailable' });
        for (const row of rows) {
            const label = document.createElement('label');
            label.className = 'unc-chipcheck';
            const check = document.createElement('input');
            check.type = 'checkbox';
            check.value = row.value;
            check.checked = selected.has(row.value);
            if (row.value === focusedChoice) nextFocus = check;
            check.onchange = () => {
                if (check.checked) selected.add(row.value);
                else selected.delete(row.value);
                commit(buildSpec(mode, mode === 'max' ? [] : [...selected], mode === 'max' ? [...selected] : []));
            };
            const box = document.createElement('span');
            box.className = 'unc-chipcheck-box';
            label.append(check, box, document.createTextNode(row.label));
            choices.append(label);
        }
        if (focusedChoice !== undefined) (nextFocus ?? select).focus({ preventScroll: true });
        note.textContent = report
            ? 'Selections are drafts. Missing sources follow the saved fallback rule. Scripts are listed, never run by this picker.'
            : 'Live sensor list unavailable. Your saved expression is preserved.';
    };
    select.onchange = () => {
        commit(buildSpec(select.value, [], []));
        draw();
    };
    source.addEventListener('change', draw);
    pickers.set(host, draw);
    draw();
    return host;
}
