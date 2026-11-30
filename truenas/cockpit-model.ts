import type { HardwareResponse, Settings, StatusResponse, Calibration, LedBay, LedState } from '../web/src/core/contract';
import type { Snapshot } from './monitor';

export interface NativeAdmin {
    settings_sha256: string;
    led_sha256: string;
    settings: Record<string, string | boolean>;
    led_settings: Record<string, string>;
    services: Record<string, string>;
    native_status?: {
        state: string;
        warnings?: number;
        critical?: number;
        scans?: unknown[];
        disks?: Record<string, { identity: string; errors: number; smart: boolean; state: string }>;
    };
}
export interface NativeUIConfig {
    settings: Settings;
    presets: StatusResponse['presets'];
    calibration?: Calibration;
}
export function originalHardware(s: Snapshot, readings: Pick<LedBay, 'bay' | 'device' | 'temp' | 'standby' | 'standby_known'>[] = []): HardwareResponse {
    const hw = s.inventory?.hardware;
    return {
        ok: true,
        model: s.model || '',
        host_os: 'truenas',
        memory: (hw?.memory || []).map((dimm, i) => ({
            ...dimm,
            temp: s.dimm_temperatures?.find(sensor => sensor.slot === i + 1)?.celsius ?? null
        })),
        net: hw?.net || [],
        bays: Array.from(
            { length: 4 },
            (_, i) => {
                const bay = hw?.bays?.find(b => b.bay === i + 1);
                if (!bay) return { bay: i + 1, present: false, occupancy_unknown: true, hdd: false, temp: null, standby: false };
                // The native bay reader already rejects stale temperatures and mismatched drive identities.
                // Match the physical slot AND the device before using it on the inventory drawing.
                const live = bay.present && bay.device ? readings.find(r => r.bay === bay.bay && r.device === bay.device) : null;
                if (!live) return bay;
                const temp = live.temp;
                const standby = live.standby === true && live.standby_known !== false;
                return { ...bay, standby, temp: !standby && typeof temp === 'number' && Number.isFinite(temp) && temp > 0 && temp <= 125 ? temp : null };
            }
        ),
        // Linux can reuse nvmeN IDs. Inventory and sensor samples must agree on
        // the device model before displaying a temperature on a physical slot.
        nvme: (hw?.nvme || []).map(d => ({ ...d, temp: s.nvme?.find(n => n.id === d.id && n.model === d.model)?.composite ?? null }))
    };
}
export function originalStatus(
    s: Snapshot,
    a: NativeAdmin,
    config: NativeUIConfig,
    progress: Record<string, unknown>,
    display: Partial<Settings>
): StatusResponse {
    const time = Date.parse(s.observed_at) / 1000;
    const find = (pattern: RegExp) => s.temperatures.find(v => pattern.test(v.label))?.celsius ?? null;
    const raw = s.inventory?.system;
    const interrupted = progress.state === 'interrupted';
    const phase = progress.state === 'running' || progress.state === 'done' || progress.state === 'aborted' || interrupted;
    const calibration: Calibration = {
        table: config.calibration?.table ?? null,
        progress: phase
            ? {
                  state: interrupted ? 'aborted' : (progress.state as 'running' | 'done' | 'aborted'),
                  step: Number(progress.step || 0),
                  steps: Number(progress.steps || 24),
                  time: Number(progress.time || time),
                  reason: String(progress.reason || ''),
                  fan: String(progress.fan || ''),
                  pct: Number(progress.pct || 0)
              }
            : null
    };
    const running = a.services.fan === 'active';
    return {
        ok: true,
        version: window.UGREEN_NAS_VERSION || 'dev',
        info: {
            model: s.model || '',
            bios: raw?.bios || '',
            bios_date: raw?.bios_date || '',
            cpu: raw?.cpu || '',
            threads: raw?.threads || 0,
            memory_kb: raw?.memory_kb || 0,
            kernel: raw?.kernel || '',
            unraid: 'TrueNAS',
            uptime: raw?.uptime || 0
        },
        sensors: {
            cpu: find(/^CPU$|^Tctl$|^Package id 0$/i),
            cpu_cores: [],
            gpu: s.temperatures.find(v => /amdgpu|nouveau|i915/.test(v.driver))?.celsius ?? null,
            board: find(/mainboard|board_celsius/i),
            disks: (s.inventory?.hardware.bays || [])
                .filter(b => b.present)
                .map(b => ({ name: b.device || `bay${b.bay}`, device: b.device || '', temp: b.temp, standby: b.standby, hdd: b.hdd })),
            nvme: (s.nvme || []).map(n => ({ name: n.id, temp: n.composite })),
            nvme_extra: (s.nvme || []).flatMap(n => n.extra.map(v => ({ name: `${n.id} ${v.label}`, temp: v.celsius }))),
            nic: s.temperatures.filter(v => /PHY|MAC/.test(v.label)).map(v => ({ iface: v.driver, label: v.label, temp: v.celsius }))
        },
        presets: config.presets,
        settings: { ...config.settings, ...display, fan_control: running && config.settings.fan_control },
        net_io: Object.entries(s.traffic || {}).flatMap(([name, v]) =>
            v && [v.rx, v.tx].every(n => typeof n === 'string' && /^\d{1,20}$/.test(n))
                ? [{ name, rx: Number(v.rx), tx: Number(v.tx) }]
                : []
        ),
        fan_control: running && config.settings.fan_control,
        running,
        fans: s.fans.map(f => ({
            id: f.channel,
            role: f.channel === 'fan1' ? 'cpu' : 'case',
            rpm: f.rpm,
            auto: s.control?.firmware_curve[f.channel] ?? true,
            pct: s.control?.firmware_curve[f.channel] === false ? (s.control.duty_percent?.[f.channel] ?? null) : null
        })),
        calibration,
        fan_caps: { kind: 'fixed', channels: s.fans.length, watchdog: true, backlight: false },
        chip: s.fans[0]?.driver || '',
        conflicts: (s.inventory?.conflicts || []).map(name => {
            const detail = s.inventory?.conflict_details?.find(row => row.name === name);
            const kind = detail?.kind;
            return {
                id: name,
                name,
                kind: kind === 'module' || kind === 'hwmon' || kind === 'daemon' ? kind : 'plugin',
                controls: (detail?.controls || []).filter((value): value is 'fan' | 'led' | 'watchdog' => ['fan', 'led', 'watchdog'].includes(value)),
                severity: 'warn'
            };
        }),
        conflict: !!s.inventory?.conflicts?.length,
        daemon: running && s.inventory?.daemon ? (s.inventory.daemon as NonNullable<StatusResponse['daemon']>) : null,
        watchdog: s.control
            ? {
                  armed: s.control.watchdog_armed,
                  // Readback tells us whether the timer is running, not what is set in the BIOS.
                  state: !s.control.watchdog_armed ? 'off' :
                      s.inventory?.watchdog?.state === 'armed' ? 'armed' :
                      s.inventory?.watchdog?.state === 'not_effective' ? 'not_effective' : 'action_needed',
                  recovery: 'firmware_reboot',
                  timeout: s.inventory?.watchdog?.timeout || 0,
                  interval: s.inventory?.watchdog?.interval || 0,
                  last_pet: 0,
                  time
              }
            : null,
        led: { enabled: a.services.led === 'active' && a.settings.native_led_enabled === '1', supported: true, model: s.model || '' }
    };
}
export function originalLEDs(s: Snapshot): Record<string, LedState> {
    return Object.fromEntries(
        Object.entries(s.leds || {}).map(([id, v]) => [
            id,
            {
                color: v.rgb.join(' '),
                brightness: v.mode === 'off' ? 0 : v.brightness,
                max_brightness: 255,
                effect: v.mode === 'on' || v.mode === 'off' ? 'none' : v.mode,
                on_ms: 0,
                off_ms: 0
            }
        ])
    );
}
