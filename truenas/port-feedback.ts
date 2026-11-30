import type { Snapshot } from './monitor';

// Public reports use an explicit field allowlist. Never serialize the snapshot,
// its driver keys, device identifiers or the full diagnostics download.
const clean = (v: unknown): string =>
    typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._+()/:-]{0,119}$/.test(v.trim()) ? v.trim() : '';
const number = (v: unknown, min: number, max: number, unit = ''): string =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v + unit : '';
const temperature = (v: unknown) => number(v, -50, 150, ' °C');
const capacity = (v: unknown) => typeof v === 'number' && v > 0 && v <= 1e16 ? (v / 1e9).toFixed(1) + ' GB' : '';
const rows = <T>(value: T[] | null | undefined, limit = 32): T[] => Array.isArray(value) ? value.slice(0, limit) : [];
const choice = (value: unknown, choices: readonly string[]) => typeof value === 'string' && choices.includes(value) ? value : '';
const yesNo = (value: unknown) => typeof value === 'boolean' ? (value ? 'yes' : 'no') : '';

export function portFeedbackReport(description: string, sample?: Snapshot, build?: string): string {
    const text = description.trim().slice(0, 4000);
    const lines = ['# UGREEN NAS Control · TrueNAS port', '', '## What happened', '', text || '(add a description)'];
    if (!sample) return lines.join('\n') + '\n';
    const h = (name: string) => lines.push('', '### ' + name, '');
    const row = (title: string, ...values: string[]) => lines.push('    ' + title + ': ' + (values.filter(Boolean).join(' · ') || 'Unavailable'));
    const inv = sample.inventory;
    const sys = inv?.system;
    const hw = inv?.hardware;
    lines.push('', '## Hardware and software snapshot');
    h('System');
    row('NAS model', clean(sample.model));
    row('TrueNAS release', clean(sample.truenas_version));
    row('Dashboard build', /^[0-9a-f]{16}$/.test(build ?? '') ? build! : '');
    row('Linux kernel', clean(sys?.kernel));
    row('BIOS', clean(sys?.bios), clean(sys?.bios_date));
    row('CPU', clean(sys?.cpu), number(sys?.threads, 1, 1024, ' logical threads'));
    row('Host memory', sys?.memory_kb ? number(Math.round(sys.memory_kb / 1024), 1, 16777216, ' MiB') : '');
    row('Host uptime', number(sys?.uptime, 0, 1e10, ' s'));

    h('Memory and storage');
    const dimms = rows(hw?.memory);
    if (!dimms.length) row('Installed DIMMs');
    for (const [i, dimm] of dimms.entries())
        if (dimm) row('DIMM ' + (i + 1), number(dimm.size_mb, 1, 1048576, ' MiB'), clean(dimm.type),
            clean(dimm.manufacturer), clean(dimm.part_number), number(dimm.configured_mt, 1, 20000, ' MT/s configured'),
            number(dimm.speed_mt, 1, 20000, ' MT/s rated'));
    for (const item of rows(sample.dimm_temperatures))
        if (item && number(item.slot, 1, 32) && temperature(item.celsius)) row('DIMM slot ' + item.slot + ' sensor', temperature(item.celsius));
    const bays = rows(hw?.bays);
    if (!bays.length) row('SATA bay inventory');
    for (const b of bays) {
        if (!b || !Number.isInteger(b.bay) || b.bay < 1 || b.bay > 32) continue;
        row('SATA bay ' + b.bay, b.occupancy_unknown || typeof b.present !== 'boolean' ? 'Occupancy unavailable' : !b.present ? 'Empty' : 'Occupied',
            ...(b.present && !b.occupancy_unknown ? [b.hdd ? 'HDD' : 'SSD', clean(b.model), capacity(b.size_bytes),
                b.standby ? 'Standby' : temperature(b.temp)] : []));
    }
    const nvme = rows(hw?.nvme);
    if (!nvme.length) row('NVMe inventory');
    for (const [i, drive] of nvme.entries()) {
        if (!drive) continue;
        const sensor = rows(sample.nvme).find(n => n?.id === drive.id && n?.model === drive.model);
        row('NVMe drive ' + (i + 1), choice(drive.slot, ['m2-1', 'm2-2', 'm2', 'system', 'pcie']),
            clean(drive.model), capacity(drive.size_bytes), temperature(sensor?.composite ?? drive.temp));
        for (const [j, extra] of rows(sensor?.extra).entries())
            if (extra && temperature(extra.celsius)) row('  Temperature sensor ' + (j + 1), temperature(extra.celsius));
        for (const [j, ns] of rows(drive.namespaces).entries())
            if (ns && capacity(ns.size_bytes)) row('  Namespace ' + (j + 1), capacity(ns.size_bytes));
    }

    h('Cooling and sensor readings');
    // No raw driver, label or interface name is shared: a name can embed a MAC address.
    const readings = rows(sample.temperatures, 64).filter(t => t && temperature(t.celsius));
    const sensors: [string, typeof readings[number] | undefined][] = [
        ['CPU temperature', readings.find(t => /^(Tctl|CPU|Package id 0)$/i.test(t.label)) ?? readings.find(t => t.driver === 'k10temp' && t.channel === 'temp1') ?? readings.find(t => t.label === 'Tdie')],
        ['CPU die temperature', readings.find(t => t.label === 'Tdie')],
        ['Integrated GPU temperature', readings.find(t => t.driver === 'amdgpu' && t.label === 'edge')],
        ['Mainboard temperature', readings.find(t => t.driver === 'IT5571' && t.channel === 'board_celsius')],
        ['Controller temperature', readings.find(t => t.driver === 'IT5571' && t.channel === 'chip_cpu_celsius')]
    ];
    for (const [label, sensor] of sensors) row(label, temperature(sensor?.celsius));
    for (const [i, t] of readings.filter(t => /^(?:en|eth)/.test(t.driver)).entries())
        row('Ethernet sensor ' + (i + 1), choice(t.label, ['PHY Temperature', 'MAC Temperature']), temperature(t.celsius));
    const daemon = inv?.daemon;
    row('Fan service mode', choice(daemon?.mode, ['auto', 'firmware', 'silent', 'standard', 'performance', 'custom', 'manual', 'enabled', 'active', 'disabled', 'off']));
    if (daemon) {
        row('Fan failsafe active', typeof daemon.failsafe === 'string' ? yesNo(Boolean(daemon.failsafe)) : '');
        row('Cooling conflict reported', Array.isArray(daemon.conflict) ? yesNo(daemon.conflict.length > 0) : '');
    }
    for (const [i, fan] of rows(sample.fans).entries()) {
        if (!fan) continue;
        const channel = fan.channel;
        const gt = fan.driver === 'IT5571' && (channel === 'fan1' || channel === 'fan3');
        const firmware = gt ? sample.control?.firmware_curve?.[channel] : undefined;
        row(gt ? (channel === 'fan1' ? 'CPU fan' : 'Case fan') : 'Fan sensor ' + (i + 1),
            number(fan.rpm, 0, 30000, ' RPM'),
            typeof firmware === 'boolean' ? (firmware ? 'firmware curve' : 'software control') : '',
            gt ? number(sample.control?.duty_percent?.[channel], 0, 100, '% measured duty') : '',
            gt ? number(daemon?.targets?.[channel], 0, 100, '% requested duty') : '',
            gt && rows(daemon?.stalled).includes(channel) ? 'stall reported' : '');
    }
    if (!sample.fans.length) row('Fan RPM');
    row('Controller watchdog armed', yesNo(sample.control?.watchdog_armed));

    h('Ethernet and front panel');
    for (const [i, nic] of rows(hw?.net).entries()) {
        if (!nic) continue;
        row('Ethernet port ' + (i + 1), typeof nic.link === 'boolean' ? (nic.link ? 'Link up' : 'Link down') : '',
            nic.link ? number(nic.speed_mbit, 1, 400000, ' Mbit/s negotiated') : '', number(nic.max_mbit, 1, 400000, ' Mbit/s supported'));
    }
    if (!hw?.net?.length) row('Ethernet link data');
    for (const [key, label] of [['power', 'Power LED'], ['netdev', 'Network LED'], ['disk1', 'Bay 1 LED'],
        ['disk2', 'Bay 2 LED'], ['disk3', 'Bay 3 LED'], ['disk4', 'Bay 4 LED']] as const) {
        const led = sample.leds?.[key];
        if (led) row(label, choice(led.mode, ['off', 'on', 'blink', 'breath']), number(led.brightness, 0, 255, '/255 brightness'),
            Array.isArray(led.rgb) && led.rgb.length === 3 && led.rgb.every(v => Number.isInteger(v) && v >= 0 && v <= 255)
                ? 'RGB ' + led.rgb.join(', ') : '');
    }

    h('Telemetry health');
    for (const [key, label] of [['tach', 'Fan controller'], ['panel', 'Front panel'], ['inventory', 'Hardware inventory']] as const) {
        const source = sample.sources?.[key];
        row(label, choice(source?.state, ['fresh', 'expired']), number(source?.age_seconds, 0, 1e10, ' s old at capture'));
    }
    return lines.join('\n') + '\n';
}

export function setupPortFeedback(): void {
    const panel = document.getElementById('unc-feedback');
    if (!panel) return;
    const get = <T extends HTMLElement>(name: string) => panel.querySelector<T>('#tn-feedback-' + name)!;
    const description = get<HTMLTextAreaElement>('description');
    const include = get<HTMLInputElement>('include');
    const preview = get<HTMLButtonElement>('preview');
    const out = get('output');
    const actions = get('actions');
    const status = get('status');
    let content = '';
    let version = 0;
    function clear(): void {
        version++;
        content = '';
        out.textContent = '';
        out.hidden = actions.hidden = true;
        status.textContent = '';
    }
    description.addEventListener('input', clear);
    include.addEventListener('change', clear);
    preview.addEventListener('click', async () => {
        clear();
        const revision = version;
        const comment = description.value;
        preview.disabled = true;
        try {
            let snapshot: Snapshot | undefined;
            if (include.checked) {
                const response = await fetch('status.php', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(6000) });
                if (!response.ok) throw new Error('Hardware summary unavailable. Uncheck it to create a text-only report.');
                snapshot = await response.json();
                if (!snapshot || !Array.isArray(snapshot.fans) || !Array.isArray(snapshot.temperatures))
                    throw new Error('Hardware summary unavailable. Uncheck it to create a text-only report.');
            }
            if (revision !== version) return;
            content = portFeedbackReport(comment, snapshot, panel.dataset.buildId);
            out.textContent = content;
            out.hidden = actions.hidden = false;
            status.textContent = 'Review what will be copied or downloaded. Nothing has been sent.';
        } catch (error) {
            if (revision === version) status.textContent = error instanceof Error ? error.message : 'Could not generate the report.';
        } finally { preview.disabled = false; }
    });
    get('copy').addEventListener('click', async () => {
        if (!content) return;
        try {
            await navigator.clipboard.writeText(content);
            status.textContent = 'Report copied. Nothing has been sent.';
        } catch { status.textContent = 'Copy is unavailable here. Select the preview text or download the report.'; }
    });
    get('download').addEventListener('click', () => {
        if (!content) return;
        const href = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = href;
        a.download = 'ugreen-truenas-report.md';
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    });
}
