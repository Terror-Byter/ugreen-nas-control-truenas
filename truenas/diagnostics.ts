import type { Snapshot } from './monitor';

// Support reports use stable field names. Build from individual display fields so a new
// collector field (for example, a disk serial) cannot silently enter the download.
export function diagnosticMarkdown(s: Snapshot, simulated: boolean): string {
    const lines = ['# UGREEN NAS Control · TrueNAS', '', simulated ? 'Simulated readings' : 'Live readings'];
    // Indented Markdown is literal text, including hardware strings containing markup.
    function row(name: string, ...values: (string | number | undefined | null | false)[]) {
        const value = values.filter(v => v !== '' && v !== undefined && v !== null && v !== false).join(' · ');
        lines.push('    ' + (name + ' = ' + (value || 'unavailable')).replace(/[\r\n\t]+/g, ' '));
    }
    function section(name: string) {
        lines.push('', '## ' + name, '');
    }
    section('System');
    row('Observed', s.observed_at);
    row('Model', s.model);
    const inv = s.inventory;
    const sys = inv?.system;
    row('CPU', sys?.cpu, sys?.threads ? sys.threads + ' threads' : null);
    row('Memory', sys?.memory_kb ? Math.round(sys.memory_kb / 1024) + ' MiB' : null);
    row('Kernel', sys?.kernel);
    row('BIOS', sys?.bios, sys?.bios_date);

    section('Hardware');
    const hw = inv?.hardware;
    if (!hw?.memory?.length) row('DIMM inventory');
    for (const [i, dimm] of (hw?.memory ?? []).entries()) {
        row('DIMM record ' + (i + 1), dimm.size_mb + ' MiB', dimm.type, dimm.configured_mt ? dimm.configured_mt + ' MT/s' : null);
    }
    if (!hw?.bays?.length) row('Bay inventory');
    for (const bay of hw?.bays ?? []) {
        row(
            'SATA bay ' + bay.bay,
            bay.present === false ? 'no SATA device detected' : bay.present === true ? 'occupied' : null,
            bay.present && bay.model,
            bay.present && bay.temp != null && bay.temp + ' °C'
        );
    }
    for (const drive of hw?.nvme ?? []) {
        const path = Array.isArray(drive.pci_path) ? drive.pci_path.join(' → ') : drive.pci;
        row('NVMe controller', drive.id, drive.model, path && 'PCIe ' + path);
        if (Array.isArray(drive.namespaces)) {
            for (const ns of drive.namespaces) {
                if (typeof ns?.id === 'string') row('NVMe namespace', ns.id, ns.size_bytes != null && ns.size_bytes + ' bytes');
            }
        } else if (drive.size_bytes > 0) {
            // Older collectors expose only the capacity of the first namespace.
            row('NVMe namespace', drive.id + 'n1', drive.size_bytes + ' bytes');
        }
    }
    for (const drive of s.nvme ?? []) {
        row('NVMe sensor', drive.model, drive.composite != null ? drive.composite + ' °C' : null);
    }
    for (const [i, nic] of (hw?.net ?? []).entries()) {
        row('Ethernet record ' + (i + 1), nic.link ? 'link up' : 'link down', nic.link && nic.speed_mbit > 0 && nic.speed_mbit + ' Mbit/s');
    }

    if (s.sources) {
        section('Telemetry sources');
        for (const key of ['tach', 'panel', 'inventory'] as const) {
            const source = s.sources[key];
            row(key, source?.state, source && source.age_seconds + ' s old at poll');
        }
    }

    section('Cooling');
    for (const t of s.temperatures) {
        // Linux can derive Ethernet interface names from a MAC address.
        const driver = /^(en|eth)/.test(t.driver) ? 'Ethernet' : t.driver;
        row(driver + ' ' + t.channel, t.label, t.celsius + ' °C');
    }
    if (!s.fans.length) row('Tachometers');
    for (const fan of s.fans) {
        const it5571 = fan.driver === 'IT5571';
        const auto = it5571 ? s.control?.firmware_curve[fan.channel] : undefined;
        const duty = s.control?.duty_percent?.[fan.channel];
        row(
            fan.driver + ' ' + fan.channel,
            fan.rpm + ' RPM',
            auto === undefined ? null : auto ? 'firmware curve' : 'manual',
            auto === false && duty != null && duty + '% observed duty'
        );
    }
    row('Controller watchdog', s.control ? (s.control.watchdog_armed ? 'armed' : 'off') : null);
    row('Watchdog service', inv?.watchdog?.state);
    const daemon = inv?.daemon;
    row('Fan daemon mode', daemon?.mode);
    for (const id of ['fan1', 'fan3']) {
        const target = daemon?.targets?.[id];
        if (typeof target === 'number') row(id + ' requested duty', target + '%');
    }
    if (daemon?.failsafe) row('Failsafe reason', daemon.failsafe);
    if (daemon?.unapplied) row('Unapplied emergency', daemon.unapplied);
    if (daemon?.conflict?.length) row('Fan control yielded to', ...daemon.conflict);
    if (daemon?.stalled?.length) row('Stalled channels', ...daemon.stalled);
    if (!inv?.conflicts?.length) row('Detected conflicts', inv?.conflicts ? 'none detected' : null);
    for (const name of inv?.conflicts ?? []) {
        const finding = inv?.conflict_details?.find(f => f.name === name);
        row('Detected conflict', name, finding?.kind, finding?.controls.join(', '));
    }

    section('LED controller');
    const leds = Object.entries(s.leds ?? {});
    if (!leds.length) row('Readback');
    for (const [channel, led] of leds) row(channel, led.mode, led.brightness + '/255', 'RGB ' + led.rgb.join(', '));
    return lines.join('\n') + '\n';
}
