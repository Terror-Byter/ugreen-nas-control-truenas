import { hostText } from './cockpit-text';
import { diagnosticMarkdown } from './diagnostics';
import type { DiagResult, LedBay, LedStatusResponse, SavedLedEffect, SavedLedEffects } from '../web/src/core/contract';
import type { Params, PlatformTransport } from '../web/src/core/api';
import { MODE_IDS, type Mode, type Settings } from '../web/src/core/contract';
import type { FanProfileFile } from '../web/src/core/contract-fan-inputs';
import type { Snapshot } from './monitor';
import { originalHardware, originalStatus, originalLEDs, type NativeAdmin, type NativeUIConfig } from './cockpit-model';

export type NativeRequest = <T>(action: string, values?: Record<string, unknown>) => Promise<T>;
async function readWithDeadline<T>(fn: (signal: AbortSignal) => Promise<T>, deadline = 12000): Promise<T> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), deadline);
    try {
        return await fn(abort.signal);
    } finally {
        clearTimeout(timer);
    }
}

export const nativeRequest: NativeRequest = async <T>(action: string, values: Record<string, unknown> = {}): Promise<T> => {
    const request = async (signal?: AbortSignal): Promise<T> => {
        const r = await fetch('control.php', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-UGREEN-Control': '1' },
            body: JSON.stringify({ action, ...values }),
            signal: signal ?? null
        });
        const body = await r.json();
        if (!r.ok || body.ok !== true) throw new Error(body.error || `HTTP ${r.status}`);
        return body.result as T;
    };
    // Bound dashboard reads only. Never abort or repeat a possibly committed write.
    return ['status', 'calibration.status', 'ui.config', 'ui.bays', 'profile.export'].includes(action)
        ? readWithDeadline(request)
        : request();
};
export function createNativeTransport(
    request: NativeRequest = nativeRequest,
    read: <T>(url: string) => Promise<T> = url => readWithDeadline(async signal => {
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
    }),
    monitoringOnly: () => boolean = () => false
) {
    let admin: NativeAdmin | undefined;
    let config: NativeUIConfig | undefined;
    let profile: FanProfileFile | undefined;
    let revision = '';
    let configRevision = '';
    let ledRevision = '';
    let initialize: Promise<void> | undefined;
    let writePending = false;
    let statusEpoch = 0;
    let calibrationState = '';
    let lastStatusConfig: { admin: NativeAdmin; config: NativeUIConfig; progress: Record<string, unknown> } | undefined;
    let bayReadings: { rows: LedBay[]; at: number } | undefined;
    let bays: LedBay[] = [];
    let diagnostic: DiagResult | null = null;
    const previews = new Map<string, { profile: FanProfileFile; expected: string; token: string }>();
    const displayKey = 'ugreen-truenas-monitor.display';
    function readDisplayPreferences(): { theme?: string; unit?: string; both?: boolean } {
        try {
            const value = JSON.parse(localStorage.getItem(displayKey) || '{}');
            if (value && typeof value === 'object' && !Array.isArray(value)) return value;
        } catch {
            // Inaccessible or invalid storage is not a status error.
        }
        return {};
    }
    const display = (): Partial<Settings> => {
        const saved = readDisplayPreferences();
        return {
            ui_lang: window.UGREEN_NAS_LANG_SETTING || 'en',
            ui_theme: saved.theme === 'system' ? 'auto' : saved.theme === 'light' ? 'light' : 'dark',
            ui_unit: saved.unit === 'f' ? 'f' : 'c',
            ui_unit_both: saved.both === true
        };
    };
    async function boot(): Promise<void> {
        if (monitoringOnly()) throw new Error('Sign in to make changes.');
        if (config && profile && admin) return;
        initialize ||= (async () => {
            const before = await request<NativeAdmin>('status');
            const [c, p] = await Promise.all([request<NativeUIConfig>('ui.config'), request<FanProfileFile>('profile.export')]);
            const after = await request<NativeAdmin>('status');
            if (before.settings_sha256 !== after.settings_sha256) throw new Error('Settings changed while loading; reload the page.');
            admin = after;
            config = c;
            profile = p;
            revision = after.settings_sha256;
            configRevision = revision;
            ledRevision = after.led_sha256;
        })().catch(error => {
            initialize = undefined;
            throw error;
        });
        await initialize;
    }
    async function refreshAfterWrite(): Promise<void> {
        const previousLEDRevision = ledRevision;
        config = undefined;
        profile = undefined;
        initialize = undefined;
        await boot();
        // Saving fan settings must not rebase an unsaved LED schedule in another page.
        if (previousLEDRevision) ledRevision = previousLEDRevision;
    }
    async function commitFan(patch: Record<string, string>, reset: string[] = []) {
        const next = structuredClone(profile!);
        Object.assign(next.fan, patch);
        for (const key of reset) delete next.fan[key];
        const plan = await request<{ token: string; settings_sha256: string }>('profile.preview', { profile: next });
        if (plan.settings_sha256 !== revision) throw new Error('Settings changed; reload before saving.');
        const saved = await request<{ settings_sha256: string }>('profile.apply', { profile: next, token: plan.token, expected: revision, reset });
        return { next, saved };
    }
    async function applyFan(patch: Record<string, string>, reset: string[] = []): Promise<void> {
        await commitFan(patch, reset);
        await refreshAfterWrite();
        await activateSavedControl('fan');
    }
    async function applyMode(mode: Mode): Promise<void> {
        const previous = revision;
        const { next, saved } = await commitFan({ mode });
        // This single-field change is acknowledged by the native commit. A
        // subsequent status read must not turn a successful save into an error.
        revision = saved.settings_sha256;
        profile = next;
        config = { ...config!, settings: { ...config!.settings, mode } };
        if (configRevision === previous) configRevision = revision;
        if (admin!.settings.fan_control === '1' && admin!.services.fan !== 'active') {
            await activateSavedControl('fan');
        }
    }
    async function patchSettings(values: Record<string, string>): Promise<void> {
        await request('settings.patch', { values, expected: revision });
        await refreshAfterWrite();
    }
    async function service(name: string, enabled: boolean): Promise<void> {
        if (enabled) await request('service.start', { service: name, expected: revision });
        else await request('service.stop', { service: name });
        admin = await request<NativeAdmin>('status');
    }
    async function activateSavedControl(name: 'fan' | 'led'): Promise<void> {
        const key = name === 'fan' ? 'fan_control' : 'native_led_enabled';
        if (admin!.settings[key] !== '1') return;
        if (admin!.services[name] !== 'active') await service(name, true);
        if (admin!.services[name] !== 'active') throw new Error(`Settings saved, but the ${name} service is not running.`);
    }
    const fields = (p: Params, omit: string[] = []): Record<string, string> =>
        Object.fromEntries(
            Object.entries(p)
                .filter(([k, v]) => k !== 'action' && !omit.includes(k) && v !== undefined)
                .map(([k, v]) => [k, String(v)])
        );
    async function nas(p: Params, post: boolean): Promise<unknown> {
        const action = String(p.action);
        if (!post) {
            switch (action) {
                case 'diag_status':
                    if (!diagnostic) throw new Error('Collect diagnostics first.');
                    return { ok: true, state: 'done', result: diagnostic };
                case 'status': {
                    if (monitoringOnly()) {
                        const raw = await read<Snapshot>('status.php');
                        const monitor: Settings = {
                            mode: 'bios', cpu_curve: '', case_curve: '', min_pct: 0, cpu_crit: 0,
                            disk_crit: 0, nvme_offset: 0, stall_notify: false, fan_control: false,
                            case_follows_cpu: false, ignore_drives: [], ui_lang: 'en', ui_theme: 'dark'
                        };
                        return originalStatus(raw, { settings: {}, services: {}, led_settings: {},
                            settings_sha256: '', led_sha256: '' }, { settings: monitor, presets: {} }, {}, display());
                    }
                    const epoch = ++statusEpoch;
                    // status.php is the reachability signal. Loss of an auxiliary native read
                    // must not blank a reachable dashboard or replace a coherent settings snapshot.
                    const [raw, settings] = await Promise.all([
                        read<Snapshot>('status.php'),
                        (async () => {
                            const [fresh, progress] = await Promise.all([
                                request<NativeAdmin>('status'),
                                request<Record<string, unknown>>('calibration.status').catch(() => null)
                            ]);
                            const nextCalibration = progress ? String(progress.state) : calibrationState;
                            const nextConfig =
                                nextCalibration === calibrationState && fresh.settings_sha256 === configRevision
                                    ? config!
                                    : await request<NativeUIConfig>('ui.config');
                            return { admin: fresh, config: nextConfig, progress: progress ?? lastStatusConfig?.progress ?? {}, nextCalibration };
                        })().catch(() => null)
                    ]);
                    if (settings && !writePending && epoch === statusEpoch) {
                        admin = settings.admin;
                        config = settings.config;
                        // Display may follow external saves; never rebase the write revision here.
                        configRevision = admin.settings_sha256;
                        calibrationState = settings.nextCalibration;
                        lastStatusConfig = settings;
                    }
                    const current = settings ?? (admin && config
                        ? { admin, config, progress: lastStatusConfig?.progress ?? {} }
                        : lastStatusConfig);
                    if (!current) throw new Error('Native status unavailable.');
                    const snapshot = raw.inventory && bayReadings && Date.now() - bayReadings.at < 75000
                        ? { ...raw, inventory: { ...raw.inventory, hardware: {
                              ...raw.inventory.hardware, bays: originalHardware(raw, bayReadings.rows).bays
                          } } }
                        : raw;
                    return originalStatus(snapshot, current.admin, current.config, current.progress, display());
                }
                case 'hardware': {
                    const snapshot = await read<Snapshot>('status.php');
                    const reports = snapshot.inventory?.hardware.bays?.some(b => b.present)
                        ? await request<{ ok: true; bays: LedBay[] }>('ui.bays').catch(() => null)
                        : null;
                    bayReadings = reports?.ok && Array.isArray(reports.bays) ? { rows: reports.bays, at: Date.now() } : undefined;
                    return originalHardware(snapshot, bayReadings?.rows);
                }
                case 'fan_inputs':
                    return request('inputs.list');
                case 'fan_history':
                    return read(`history.php?range=${p.range === '24h' ? '24h' : '1h'}`);
                case 'fan_profile_sources':
                    return { ok: true, sources: [] };
                case 'panel_buttons': {
                    const value = await request<Record<string, unknown>>('panel.read');
                    return { ...value, time: Date.now() / 1000, power_readable: value.power !== 'unreadable' };
                }
                case 'panel_power':
                    return { ok: true, enabled: admin!.settings.panel_power_shutdown === '1', hold: Number(admin!.settings.panel_power_hold || 2) };
                case 'power_ac_get':
                    return request('power.read');
                case 'mqtt_get':
                    return mqtt();
            }
        } else {
            switch (action) {
                case 'diag_start': {
                    const snapshot = await read<Snapshot>('status.php');
                    diagnostic = {
                        schema: 'feedback/1',
                        model: { id: 'dxp4800-gt', name: snapshot.model || '', known: snapshot.model === 'DXP4800 GT' },
                        versions: { plugin: window.UGREEN_NAS_VERSION || '', unraid: 'TrueNAS', kernel: snapshot.inventory?.system.kernel || '' },
                        summary: 'TrueNAS passive telemetry',
                        checks: [],
                        diag_markdown: diagnosticMarkdown(snapshot, false),
                        took_ms: 0
                    };
                    return { ok: true, job: 'native-passive' };
                }
                case 'mode': {
                    const mode = MODE_IDS.find(id => id === p.value);
                    if (!mode) throw new Error('Invalid fan mode.');
                    await applyMode(mode);
                    break;
                }
                case 'min':
                case 'curves':
                case 'safety':
                    await applyFan({ ...fields(p), ...(action === 'curves' ? { mode: 'custom' } : {}) });
                    break;
                case 'fan_v2': {
                    const values = Object.fromEntries(Object.entries(fields(p, ['reset'])).map(([k, v]) => [k.replace(/^values\[(.*)\]$/, '$1'), v]));
                    await applyFan(
                        { cfg_version: '2', ...values },
                        String(p.reset || '')
                            .split(',')
                            .filter(Boolean)
                    );
                    break;
                }
                case 'calibrate':
                    await request('calibration.start', { expected: revision });
                    break;
                case 'fan_input_test':
                    return request('inputs.test', { spec: p.spec });
                case 'fan_control':
                    await patchSettings({ fan_control: p.value === 'on' ? '1' : '0' });
                    await service('fan', p.value === 'on');
                    break;
                case 'led':
                    await patchSettings({ native_led_enabled: p.value === 'on' ? '1' : '0' });
                    await service('led', p.value === 'on');
                    break;
                case 'panel_power':
                    await patchSettings({ panel_power_shutdown: String(p.enabled), panel_power_hold: String(p.hold || 2) });
                    await service('button', p.enabled === '1');
                    break;
                case 'power_ac_set':
                    return request('power.set', { mode: p.mode, expected: revision, confirm: true });
                case 'lang':
                    localStorage.setItem('ugreen-truenas-language', String(p.value));
                    break;
                case 'theme':
                case 'unit':
                case 'unit_both': {
                    const old = readDisplayPreferences();
                    if (action === 'unit_both') old.both = p.value === '1';
                    else if (action === 'theme' && typeof p.value === 'string') old.theme = p.value === 'auto' ? 'system' : p.value;
                    else if (action === 'unit' && typeof p.value === 'string') old.unit = p.value;
                    localStorage.setItem(displayKey, JSON.stringify(old));
                    break;
                }
                case 'fan_profile_preview': {
                    const imported = await request<Record<string, unknown>>('profile.import', { content: p.content });
                    const next: FanProfileFile = { schema: 1, kind: 'ugreen-nas-fan-profile', fan: imported.profile as Record<string, string> };
                    const plan = await request<{ token: string; settings_sha256: string }>('profile.preview', { profile: next });
                    if (plan.settings_sha256 !== revision) throw new Error('Settings changed; reload before previewing.');
                    previews.set(plan.token, { profile: next, expected: revision, token: plan.token });
                    return { ...imported, ...plan, ok: true };
                }
                case 'fan_profile_apply': {
                    const preview = previews.get(String(p.token));
                    if (!preview) throw new Error('Preview this profile before applying it.');
                    await request('profile.apply', preview);
                    previews.clear();
                    await refreshAfterWrite();
                    await activateSavedControl('fan');
                    return { ok: true, applied: Object.keys(preview.profile.fan).length };
                }
                case 'mqtt_test':
                    return request('mqtt.test', { values: mqttFields(p, true), clear_password: p.pass_clear === '1' });
                case 'mqtt_set':
                    await patchSettings(mqttFields(p));
                    await service('mqtt', p.enabled === '1');
                    return mqtt();
                default:
                    throw new Error(`Native action is not connected yet: ${action}`);
            }
            return { ok: true };
        }
        throw new Error(`Native reading is not connected yet: ${action}`);
    }
    function mqttFields(p: Params, test = false): Record<string, string> {
        const result: Record<string, string> = {};
        for (const key of test
            ? ['host', 'port', 'tls', 'user']
            : ['enabled', 'host', 'port', 'tls', 'user', 'name', 'interval', 'control', 'control_updates', 'control_containers'])
            result[`mqtt_${key}`] = String(p[key] ?? '');
        if (!result.mqtt_port) result.mqtt_port = p.tls === '1' ? '8883' : '1883';
        if (!test && !result.mqtt_interval) result.mqtt_interval = '5';
        if (p.pass_clear === '1' || p.pass) result.mqtt_pass = p.pass_clear === '1' ? '' : String(p.pass);
        return result;
    }
    function mqtt() {
        const v = admin!.settings;
        return {
            ok: true,
            enabled: v.mqtt_enabled === '1',
            host: String(v.mqtt_host || ''),
            port: Number(v.mqtt_port) || null,
            tls: v.mqtt_tls === '1',
            user: String(v.mqtt_user || ''),
            pass_set: v.mqtt_password_set === true,
            name: String(v.mqtt_name || ''),
            interval: Number(v.mqtt_interval) || null,
            control: v.mqtt_control === '1',
            control_updates: v.mqtt_control_updates === '1',
            control_containers: v.mqtt_control_containers === '1',
            running: admin!.services.mqtt === 'active',
            connection: admin!.services.mqtt === 'active' ? 'unknown' : 'off',
            reason: ''
        };
    }
    function savedEffects(settings: NativeAdmin['led_settings']): SavedLedEffects {
        const software = settings.fx_name;
        // Legacy configurations can omit the target; the native worker defaults to power.
        const active = software === 'rainbow' || software === 'temperature';
        const targets = active ? (settings.fx_leds || 'power').split(',').filter(id => /^(power|netdev2?|disk[1-9][0-9]?)$/.test(id)) : [];
        const configured = Object.keys(settings)
            .map(key => /^(power|netdev2?|disk[1-9][0-9]?)_(?:effect|brightness)$/.exec(key)?.[1])
            .filter((id): id is string => Boolean(id));
        return Object.fromEntries(
            [...new Set([...targets, ...configured])].map(id => {
                const mode = settings[`${id}_effect`];
                const effect: SavedLedEffect =
                    active && targets.includes(id)
                        ? software
                        : settings[`${id}_brightness`] === '0'
                          ? 'off'
                          : mode === 'blink' || mode === 'breath'
                            ? mode
                            : 'static';
                return [id, effect];
            })
        );
    }

    async function led(p: Params, post: boolean): Promise<unknown> {
        const c = admin!.led_settings;
        if (post && p.action === 'shutdown_test') {
            if (!window.confirm(hostText(11))) throw new Error('Test cancelled.');
            return { ok: true, ...(await request<Record<string, unknown>>('led.shutdown.test', { expected: ledRevision, confirm: true })) };
        }
        if (post && p.action === 'identify') {
            if (p.value === 'start' && !window.confirm(hostText(11))) throw new Error('Test cancelled.');
            return {
                ok: true,
                ...(await request<Record<string, unknown>>(
                    p.value === 'stop' ? 'led.identify.stop' : 'led.identify',
                    p.value === 'stop' ? { bay: p.led } : { bay: p.led, expected: ledRevision, confirm: true }
                ))
            };
        }
        if (post && p.action === 'smart_ack') {
            const bay = bays.find(b => b.led === p.led);
            if (!bay?.smart_key) throw new Error('Reload drive status before acknowledging this warning.');
            admin = await request<NativeAdmin>('smart.ack', {
                device: bay.device,
                identity: bay.smart_key.replace(/^smart_ack_/, ''),
                errors: bay.errors,
                smart: /(?:^| )failed=1(?: |$)/.test(bay.smart_now),
                expected: ledRevision
            });
            ledRevision = admin.led_sha256;
            return { ok: true };
        }

        if (!post) {
            switch (p.action) {
                case 'status': {
                    const info = await request<LedStatusResponse>('ui.led');
                    const current = await request<NativeAdmin>('status');
                    return { ...info, saved_effects: savedEffects(current.led_settings) };
                }
                case 'all':
                    return { ok: true, leds: originalLEDs(await read<Snapshot>('status.php')) };
                case 'schedule':
                    return {
                        ok: true,
                        enabled: c.night_enabled === '1',
                        start: c.night_start || '22:00',
                        end: c.night_end || '07:00',
                        action: c.night_action || 'dim',
                        brightness: Number(c.night_brightness || 20)
                    };
                case 'bays': {
                    const value = await request<{ ok: true; bays: LedBay[] }>('ui.bays');
                    bays = value.bays;
                    return value;
                }
            }
        }
        const rgb = (prefix = '') => [p[`${prefix}r`], p[`${prefix}g`], p[`${prefix}b`]].join(' ');
        const patch: Record<string, string> = {};
        switch (p.action) {
            case 'mode':
                patch.mode = String(p.value);
                break;
            case 'schedule':
                Object.assign(patch, {
                    night_enabled: String(p.enabled),
                    night_start: String(p.start),
                    night_end: String(p.end),
                    night_action: String(p.night_action),
                    night_brightness: String(p.brightness)
                });
                break;
            case 'shutdown':
                Object.assign(patch, { shutdown_blink: String(p.enabled), shutdown_effect: String(p.effect), shutdown_color: rgb() });
                break;
            case 'alerts':
                Object.assign(patch, { alert_enabled: String(p.enabled), alert_level: String(p.level), alert_color: rgb() });
                break;
            case 'error_color':
                patch.disk_error_color = rgb();
                break;
            case 'netdev_status':
                patch.netdev_status = String(p.value);
                break;
            case 'netdev_speed':
                patch.netdev_speed_enabled = String(p.speed_enabled);
                for (const speed of [10, 100, 1000, 2500, 5000, 10000])
                    if (p[`speed_${speed}`] !== undefined) patch[`netdev_speed_${speed}`] = String(p[`speed_${speed}`]);
                break;
            case 'status_display':
                for (const key of ['disk_color_mode', 'smart_enabled', 'error_enabled', 'activity_enabled', 'sync_enabled', 'standby_mode', 'standby_level'])
                    patch[key] = String(p[key]);
                patch.smart_color = rgb('smart_');
                patch.sync_color = rgb();
                break;
            case 'fx':
                Object.assign(patch, {
                    fx_name: p.value === 'none' ? '' : String(p.value),
                    fx_leds: String(p.led),
                    fx_speed: String(p.speed),
                    fx_reverse: String(p.reverse),
                    fx_idle: String(p.idle)
                });
                if (patch.fx_name === 'rainbow' || patch.fx_name === 'temperature') {
                    // Color animation takes over from the old timing mode on the selected LEDs.
                    for (const id of patch.fx_leds!.split(',')) {
                        if (!/^(power|netdev2?|disk[1-9][0-9]?)$/.test(id)) throw new Error('Invalid LED');
                        patch[`${id}_effect`] = 'none';
                        if (c[`${id}_brightness`] === '0') patch[`${id}_brightness`] = '204';
                    }
                }
                break;
            case 'on':
            case 'off':
            case 'stop':
            case 'brightness':
            case 'color':
            case 'blink':
            case 'breath':
                for (const id of String(p.led).split(',')) {
                    if (!/^(power|netdev2?|disk[1-9][0-9]?)$/.test(id)) throw new Error('Invalid LED');
                    if (p.action === 'color') patch[`${id}_color`] = rgb();
                    else if (p.action === 'brightness' || p.action === 'off' || p.action === 'on') {
                        patch[`${id}_brightness`] = p.action === 'off' ? '0' : p.action === 'on' ? '255' : String(p.value);
                        if (p.action === 'off') patch[`${id}_effect`] = 'none';
                    } else {
                        patch[`${id}_effect`] = p.action === 'stop' ? 'none' : String(p.action);
                        if (p.action !== 'stop') {
                            patch[`${id}_on`] = String(p.on);
                            patch[`${id}_off`] = String(p.off);
                        }
                    }
                }
                break;
            default:
                throw new Error(`Native LED action is not connected yet: ${p.action}`);
        }
        // Match the upstream API: manual colours/effects replace an overlapping
        // software effect; returning to status mode yields its LEDs to the daemon.
        const selected = String(p.led || '').split(',');
        const automatic = (p.action === 'mode' && p.value === 'status') || (p.action === 'netdev_status' && c.mode === 'status');
        const owned = (id: string) => /^disk/.test(id) || ((patch.netdev_status || c.netdev_status) !== 'manual' && /^netdev/.test(id));
        if (c.fx_name) {
            const targets = (c.fx_leds || 'power').split(',');
            const remaining = targets.filter(id => !(automatic ? owned(id) : ['on', 'off', 'stop', 'color', 'blink', 'breath'].includes(String(p.action)) && selected.includes(id)));
            if (!remaining.length) patch.fx_name = '';
            else if (remaining.length !== targets.length) patch.fx_leds = remaining.join(',');
        }
        admin = await request<NativeAdmin>('led.patch', { values: patch, expected: ledRevision });
        ledRevision = admin.led_sha256;
        await activateSavedControl('led');
        return { ok: true, saved_effects: savedEffects(admin.led_settings) };
    }
    const transport: PlatformTransport = async (base, params, post) => {
        if (monitoringOnly()) {
            if (!post && !base.includes('/led/') &&
                ['status', 'hardware', 'fan_history'].includes(String(params.action))) return nas(params, false);
            if (!post && base.includes('/led/') && params.action === 'all')
                return { ok: true, leds: originalLEDs(await read<Snapshot>('status.php')) };
            throw new Error('Sign in to make changes.');
        }
        await boot();
        if (post && writePending) throw new Error('A save is already in progress.');
        if (post) {
            writePending = true;
            ++statusEpoch;
        }
        try {
            return await (base.includes('/led/') ? led(params, post) : nas(params, post));
        } finally {
            if (post) {
                writePending = false;
                ++statusEpoch;
            }
        }
    };
    return {
        transport,
        cancelCalibration: () => request('calibration.cancel'),
        exportProfile: async () => {
            await boot();
            return structuredClone(profile!);
        }
    };
}
