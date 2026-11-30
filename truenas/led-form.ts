import '../web/src/features/led/i18n/index';
import { t as ledText, type Key as LEDKey } from '../web/src/features/led/text';
import { preferredLanguage } from './preferences';
import { cardHead } from '../web/src/features/nas/ui/components';
import { choiceChips, type DraftEditor } from './draft';
type LEDField = {
    key: string;
    label: string;
    value?: string;
    choices?: readonly string[];
    range?: readonly [number, number];
    color?: boolean;
    bool?: boolean;
    slider?: boolean;
};
const fieldText: Record<string, LEDKey> = {
    shutdown_blink: 'shutdown.enable',
    shutdown_effect: 'shutdown.effect',
    shutdown_color: 'shutdown.color',
    alert_enabled: 'alerts.enable',
    alert_level: 'alerts.level',
    alert_color: 'alerts.color',
    standby_mode: 'display.standby',
    standby_level: 'display.standby_level',
    disk_color_mode: 'display.color_mode',
    smart_enabled: 'display.smart',
    smart_color: 'display.smart_color',
    error_enabled: 'display.error',
    activity_enabled: 'display.activity',
    night_enabled: 'night.enable',
    night_start: 'night.start',
    night_end: 'night.end',
    night_action: 'night.action',
    night_brightness: 'night.brightness',
    netdev_status: 'display.netdev',
    netdev_speed_enabled: 'display.speed',
    fx_name: 'effect.label',
    fx_speed: 'fxset.speed',
    fx_idle: 'fxset.idle',
    sync_color: 'display.sync_color'
};
const optionText: Record<string, Record<string, LEDKey>> = {
    mode: { manual: 'mode.manual', status: 'mode.status' },
    standby_mode: { normal: 'display.standby_normal', dim: 'display.standby_dim', off: 'display.standby_off', pulse: 'display.standby_pulse' },
    disk_color_mode: { own: 'display.color_own', temperature: 'display.color_temperature' },
    alert_level: { warning: 'alerts.level_warning', alert: 'alerts.level_alert' },
    night_action: { dim: 'night.dim', off: 'night.off' },
    netdev_status: { activity: 'display.netdev_activity', link: 'display.netdev_link', manual: 'display.netdev_manual' },
    fx_name: { rainbow: 'effect.rainbow', temperature: 'effect.temperature' }
};
const switches = [
    'shutdown_blink',
    'alert_enabled',
    'sync_enabled',
    'smart_enabled',
    'error_enabled',
    'activity_enabled',
    'night_enabled',
    'netdev_speed_enabled',
    'fx_reverse',
    'fx_idle'
];
const common: LEDField[] = [
    { key: 'shutdown_effect', label: 'Shutdown/reboot power LED effect', choices: ['blink', 'breath'], value: 'blink' },
    { key: 'shutdown_color', label: 'Shutdown/reboot color', color: true, value: '255 140 0' },
    { key: 'mode', label: 'LED mode', choices: ['manual', 'status'], value: 'manual' },
    { key: 'standby_mode', label: 'Standby appearance (requires known standby state)', choices: ['normal', 'dim', 'off', 'pulse'], value: 'dim' },
    { key: 'standby_level', label: 'Standby brightness %', range: [0, 100], value: '30' },
    { key: 'disk_color_mode', label: 'Disk color source', choices: ['own', 'temperature'], value: 'own' },
    { key: 'alert_level', label: 'Power LED alert threshold', choices: ['warning', 'alert'], value: 'warning' },
    { key: 'night_action', label: 'Night action', choices: ['dim', 'off'], value: 'dim' },
    { key: 'night_start', label: 'Night start (NAS time, HH:MM)', value: '22:00' },
    { key: 'night_end', label: 'Night end (NAS time, HH:MM)', value: '07:00' },
    { key: 'night_brightness', label: 'Night brightness', range: [0, 255], slider: true, value: '20' },
    { key: 'netdev_status', label: 'Network indication', choices: ['activity', 'link', 'manual'], value: 'activity' },
    { key: 'fx_name', label: 'Animated effect', choices: ['', 'rainbow', 'temperature'], value: '' },
    { key: 'fx_leds', label: 'Effect LEDs', value: 'power' },
    { key: 'fx_speed', label: 'Effect speed', range: [0, 4], value: '2' },
    ...(
        [
            ['10', '255 59 48'],
            ['100', '255 140 0'],
            ['1000', '255 214 10'],
            ['2500', '0 200 83'],
            ['5000', '0 200 200'],
            ['10000', '0 120 255']
        ] as const
    ).map(([speed, value]) => ({
        key: 'netdev_speed_' + speed,
        label: 'Network color at ' + (Number(speed) >= 1000 ? Number(speed) / 1000 + ' Gbit/s' : speed + ' Mbit/s'),
        color: true,
        value
    })),
    ...switches.map(key => ({
        key,
        label:
            (
                { sync_enabled: 'Show ZFS scrub/resilver', fx_reverse: 'Reverse animation direction', disk_error_color: 'Disk error color' } as Record<
                    string,
                    string
                >
            )[key] || key.replaceAll('_', ' '),
        bool: true,
        value: ['sync_enabled', 'smart_enabled', 'error_enabled', 'activity_enabled'].includes(key) ? '1' : '0'
    })),
    ...['disk_error_color', 'smart_color', 'sync_color', 'alert_color'].map(key => ({
        key,
        label:
            (
                { sync_enabled: 'Show ZFS scrub/resilver', fx_reverse: 'Reverse animation direction', disk_error_color: 'Disk error color' } as Record<
                    string,
                    string
                >
            )[key] || key.replaceAll('_', ' '),
        color: true,
        value: key === 'sync_color' ? '0 120 255' : ['disk_error_color', 'alert_color'].includes(key) ? '255 59 48' : '255 140 0'
    }))
];
const rgb = (value: string): string | null => {
    const parts = value.trim().split(/\s+/);
    if (parts.length !== 3 || !parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255)) return null;
    return '#' + parts.map(p => Number(p).toString(16).padStart(2, '0')).join('');
};

export function mountLEDForm(changed: () => void = () => {}): DraftEditor {
    window.UGREEN_LED_LANG = preferredLanguage();
    const source = document.getElementById('led-json') as HTMLTextAreaElement;
    const host = document.getElementById('led-form-fields')!;
    const message = document.getElementById('led-form-message')!;
    let loaded = '';
    let fields: LEDField[] = [];
    let touched = new Set<string>();
    let controls = new Map<string, HTMLInputElement | HTMLSelectElement>();
    const read = () => {
        const data = JSON.parse(source.value);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Load LED settings first.');
        return data;
    };
    const attempt = (fn: () => void) => {
        try {
            fn();
        } catch (error) {
            message.textContent = error instanceof Error ? error.message : 'Invalid LED settings';
        }
    };
    const load = () => {
        loaded = '';
        const data = read();
        host.replaceChildren();
        touched = new Set();
        controls = new Map();
        fields = [...common];
        const channels = ['power', 'netdev', 'disk1', 'disk2', 'disk3', 'disk4'];
        for (const key of Object.keys(data)) {
            const channel = /^(disk[1-9][0-9]?)_/.exec(key)?.[1];
            if (channel && !channels.includes(channel)) channels.push(channel);
        }
        if (Object.keys(data).some(k => k.startsWith('netdev2_'))) channels.push('netdev2');
        for (const led of channels)
            fields.push(
                { key: led + '_color', label: ledText('alerts.color'), color: true, value: led.startsWith('netdev') ? '0 200 83' : '255 160 0' },
                { key: led + '_brightness', label: ledText('row.brightness'), range: [0, 255], slider: true, value: '255' },
                { key: led + '_effect', label: ledText('row.effect'), choices: ['none', 'blink', 'breath'], value: 'none' },
                { key: led + '_on', label: 'On duration (ms)', range: [0, 65535], value: data[led + '_effect'] === 'breath' ? '1200' : '450' },
                { key: led + '_off', label: 'Off duration (ms)', range: [0, 65535], value: data[led + '_effect'] === 'breath' ? '900' : '450' }
            );
        for (let bay = 1; bay <= 4; bay++) fields.push({ key: 'bay' + bay + '_serial', label: 'Bay ' + bay + ' disk serial (blank: automatic)', value: '' });
        const groups = new Map<string, HTMLElement>();
        for (const field of fields) {
            const label = document.createElement(field.key === 'fx_leds' ? 'div' : 'label');
            label.style.display = 'block';
            const page = field.key.startsWith('night_') ? 'night' : /^(alert_|shutdown_)/.test(field.key) ? 'alerts' : 'led-settings';
            label.dataset.ledPages = page;
            if (document.querySelector('.tn-shell')) label.hidden = location.hash.slice(1) !== page;
            label.textContent = (fieldText[field.key] ? ledText(fieldText[field.key]!) : field.label) + ' ';
            if (data[field.key] === undefined) label.title = 'Default value. Only edited fields are saved.';
            const control = field.choices ? document.createElement('select') : document.createElement('input');
            const value = String(data[field.key] ?? field.value ?? '0');
            if (control instanceof HTMLSelectElement)
                control.replaceChildren(
                    ...field.choices!.map(v => {
                        const key =
                            optionText[field.key]?.[v] ??
                            (field.key.endsWith('_effect')
                                ? ({ none: 'effect.static', blink: 'effect.blink', breath: 'effect.breath' } as Record<string, LEDKey>)[v]
                                : undefined);
                        return new Option(key ? ledText(key) : v ? v.charAt(0).toUpperCase() + v.slice(1) : 'None', v);
                    })
                );
            else {
                control.type = field.color
                    ? 'color'
                    : field.bool
                      ? 'checkbox'
                      : field.slider
                        ? 'range'
                        : field.range
                          ? 'number'
                          : field.key.startsWith('night_')
                            ? 'time'
                            : 'text';
                if (field.range) {
                    control.min = String(field.range[0]);
                    control.max = String(field.range[1]);
                    control.step = '1';
                }
            }
            if (field.bool) (control as HTMLInputElement).checked = value === '1';
            else control.value = field.color ? rgb(value) || '#000000' : value;
            const helpKey = (
                {
                    standby_level: 'display.standby_level',
                    activity_enabled: 'display.activity_hint',
                    error_enabled: 'display.error_hint',
                    netdev_speed_enabled: 'display.speed_hint',
                    fx_idle: 'fxset.idle_hint',
                    night_enabled: 'night.intro',
                    shutdown_blink: 'shutdown.enable_hint'
                } as Record<string, LEDKey>
            )[field.key];
            if (helpKey) control.title = ledText(helpKey);
            const output = document.createElement('output');
            if (field.slider) output.textContent = control.value;
            changed();
            control.dataset.ledKey = field.key;
            const edit = () => {
                touched.add(field.key);
                if (field.key.endsWith('_effect')) {
                    const channel = field.key.slice(0, -7);
                    for (const suffix of ['on', 'off']) {
                        const key = channel + '_' + suffix;
                        const timing = controls.get(key);
                        if (timing && !data[key] && !touched.has(key)) timing.value = control.value === 'breath' ? (suffix === 'on' ? '1200' : '900') : '450';
                    }
                }
                if (field.slider) output.textContent = control.value;
                changed();
            };
            control.oninput = edit;
            control.onchange = edit;
            controls.set(field.key, control);
            label.append(
                field.key === 'fx_leds' && control instanceof HTMLInputElement
                    ? choiceChips(
                          control,
                          channels.map(channel => [
                              channel,
                              channel === 'power'
                                  ? 'Power'
                                  : channel.startsWith('netdev')
                                    ? 'Network ' + (channel.slice(6) || '1')
                                    : 'Drive ' + channel.slice(4)
                          ]),
                          'Effect LEDs'
                      )
                    : control
            );
            if (field.slider) label.append(output);
            const channel = /^(power|netdev2?|disk[1-9][0-9]?)_(color|brightness|effect|on|off)$/.exec(field.key)?.[1];
            const group =
                channel ?? (page !== 'led-settings' ? page : field.key.startsWith('bay') ? 'assignment' : field.key.startsWith('fx_') ? 'effects' : 'status');
            let card = groups.get(group);
            if (!card) {
                card = document.createElement(channel ? 'details' : 'section');
                card.className = 'unc-card tn-led-group';
                card.dataset.ledPages = page;
                card.hidden = label.hidden;
                const title =
                    channel === 'power'
                        ? 'Power LED'
                        : channel?.startsWith('netdev')
                          ? 'Network ' + (channel.slice(6) || '1') + ' LED'
                          : channel
                            ? 'Drive ' + channel.slice(4) + ' LED'
                            : ({
                                  night: 'Night mode',
                                  alerts: 'Alerts and shutdown',
                                  assignment: 'Drive assignment',
                                  effects: 'Animated effects',
                                  status: 'Status and activity'
                              }[group] ?? group);
                if (channel) {
                    card.id = 'led-channel-' + channel;
                    const summary = document.createElement('summary');
                    summary.textContent = title;
                    card.append(summary);
                } else card.innerHTML = cardHead(title);
                host.append(card);
                groups.set(group, card);
            }
            card.append(label);
        }
        loaded = source.value;
        message.textContent = 'Save LED settings applies edited fields directly; a running LED service reloads within five seconds.';
    };
    document.getElementById('led-form-load')!.onclick = () => attempt(load);
    const patch = (): Record<string, string> => {
        if (!touched.size) return {};
        if (!loaded || loaded !== source.value) throw new Error('LED settings changed. Load the form again.');
        const data = read();
        const patch: Record<string, string> = {};
        for (const field of fields) {
            if (!touched.has(field.key)) continue;
            const control = controls.get(field.key)!;
            let value = field.bool ? ((control as HTMLInputElement).checked ? '1' : '0') : control.value.trim();
            if (field.range && (!/^\d+$/.test(value) || Number(value) < field.range[0] || Number(value) > field.range[1]))
                throw new Error('Invalid ' + field.label);
            if (field.color) {
                if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error('Invalid color');
                value = [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16)).join(' ');
            }
            if (['night_start', 'night_end'].includes(field.key) && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)) throw new Error('Invalid night time');
            if (field.key === 'fx_leds' && value !== '' && !/^(power|netdev2?|disk[1-9][0-9]?)(,(power|netdev2?|disk[1-9][0-9]?))*$/.test(value))
                throw new Error('Invalid effect LED list');
            patch[field.key] = value;
        }
        const merged = { ...data, ...patch };
        if (
            merged.mode === 'status' &&
            merged.fx_name &&
            String(merged.fx_leds || 'power')
                .split(',')
                .some(led => led.startsWith('disk') || (led.startsWith('netdev') && merged.netdev_status !== 'manual'))
        )
            throw new Error('The effect overlaps LEDs owned by status mode.');
        return patch;
    };
    document.getElementById('led-form-use')!.onclick = () =>
        attempt(() => {
            if (!loaded || loaded !== source.value) throw new Error('LED settings changed. Load the form again.');
            source.value = JSON.stringify({ ...read(), ...patch() }, null, 2);
            loaded = source.value;
            touched.clear();
            changed();
            message.textContent = 'Draft updated. Save to apply.';
        });
    return { patch, load, dirty: () => touched.size > 0 };
}
