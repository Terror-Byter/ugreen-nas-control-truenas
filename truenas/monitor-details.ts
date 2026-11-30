import { renderCurves } from './curves';
import type { Bay, DaemonState, Dimm, Hardware, NetPort, Nvme } from '../web/src/core/contract';
import type { FanHistoryRange, FanHistoryResponse } from '../web/src/core/contract-fan-history';
import { deg, degDelta, fmtRam, fmtSize } from '../web/src/core/format';
import { escapeHtml } from '../web/src/core/html';
import { inside4800gtHtml, jackHtml, rear4800Shell, REAR_FAN_SVG } from '../web/src/features/nas/components/gt-case';
import { historyCard, mountHistory } from '../web/src/features/nas/fan/history';
import * as ui from '../web/src/features/nas/ui/components';
import { t, tEnum, tRaw, type Key } from '../web/src/features/nas/text';
import type { Snapshot } from './monitor';
import { diagnosticMarkdown } from './diagnostics';
import '../web/src/features/led/i18n';
import { createT, pickLang } from '../web/src/core/i18n';
import type { Key as LedKey } from '../web/src/features/led/i18n/en';

type InventoryNvme = Nvme & {
    pci_path?: string[];
    namespaces?: { id: string; size_bytes: number | null }[];
};

export type Inventory = {
    profile?: Record<string, string>;
    calibration?: Record<string, [number, number][]> | null;
    conflicts?: string[] | null;
    conflict_details?: { name: string; kind: string | null; controls: string[] }[];
    daemon?: (Partial<DaemonState> & { missing_sources?: string[] }) | null;
    watchdog?: { state: string; timeout: number; interval: number } | null;
    hardware: { bays: Bay[] | null; memory: Dimm[] | null; nvme: InventoryNvme[] | null; net: NetPort[] | null };
    system: { bios?: string; bios_date?: string; cpu?: string; threads?: number; kernel?: string; memory_kb?: number; uptime?: number };
};

const el = (id: string) => document.getElementById(id)!;
const line = (label: string, value: string) =>
    '<div class="monitor-line"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(value) + '</strong></div>';

// Hardware readback has four register modes. Software effects such as rainbow do
// not have their own mode register and cannot be identified from a single sample.
const registerEffects = new Map<string, LedKey>([
    ['off', 'effect.off'],
    ['on', 'effect.static'],
    ['blink', 'effect.blink'],
    ['breath', 'effect.breath']
]);
const byte = (value: number) => Number.isInteger(value) && value >= 0 && value <= 255;

function panelReadback(leds: Snapshot['leds'], unavailable: string): string {
    const lang = pickLang(window.UGREEN_NAS_LANG, 'en');
    const { t: ledText } = createT<LedKey>(window.ULC_I18N, lang);
    const brightness = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 });
    const headers = [t('led.title'), ledText('row.effect'), ledText('row.brightness'), ledText('colors.hex')];
    const rows = ['power', 'netdev', 'disk1', 'disk2', 'disk3', 'disk4'].map((key, index) => {
        const label = index === 0 ? t('case.power') : index === 1 ? t('case.lan_one') : t('sensors.bay', { n: index - 1 });
        const th = '<th scope="row">' + escapeHtml(label) + '</th>';
        const led = leds?.[key];
        const effect = led && registerEffects.get(led.mode);
        if (!led || !effect || !byte(led.brightness) || !Array.isArray(led.rgb) || led.rgb.length !== 3 || !led.rgb.every(byte)) {
            return '<tr>' + th + '<td colspan="3">' + escapeHtml(unavailable) + '</td></tr>';
        }
        const colour =
            '#' +
            led.rgb
                .map(v => v.toString(16).padStart(2, '0'))
                .join('')
                .toUpperCase();
        const percent = brightness.format(led.brightness / 255);
        return (
            '<tr>' +
            th +
            '<td>' +
            escapeHtml(ledText(effect)) +
            '</td><td>' +
            percent +
            ' <small>(' +
            led.brightness +
            '/255)</small></td><td><span class="led-swatch" aria-hidden="true" style="background-color:' +
            colour +
            '"></span><code>' +
            colour +
            '</code></td></tr>'
        );
    });
    return (
        '<table aria-labelledby="led-label"><thead><tr>' +
        headers.map(label => '<th scope="col">' + escapeHtml(label) + '</th>').join('') +
        '</tr></thead><tbody>' +
        rows.join('') +
        '</tbody></table>'
    );
}

export function caseHardware(snapshot: Snapshot | null): Hardware {
    const hw = snapshot?.inventory?.hardware;
    const bays = Array.from(
        { length: 4 },
        (_, i) => hw?.bays?.find(b => b.bay === i + 1 && b.present) ?? { bay: i + 1, present: false, standby: false, hdd: false, temp: null }
    );
    return {
        ok: true,
        model: snapshot?.model ?? '',
        host_os: 'truenas',
        bays,
        memory: hw?.memory ?? [],
        net: hw?.net ?? [],
        nvme: (hw?.nvme ?? []).map(d => ({
            ...d,
            boot: false,
            // Multiple controllers behind one bridge can share the same mapped root port.
            slot: hw?.nvme?.filter(other => other.slot === d.slot).length === 1 ? d.slot : '',
            temp: snapshot?.nvme?.find(n => n.id === d.id && n.model === d.model)?.composite ?? null
        }))
    };
}

let lastTraffic: { snapshot: Snapshot; time: number; rows: string } | null = null;

function trafficRows(snapshot: Snapshot | null): string {
    const time = Date.parse(snapshot?.observed_at ?? '');
    if (!snapshot || !Number.isFinite(time)) {
        lastTraffic = null;
        return '';
    }
    const previous = lastTraffic;
    if (previous?.snapshot === snapshot) return previous.rows;
    lastTraffic = { snapshot, time, rows: '' };
    const seconds = previous ? (time - previous.time) / 1000 : 0;
    if (!previous || seconds <= 0 || seconds > 20) return '';
    lastTraffic.rows = Object.entries(snapshot.traffic ?? {})
        .map(([name, counters]) => {
            const before = previous.snapshot.traffic?.[name];
            if (!counters || !before || ![counters.rx, counters.tx, before.rx, before.tx].every(v => typeof v === 'string' && /^\d{1,20}$/.test(v))) return '';
            const rx = BigInt(counters.rx) - BigInt(before.rx);
            const tx = BigInt(counters.tx) - BigInt(before.tx);
            if (rx < 0n || tx < 0n) return '';
            const rate = (n: bigint) => ((Number(n) * 8) / seconds / 1e6).toLocaleString(document.documentElement.lang, { maximumFractionDigits: 2 });
            return line(name, 'RX ' + rate(rx) + ' · TX ' + rate(tx) + ' Mbit/s');
        })
        .join('');
    return lastTraffic.rows;
}

export function details(snapshot: Snapshot | null, unavailable: string) {
    const hw = caseHardware(snapshot);
    const inventory = snapshot?.inventory;
    const download = el('download') as HTMLButtonElement;
    download.textContent = t('feedback.download');
    download.disabled = !snapshot;
    download.onclick = snapshot
        ? () => {
              const report = diagnosticMarkdown(snapshot, document.getElementById('offline-snapshot') !== null);
              const url = URL.createObjectURL(new Blob([report], { type: 'text/markdown' }));
              const a = document.createElement('a');
              a.href = url;
              a.download = 'diag.md';
              a.click();
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
        : null;
    const labels = {
        'rear-label': t('case.rear'),
        'inside-label': t('case.inside'),
        'system-label': t('system.title'),
        'led-label': t('led.title'),
        'history-label': t('hist.title')
    };
    for (const [id, label] of Object.entries(labels)) el(id).textContent = label;
    const caseFan = snapshot?.fans.find(f => f.driver === 'IT5571' && f.channel === 'fan3');
    const fan =
        '<div class="r-fan"><span class="unc-fan-icon">' +
        REAR_FAN_SVG +
        '</span><small>' +
        escapeHtml(t('fan.case_one') + ' · ' + (caseFan ? caseFan.rpm + ' ' + t('fan.rpm') : '—')) +
        '</small></div>';
    // The two physical 10G jacks cannot yet be linked to a verified Linux interface.
    el('rear').innerHTML = rear4800Shell(
        ['LAN 10G', 'LAN 10G'],
        (_n, x, y, label) => '<div class="r-abs r-lan" style="left:' + x + '%;top:' + y + '%">' + jackHtml(false, 0) + '<b>' + label + '</b><em>—</em></div>',
        fan
    );
    // Firmware can reuse a locator for multiple DIMMs. Keep both records in
    // System, but avoid assigning modules to sockets by enumeration order.
    const locators = hw.memory.map(d => d.locator?.trim().toLowerCase());
    const ambiguousMemory = locators.some(name => !name) || new Set(locators).size !== locators.length;
    el('inside').innerHTML = inside4800gtHtml(
        ambiguousMemory ? { ...hw, memory: [] } : hw,
        true,
        !inventory?.hardware.nvme || hw.nvme.some(n => !['m2-1', 'm2-2'].includes(n.slot))
    );
    el('inside-note').textContent = t('case.inside_hint_gt');
    el('leds').innerHTML = panelReadback(snapshot?.leds, unavailable);

    const sys = inventory?.system;
    el('system').innerHTML = sys
        ? [
              [t('system.cpu'), [sys.cpu, sys.threads && t('system.threads', { n: sys.threads })].filter(Boolean).join(' · ')],
              [t('system.memory'), sys.memory_kb ? fmtRam(Math.round(sys.memory_kb / 1024)) : '—'],
              [t('system.bios'), [sys.bios, sys.bios_date].filter(Boolean).join(' · ')],
              [t('system.kernel'), sys.kernel],
              [
                  t('system.uptime'),
                  sys.uptime == null
                      ? ''
                      : sys.uptime >= 86400
                        ? t('uptime.days', { d: Math.floor(sys.uptime / 86400), h: Math.floor(sys.uptime / 3600) % 24 })
                        : t('uptime.hours', { h: Math.floor(sys.uptime / 3600), m: Math.floor(sys.uptime / 60) % 60 })
              ],
              ...(inventory?.hardware.nvme ?? []).flatMap(drive => {
                  const addresses = (Array.isArray(drive.pci_path) ? drive.pci_path : []).filter(v => /^[0-9a-f]{4}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]$/.test(v));
                  const pci = addresses.length ? addresses.join(' → ') : drive.pci;
                  const rows = [[drive.id, [drive.model, pci && 'PCIe ' + pci].filter(Boolean).join(' · ')]];
                  for (const ns of Array.isArray(drive.namespaces) ? drive.namespaces : []) {
                      if (typeof ns?.id === 'string') rows.push([ns.id, fmtSize(ns.size_bytes) || '—']);
                  }
                  return rows;
              }),
              ...hw.net.map(n => [n.name, n.link ? n.speed_mbit + ' Mbit/s' : t('case.no_link')]),
              ...hw.memory.map(d => [
                  d.locator,
                  [d.size_mb ? fmtRam(d.size_mb) : t('case.empty'), d.type, d.manufacturer, d.configured_mt ? d.configured_mt + ' MT/s' : '']
                      .filter(Boolean)
                      .join(' · ')
              ])
          ]
              .map(([name, value]) => line(name || '—', value || '—'))
              .join('')
        : '';
    if (!sys) el('system').textContent = unavailable;
    if (Array.isArray(inventory?.conflicts)) {
        const findings = inventory.conflicts.map(name => {
            const finding = inventory.conflict_details?.find(row => row.name === name);
            const labels = (finding?.controls ?? []).map(c => (c === 'watchdog' ? t('watchdog.title') : tEnum('conflict.c_' + c, c)));
            if (finding?.kind) labels.push(tEnum('conflict.k_' + finding.kind, finding.kind));
            return [name, ...labels].join(' · ');
        });
        el('system').insertAdjacentHTML('beforeend', line(t('system.conflicts'), findings.join(' / ') || t('conflict.none')));
    }
    el('system').insertAdjacentHTML('beforeend', trafficRows(snapshot));
    const control = inventory?.daemon;
    const owners = control?.conflict?.join(', ');
    const alert = el('cooling-alert');
    const reason = control?.unapplied;
    const warning = reason
        ? t('conflict.unapplied', {
              name: owners || unavailable,
              reason: tEnum('failsafe.' + reason, reason)
          })
        : '';
    if (alert.textContent !== warning) alert.textContent = warning;
    alert.hidden = !warning;
    const profile = inventory?.profile ?? {};
    el('curves-label').textContent = t('curves.heading');
    el('curves').innerHTML = renderCurves(profile);
    const fields: [string, Key][] = [
        ['cpu_curve', 'fan.cpu'],
        ['case_curve', 'fan.case_one'],
        ['cpu_crit', 'safety.row_cpu'],
        ['disk_crit', 'safety.row_disk'],
        ['nvme_offset', 'safety.nvme_offset'],
        ['min_pct', 'safety.min']
    ];
    const rows = fields.flatMap(([key, title]) => {
        const raw = profile[key]?.trim();
        if (!raw) return [];
        if (key.endsWith('_curve')) return [line(t(title) + ' · °C / %', raw)];
        if (key === 'min_pct') return [line(t(title), raw + ' %')];
        const value = Number(raw);
        const temperature = /^[+-]?\d+(?:\.\d+)?$/.test(raw) && Number.isFinite(value) ? (key === 'nvme_offset' ? degDelta(value) : deg(value)) : raw;
        return [line(t(title), temperature)];
    });
    if (profile.mode) rows.unshift(line(t('nav.settings') + ' · ' + t('mode.title'), tEnum('mode.' + profile.mode, profile.mode)));
    if (profile.quiet_enabled)
        rows.push(
            line(
                t('schedule.quiet'),
                profile.quiet_enabled === '1' ? [profile.quiet_from, profile.quiet_to].filter(Boolean).join(' – ') || t('leds.on') : t('leds.off')
            )
        );
    if (profile.quiet_days) rows.push(line(t('schedule.days'), profile.quiet_days));
    if (profile.quiet_scope) rows.push(line(t('schedule.scope'), tEnum('schedule.scope_' + profile.quiet_scope, profile.quiet_scope)));
    if (profile.quiet_cap) rows.push(line(t('schedule.cap'), profile.quiet_cap + ' %'));
    for (const [id, points] of Object.entries(inventory?.calibration ?? {})) {
        if (points.length)
            rows.push(
                line(
                    t(id === 'fan1' ? 'fan.cpu' : 'fan.case_one') + ' · % / ' + t('fan.rpm'),
                    points.map(([pct, rpm]) => pct + '% / ' + rpm + ' ' + t('fan.rpm')).join(' · ')
                )
            );
    }
    if (control) {
        if (owners) rows.push(line(t('system.conflicts'), t('conflict.title', { name: owners })));
        if (control.mode) rows.unshift(line(t('mode.title'), tEnum('mode.' + control.mode, control.mode)));
        for (const [id, pct] of Object.entries(control.targets ?? {})) {
            if (id === 'fan1' || id === 'fan3') rows.push(line(t(id === 'fan1' ? 'fan.cpu' : 'fan.case_one'), pct + ' %'));
        }
        if (typeof control.cpu_temp === 'number' || control.cpu_temp === null) {
            rows.push(line(t('temps.cpu') + ' · ' + t('hist.temp'), control.cpu_temp === null ? t('inputs.no_reading') : deg(control.cpu_temp)));
        }
        if (typeof control.case_temp === 'number') {
            const source = control.case_from === 'disk' ? t('ov.follows_disk') : control.case_from === 'nvme' ? t('ov.follows_nvme', { name: 'NVMe' }) : '';
            rows.push(line(t('fan.case_one') + ' · ' + t('hist.legend_drive'), [source, deg(control.case_temp)].filter(Boolean).join(' · ')));
        }
        if (typeof control.quiet_active === 'boolean') {
            const capped = Number.isInteger(control.cap) && control.cap! >= 0 && control.cap! <= 100;
            rows.push(line(t('hist.mod.quiet'), control.quiet_active ? (capped ? control.cap + ' %' : t('leds.on')) : t('leds.off')));
        }
        if (control.job === 'pool_scan') rows.push(line(t('schedule.jobs'), 'ZFS scrub/resilver'));
        if (control.job === 'mover' || control.job === 'parity') {
            rows.push(line(t('schedule.jobs'), tEnum('schedule.live_job.' + control.job, control.job)));
        }
        if (Array.isArray(control.missing_sources)) {
            for (const kind of control.missing_sources) {
                const label = kind === 'nic' || kind === 'script' ? tEnum('hist.kind.' + kind, kind) : tEnum('inputs.kind_' + kind, kind);
                rows.push(line(t('inputs.title'), t('inputs.unavailable', { label })));
            }
        }
        if (control.failsafe) rows.push(line(t('safety.emergency'), tEnum('failsafe.' + control.failsafe, control.failsafe)));
        if (control.stalled?.length) rows.push(line(t('safety.stall_title'), control.stalled.join(', ')));
    }
    if (inventory?.watchdog)
        rows.push(
            line(
                t('watchdog.title'),
                tEnum('watchdog.state.' + inventory.watchdog.state, inventory.watchdog.state) +
                    (inventory.watchdog.timeout > 0 ? ' · ' + inventory.watchdog.timeout + ' s' : '')
            )
        );
    el('safety-label').textContent = t('nav.safety');
    el('safety').innerHTML = rows.join('');
    if (!rows.length) el('safety').textContent = unavailable;
}

export function initDetails(unavailable: string) {
    el('about-label').textContent = t('nav.about');
    el('source-link').textContent = t('about.github_hint');
    el('license-link').textContent = t('about.license_badge');
    el('credits-link').textContent = t('about.thanks');
    const panel = el('history-panel') as HTMLDetailsElement;
    const root = el('history');
    const ctx = { ui, t, tRaw, tEnum };
    root.innerHTML = historyCard(ctx);
    const read = async (range: FanHistoryRange): Promise<FanHistoryResponse> => {
        const fixture = el('offline-snapshot');
        let data: FanHistoryResponse | null;
        if (fixture) data = JSON.parse(fixture.textContent!).history?.[range] ?? null;
        else {
            const response = await fetch('history.php?range=' + range, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
            if (!response.ok) throw Error(String(response.status));
            data = await response.json();
        }
        if (!data) throw Error(unavailable);
        return data;
    };
    const refresh = mountHistory(
        ctx,
        root,
        root.querySelector('[data-body]')!,
        root.querySelector('[data-legend]')!,
        root.querySelector('[data-note]')!,
        read,
        () => panel.open && !document.hidden
    );
    panel.addEventListener('toggle', () => refresh());
    return refresh;
}
