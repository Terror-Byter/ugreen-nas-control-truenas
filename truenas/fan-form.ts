import { sensorPicker } from './sensor-picker';
import { cardHead } from '../web/src/features/nas/ui/components';
import { t, type Key } from '../web/src/features/nas/text';
import { choiceChips, type DraftEditor } from './draft';
import { validValue, RANGES, ON_MISSING, DAYS, JOB_MODES } from '../web/src/features/nas/fan/fields';

type Field = { key: string; label: string; value?: string; range?: readonly [number, number]; choices?: readonly string[]; bool?: boolean; v1?: boolean };
const optionLabels: Record<string, string> = {
    bios: 'BIOS',
    quiet: 'Quiet',
    standard: 'Standard',
    performance: 'Performance',
    full: 'Full speed',
    custom: 'Custom curve',
    fallback: 'Use fallback source',
    curve_low: 'Use lowest curve point',
    hold: 'Hold last speed',
    case: 'Case fans',
    all: 'All fans',
    off: 'Off',
    floor: 'Minimum speed',
    boost: 'Speed boost'
};
const basic: Field[] = [
    { key: 'mode', label: 'Mode', choices: ['bios', 'quiet', 'standard', 'performance', 'full', 'custom'], value: 'bios', v1: true },
    { key: 'min_pct', label: 'Minimum duty %', range: [10, 60], value: '20', v1: true },
    { key: 'cpu_crit', label: 'CPU emergency temperature °C', range: [70, 105], value: '90', v1: true },
    { key: 'disk_crit', label: 'Disk emergency temperature °C', range: [40, 70], value: '55', v1: true },
    { key: 'nvme_offset', label: 'NVMe offset °C', range: [0, 40], value: '0', v1: true },
    { key: 'ignore_drives', label: 'Ignored drives (comma separated)', value: '', v1: true },
    { key: 'case_follows_cpu', label: 'Case follows CPU', bool: true, v1: true },
    { key: 'stall_notify', label: 'Notify on stalled fans', bool: true, value: '1', v1: true }
];
const quiet: Field[] = [
    { key: 'quiet_enabled', label: 'Enable quiet hours', bool: true },
    { key: 'quiet_from', label: 'Quiet hours start (HH:MM)', value: '23:00' },
    { key: 'quiet_to', label: 'Quiet hours end (HH:MM)', value: '07:00' },
    { key: 'quiet_days', label: 'Days', value: DAYS.join(',') },
    { key: 'quiet_cap', label: 'Quiet duty cap %', range: RANGES.quiet_cap, value: '40' },
    { key: 'quiet_scope', label: 'Quiet scope', choices: ['case', 'all'], value: 'case' }
];

export function mountFanForm(changed: () => void): DraftEditor {
    const source = document.getElementById('profile-json') as HTMLTextAreaElement;
    const host = document.getElementById('fan-form-fields')!;
    const message = document.getElementById('fan-form-message')!;
    let loaded = '';
    let fields: Field[] = [];
    let touched = new Set<string>();
    let controls = new Map<string, HTMLInputElement | HTMLSelectElement>();
    const read = () => {
        const profile = JSON.parse(source.value);
        if (!profile?.fan || typeof profile.fan !== 'object' || Array.isArray(profile.fan)) throw new Error('Load a profile first.');
        return profile;
    };
    const attempt = (fn: () => void) => {
        try {
            fn();
        } catch (error) {
            message.textContent = error instanceof Error ? error.message : 'Invalid settings';
        }
    };
    const load = () => {
        loaded = '';
        const profile = read();
        fields = [
            ...basic,
            ...quiet,
            { key: 'job_parity', label: 'ZFS scrub/resilver rule', choices: JOB_MODES, value: 'off' },
            { key: 'job_parity_pct', label: 'Pool activity floor % / boost percentage points', range: RANGES.job_parity_pct, value: '40' }
        ];
        const groups = new Set([
            'cpu_',
            'case_',
            ...Object.keys(profile.fan)
                .map(k => /^(fan\.[a-z0-9]+\.)/.exec(k)?.[1])
                .filter((x): x is string => !!x)
        ]);
        for (const prefix of groups) {
            const group = prefix === 'cpu_' ? 'CPU' : prefix === 'case_' ? 'Case' : prefix.split('.')[1]!;
            const labels = {
                deadband: t('shaping.deadband') + ' %',
                start_pct: t('shaping.start_pct') + ' %',
                start_ms: t('shaping.start_ms') + ' ms',
                min_run: t('shaping.min_run') + ' %',
                up_step: t('shaping.up_step') + ' % / 2 s',
                down_step: t('shaping.down_step') + ' % / 2 s'
            };
            const defaults = { deadband: 0, start_pct: 0, start_ms: 0, min_run: Number(profile.fan.min_pct || 20), up_step: 100, down_step: 2 };
            fields.push({ key: prefix + 'input', label: `${group} temperature input`, value: 'auto' });
            for (const key of ['deadband', 'start_pct', 'start_ms', 'min_run', 'up_step', 'down_step'] as const)
                fields.push({ key: prefix + key, label: `${group} ${labels[key]}`, range: RANGES[key], value: String(defaults[key]) });
            fields.push({ key: prefix + 'on_missing', label: `${group} missing-input behavior`, choices: ON_MISSING, value: 'fallback' });
            fields.push({ key: prefix + 'allow_off', label: `${group} allow fan stop`, bool: true });
        }
        host.replaceChildren();
        touched = new Set();
        controls = new Map();
        const sections = new Map<string, HTMLElement>();
        for (const [key, title] of [
            ['mode', t('mode.title')],
            ['inputs', t('inputs.title')],
            ['shaping', t('shaping.title')],
            ['schedule', t('schedule.title')],
            ['safety', t('nav.safety')]
        ]) {
            const section = document.createElement('section');
            section.className = 'unc-card tn-fan-section';
            section.id = 'fan-' + key;
            section.innerHTML = cardHead(title!);
            const grid = document.createElement('div');
            grid.className = 'tn-field-grid';
            section.append(grid);
            host.append(section);
            sections.set(key!, grid);
        }
        const fanGroups = new Map<string, HTMLElement>();
        for (const field of fields) {
            const sensorField = /(?:cpu_|case_|fan\.[^.]+\.)input$/.test(field.key);
            const label = document.createElement(sensorField || field.key === 'quiet_days' ? 'div' : 'label');
            label.style.display = 'block';
            label.textContent = field.label + ' ';
            const shapingKey = /(?:cpu_|case_|fan\.[^.]+\.)(deadband|start_pct|start_ms|min_run|up_step|down_step|allow_off)$/.exec(field.key)?.[1];
            if (shapingKey) {
                const help = document.createElement('small');
                help.className = 'tn-field-help';
                help.textContent = t(('shaping.' + shapingKey + '_hint') as Key);
                label.append(help);
            }
            if (profile.fan[field.key] === undefined) label.title = 'Default value. Only edited fields are saved.';
            const control = field.choices ? document.createElement('select') : document.createElement('input');
            if (control instanceof HTMLSelectElement) control.replaceChildren(...field.choices!.map(v => new Option(optionLabels[v] ?? v, v)));
            else {
                control.type = field.bool ? 'checkbox' : field.range ? 'number' : ['quiet_from', 'quiet_to'].includes(field.key) ? 'time' : 'text';
                if (field.range) {
                    control.min = String(field.range[0]);
                    control.max = String(field.range[1]);
                    control.step = '1';
                }
            }
            const value = String(profile.fan[field.key] ?? field.value ?? '0');
            if (field.bool) (control as HTMLInputElement).checked = value === '1';
            else control.value = value;
            control.dataset.fanKey = field.key;
            if (sensorField) control.setAttribute('aria-label', field.label);
            control.onchange = () => {
                control.dataset.edited = 'true';
                touched.add(field.key);
                changed();
            };
            control.oninput = () => {
                control.dataset.edited = 'true';
                touched.add(field.key);
                changed();
            };
            controls.set(field.key, control);
            label.append(
                sensorField && control instanceof HTMLInputElement
                    ? sensorPicker(control)
                    : field.key === 'quiet_days' && control instanceof HTMLInputElement
                      ? choiceChips(
                            control,
                            DAYS.map((day, i) => [
                                day,
                                new Intl.DateTimeFormat(document.documentElement.lang || 'en', { weekday: 'short', timeZone: 'UTC' }).format(
                                    new Date(Date.UTC(2024, 0, 1 + i))
                                )
                            ]),
                            'Quiet days'
                        )
                      : control
            );
            const group =
                field.key === 'mode'
                    ? 'mode'
                    : /(?:input|on_missing)$/.test(field.key)
                      ? 'inputs'
                      : /^(quiet_|job_)/.test(field.key)
                        ? 'schedule'
                        : /(?:deadband|start_pct|start_ms|min_run|up_step|down_step|allow_off)$/.test(field.key)
                          ? 'shaping'
                          : 'safety';
            if (group === 'inputs' || group === 'shaping') {
                const prefix = /^(cpu_|case_|fan\.[^.]+\.)/.exec(field.key)?.[1] || 'other';
                const key = group + prefix;
                let panel = fanGroups.get(key);
                if (!panel) {
                    panel = document.createElement('section');
                    panel.className = `unc-fan-${group === 'inputs' ? 'inputs' : 'shaping'}-group tn-fan-group`;
                    const heading = document.createElement('h3');
                    heading.textContent = prefix === 'cpu_' ? t('fan.cpu') : prefix === 'case_' ? t('fan.case_one') : prefix.split('.')[1] || 'Fan';
                    panel.append(heading);
                    sections.get(group)!.append(panel);
                    fanGroups.set(key, panel);
                }
                panel.append(label);
            } else sections.get(group)!.append(label);
        }
        loaded = source.value;
        message.textContent = 'Only edited fields change. Preview includes these edits; apply to save.';
    };
    document.getElementById('fan-form-load')!.onclick = () => attempt(load);
    const patch = (): Record<string, string> => {
        if (!touched.size) return {};
        if (!loaded || source.value !== loaded) throw new Error('The profile changed. Load the form again.');
        const profile = read();
        const patch: Record<string, string> = {};
        for (const field of fields) {
            if (!touched.has(field.key)) continue;
            const control = controls.get(field.key)!;
            const value = field.bool ? ((control as HTMLInputElement).checked ? '1' : '0') : control.value.trim();
            if (field.range && (!/^\d+$/.test(value) || Number(value) < field.range[0] || Number(value) > field.range[1]))
                throw new Error(`${field.label}: enter an integer from ${field.range[0]} to ${field.range[1]}.`);
            if (!field.v1 && !validValue(field.key, value)) throw new Error(`Invalid ${field.label}.`);
            if (field.key === 'ignore_drives' && value && !value.split(',').every(v => /^[A-Za-z0-9_.-]{1,40}$/.test(v.trim())))
                throw new Error('Invalid ignored drive list.');
            patch[field.key] = value;
        }
        const merged = { ...profile.fan, ...patch };
        if (merged.quiet_enabled === '1' && merged.quiet_from && merged.quiet_from === merged.quiet_to)
            throw new Error('Quiet hours start and end must differ.');
        return patch;
    };
    document.getElementById('fan-form-use')!.onclick = () =>
        attempt(() => {
            if (!loaded || source.value !== loaded) throw new Error('The profile changed. Load the form again.');
            const profile = read();
            profile.fan = { ...profile.fan, ...patch() };
            source.value = JSON.stringify(profile, null, 2);
            loaded = source.value;
            touched.clear();
            changed();
            message.textContent = 'Draft updated. Preview and apply to save.';
        });
    return { patch, load, dirty: () => touched.size > 0 };
}
