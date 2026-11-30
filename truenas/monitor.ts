import { initShell, renderOverview } from './shell';
import { renderSourceHealth, type SourceHealth } from './source-health';
import { initPreferences, preferredLanguage } from './preferences';
import { caseHardware, details, initDetails, type Inventory } from './monitor-details';
import { sensorRow, type SensorVal } from '../web/src/features/nas/ui/sensor-row';
import { icon, cardHead, type IconName } from '../web/src/features/nas/ui/components';
import { deg, speedText, tempClass } from '../web/src/core/format';
import { frontHtml } from '../web/src/features/nas/components/front';
import { t } from '../web/src/features/nas/text';

type Channel = { label: string; driver: string; channel: string };
export type Snapshot = {
    sources?: SourceHealth | null;
    inventory?: Inventory | null;
    model: string | null;
    observed_at: string;
    truenas_version?: string | null;
    temperatures: (Channel & { celsius: number })[];
    control?: { watchdog_armed: boolean; firmware_curve: Record<string, boolean>; duty_percent?: Record<string, number> } | null;
    dimm_temperatures?: { slot: number; celsius: number }[];
    nvme?: { id: string; model: string | null; composite: number | null; extra: { label: string; celsius: number }[] }[];
    traffic?: Record<string, { rx: string; tx: string }>;
    links?: Record<string, { state?: 'up' | 'down' | null; role: string | null; speed_mbit: number | null }>;
    leds?: Record<string, { mode: string; brightness: number; rgb: number[] }>;
    fans: (Channel & { rpm: number })[];
};

const language = preferredLanguage();
window.UGREEN_NAS_LANG = language;
document.documentElement.lang = language;
const copy = {
    en: ['Monitoring only', 'Case layout · Bay occupancy and LED state unavailable', 'Reading unavailable', 'Simulated readings'],
    de: ['Nur Überwachung', 'Gehäuseansicht · Schachtbelegung und LED-Status unbekannt', 'Messwert nicht verfügbar', 'Simulierte Messwerte'],
    es: ['Solo monitorización', 'Chasis · Ocupación de bahías y estado LED desconocidos', 'Lectura no disponible', 'Lecturas simuladas'],
    fr: ['Surveillance seule', 'Boîtier · Occupation des baies et état des LED inconnus', 'Mesure indisponible', 'Mesures simulées'],
    it: ['Solo monitoraggio', 'Telaio · Occupazione vani e stato LED sconosciuti', 'Lettura non disponibile', 'Letture simulate'],
    nl: ['Alleen monitoring', 'Behuizing · Bezetting en ledstatus onbekend', 'Meting niet beschikbaar', 'Gesimuleerde metingen'],
    zh: ['仅监测', '机箱布局 · 盘位占用和指示灯状态未知', '读数不可用', '模拟读数']
}[language];
const refreshHistory = initDetails(copy[2]!);
initShell();
const panelNote = {
    en: 'Controller LED readings · Bay occupancy unknown',
    de: 'LED-Controllerwerte · Schachtbelegung unbekannt',
    es: 'Lecturas LED del controlador · Ocupación desconocida',
    fr: 'LED du contrôleur · Occupation inconnue',
    it: 'LED del controller · Occupazione sconosciuta',
    nl: 'Controller-leds · Bezetting onbekend',
    zh: '控制器指示灯读数 · 盘位占用未知'
};
const element = (id: string) => document.getElementById(id)!;
element('sensors-title').textContent = t('nav.sensors');
element('case-note').textContent = copy[1]!;

const nicRoles = {
    en: ['Active', 'Standby'],
    de: ['Aktiv', 'Bereitschaft'],
    es: ['Activo', 'En espera'],
    fr: ['Actif', 'En veille'],
    it: ['Attivo', 'In attesa'],
    nl: ['Actief', 'Stand-by'],
    zh: ['活动', '备用']
}[language];

function renderSensors(snapshot: Snapshot | null): void {
    const readings = element('readings');
    const group = (title: string, symbol: IconName, rows: string[]) => {
        if (!rows.length) return;
        const card = document.createElement('article');
        card.className = 'unc-card unc-sn-group';
        card.dataset.group = symbol;
        card.innerHTML = cardHead(title, { ico: symbol }) + '<div class="unc-sn-list one">' + rows.join('') + '</div>';
        readings.append(card);
    };
    const temperatures = snapshot?.temperatures ?? [];
    const tempValue = (sensor: Channel & { celsius: number }, label = ''): SensorVal => ({
        label,
        text: deg(sensor.celsius),
        level: tempClass(sensor.celsius, label ? 'other' : 'cpu')
    });
    const board = temperatures
        .filter(s => !/^(?:en|eth)/.test(s.driver))
        .map(s => {
            if (s.driver === 'IT5571') {
                const mainboard = s.channel === 'board_celsius';
                return sensorRow({
                    ico: icon(mainboard ? 'board' : 'fan'),
                    name: mainboard ? t('temps.board') : t('sensors.chip_sensor', { n: 1 }),
                    src: 'ITE IT5571',
                    vals: [{ label: '', text: deg(s.celsius), level: tempClass(s.celsius, 'other') }]
                });
            }
            const cpu = s.driver === 'k10temp';
            const name =
                cpu && ['Tctl', 'Tdie', 'temp1'].includes(s.label) ? t('temps.cpu') : s.driver === 'amdgpu' && s.label === 'edge' ? t('temps.gpu') : s.label;
            return sensorRow({ ico: icon(cpu ? 'chip' : 'pcie'), name, src: s.driver + ' · ' + s.label, vals: [tempValue(s)] });
        });
    const missing: SensorVal = { label: '', text: '—', level: 'na' };
    if (!temperatures.some(s => s.driver === 'k10temp')) board.unshift(sensorRow({ ico: icon('chip'), name: t('temps.cpu'), vals: [missing] }));
    group(t('sensors.group_board'), 'chip', board);
    const fans = (snapshot?.fans ?? []).map(f =>
        sensorRow({
            ico: icon('fan'),
            name: f.driver === 'IT5571' && f.channel === 'fan1' ? t('fan.cpu') : f.driver === 'IT5571' && f.channel === 'fan3' ? t('fan.case_one') : f.label,
            src: f.driver + ' · ' + f.channel,
            vals: [
                ...(f.driver === 'IT5571' && typeof snapshot?.control?.firmware_curve[f.channel] === 'boolean'
                    ? [{ label: '', text: snapshot.control.firmware_curve[f.channel] ? t('fan.auto') : t('led.mode_manual'), level: '' }]
                    : []),
                ...(f.driver === 'IT5571' && snapshot?.control?.duty_percent?.[f.channel] != null
                    ? [{ label: t('sensors.power'), text: snapshot.control.duty_percent[f.channel] + ' %', level: '' }]
                    : []),
                { label: '', text: f.rpm + ' ' + t('fan.rpm'), level: '' }
            ]
        })
    );
    if (!fans.length) fans.push(sensorRow({ ico: icon('fan'), name: t('sensors.group_fans'), vals: [missing] }));
    if (snapshot?.control)
        fans.push(
            sensorRow({
                ico: icon('chip'),
                name: 'IT5571 Watchdog',
                vals: [{ label: '', text: snapshot.control.watchdog_armed ? t('leds.on') : t('leds.off'), level: '' }]
            })
        );
    group(t('sensors.group_fans'), 'fan', fans);
    group(
        t('sensors.group_ssd'),
        'm2',
        (snapshot?.nvme ?? []).map(drive => {
            const value = (label: string, celsius: number | null): SensorVal => ({
                label,
                text: celsius == null ? '—' : deg(celsius),
                level: tempClass(celsius, 'nvme')
            });
            return sensorRow({
                ico: icon('m2'),
                name: drive.id,
                src: drive.model ?? '',
                vals: [value(t('sensors.composite'), drive.composite), ...drive.extra.map(s => value(s.label, s.celsius))]
            });
        })
    );
    const attached = snapshot?.inventory?.hardware.bays?.filter(b => b.present) ?? [];
    group(
        t('sensors.group_drives'),
        'drives',
        attached.map(b =>
            sensorRow({
                ico: icon('drives'),
                name: t('sensors.bay', { n: b.bay }),
                src: [b.model, b.device].filter(Boolean).join(' · '),
                vals: [{ label: '', text: b.temp == null ? '—' : deg(b.temp), level: tempClass(b.temp, 'disk') }]
            })
        )
    );
    const network = temperatures.filter(s => /^(?:en|eth)/.test(s.driver));
    const interfaces = new Set([...network.map(s => s.driver), ...Object.keys(snapshot?.links ?? {})]);
    group(
        t('sensors.group_net'),
        'net',
        [...interfaces].sort().map(iface => {
            const link = snapshot?.links?.[iface];
            const role = link?.role === 'active' ? nicRoles[0] : link?.role === 'backup' ? nicRoles[1] : '';
            return sensorRow({
                ico: icon('net'),
                title: iface,
                name: role ? t('case.lan_one') + ' · ' + role : iface,
                src: [role && iface, link?.state === 'down' ? t('case.no_link') : link?.speed_mbit && speedText(link.speed_mbit)].filter(Boolean).join(' · '),
                vals: network.filter(s => s.driver === iface).map(s => tempValue(s, s.label.replace(/ Temperature$/, '')))
            });
        })
    );
}

function render(snapshot: Snapshot | null, simulated: boolean): void {
    element('readings').replaceChildren();
    const model = snapshot?.model ?? '';
    const known = /^DXP4800\s+GT$/i.test(model);
    element('case-card').hidden = !known;
    if (known) {
        element('model').textContent = model;
        const drawing = element('case');
        const hardware = caseHardware(snapshot);
        const reported = snapshot?.inventory?.hardware.bays ?? [];
        // The native bay map sees SATA only. An unplaced NVMe may be in any U.2-capable bay.
        const placed = hardware.nvme.filter(d => d.slot === 'm2-1' || d.slot === 'm2-2');
        const unplaced =
            !snapshot?.inventory?.hardware.nvme ||
            placed.length !== hardware.nvme.length ||
            snapshot.nvme?.some(n => !placed.some(d => n.id === d.id && (!n.model || n.model === d.model)));
        const empty = new Set(reported.filter(b => !unplaced && b.present === false).map(b => b.bay));
        drawing.innerHTML = frontHtml(hardware);
        drawing.querySelectorAll('.unc-nbay').forEach((slot, i) => {
            const label = slot.querySelector('.info.empty');
            if (label && !empty.has(i + 1)) label.textContent = '—';
        });
        const leds = snapshot?.leds;
        if (leds?.power) {
            const paint = (lamp: HTMLElement | null, channel: string) => {
                const led = leds[channel];
                if (!lamp || !led) return;
                const level = led.mode === 'off' ? 0 : led.brightness / 255;
                const rgb = led.rgb.map(c => Math.round(c * level));
                lamp.classList.add('reported');
                lamp.style.background = 'rgb(' + rgb.join(',') + ')';
                lamp.title = channel + ' · ' + led.mode + ' · ' + led.brightness + '/255';
            };
            paint(drawing.querySelector('.unc-pled.power'), 'power');
            paint(drawing.querySelector('.unc-pled.lan'), 'netdev');
            drawing.querySelectorAll<HTMLElement>('.unc-nbay .bar').forEach((lamp, i) => paint(lamp, 'disk' + (i + 1)));
        }
        const bays = hardware.bays ?? [];
        const present = bays.filter(b => b.present);
        const knownEmpty = bays.filter(b => !b.present && empty.has(b.bay));
        const note = element('case-note');
        if (present.length) {
            note.textContent = present.map(b => [t('sensors.bay', { n: b.bay }), b.model || b.device].filter(Boolean).join(' · ')).join(' / ');
        } else if (knownEmpty.length === 4) {
            note.textContent = t('case.drives') + ' (SATA) · ' + t('cc.none');
        } else if (knownEmpty.length) {
            note.textContent = knownEmpty.map(b => t('sensors.bay', { n: b.bay }) + ' · ' + t('case.empty')).join(' / ');
        } else {
            note.textContent = leds?.power ? panelNote[language] : copy[1]!;
        }
    }
    const time = snapshot ? new Date(snapshot.observed_at).toLocaleTimeString(language) : copy[2];
    element('sample').textContent = [simulated ? copy[3] : t('head.online'), time].join(' · ');
    if (model && !known) element('sample').textContent += ' · ' + model;
    renderSourceHealth(snapshot?.sources, language, copy[2]!);
    renderSensors(snapshot);
    renderOverview(snapshot);
    details(snapshot, copy[2]!);
}

let lastSampleTime = '';
let displayed: Snapshot | null = null;

async function poll(): Promise<void> {
    try {
        const response = await fetch('status.php', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error(String(response.status));
        const snapshot: Snapshot = await response.json();
        if (!Array.isArray(snapshot.temperatures) || !Array.isArray(snapshot.fans) || !Number.isFinite(Date.parse(snapshot.observed_at)))
            throw new Error('Invalid telemetry');
        render(snapshot, false);
        displayed = snapshot;
        lastSampleTime = new Date(snapshot.observed_at).toLocaleTimeString(language);
    } catch {
        displayed = null;
        renderOverview(null);
        if (lastSampleTime) {
            renderSourceHealth(null, language, copy[2]!);
            details(null, copy[2]!);
            const hw = caseHardware(null);
            hw.model = element('model').textContent ?? '';
            element('case').innerHTML = frontHtml(hw);
            element('case')
                .querySelectorAll('.info.empty')
                .forEach(label => {
                    label.textContent = '—';
                });
            element('case-note').textContent = copy[1]!;
            element('sample').textContent = [copy[2], lastSampleTime].join(' · ');
            element('readings')
                .querySelectorAll('.unc-t')
                .forEach(value => {
                    value.textContent = '—';
                    value.className = 'unc-t na';
                });
            element('readings')
                .querySelectorAll<HTMLElement>('[data-group="net"] .unc-sn-row')
                .forEach(row => {
                    row.querySelector('strong')!.textContent = row.title;
                    row.querySelector('.unc-sn-name small')?.remove();
                });
        } else {
            render(null, false);
        }
    } finally {
        refreshHistory();
        window.setTimeout(poll, 5000);
    }
}

const fixture = document.getElementById('offline-snapshot');
initPreferences(language, () => {
    if (displayed) render(displayed, Boolean(fixture));
    refreshHistory(true);
});
if (fixture) {
    displayed = JSON.parse(fixture.textContent!);
    render(displayed, true);
} else void poll();
