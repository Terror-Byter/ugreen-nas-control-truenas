// Reuse upstream sample contracts, translated into native collector/API fixtures.
const model = require('../../../web/models/dxp4800-gt.ts').default;
const { status, hardware, ledOutputs } = require('../../../web/models/fixture.ts');
module.exports = function fixtures() {
    const original = status(model),
        hw = hardware(model),
        led = ledOutputs(model);
    const snapshot = {
        model: model.fixtureDmi,
        observed_at: new Date().toISOString(),
        temperatures: [
            { driver: 'k10temp', channel: 'temp1', label: 'Tctl', celsius: 58 },
            { driver: 'amdgpu', channel: 'temp1', label: 'edge', celsius: 49 },
            { driver: 'IT5571', channel: 'board_celsius', label: 'board_celsius', celsius: 29 }
        ],
        fans: [
            { driver: 'IT5571', channel: 'fan1', label: 'fan1', rpm: 1800 },
            { driver: 'IT5571', channel: 'fan3', label: 'fan3', rpm: 1090 }
        ],
        control: { watchdog_armed: false, firmware_curve: { fan1: true, fan3: true } },
        nvme: [],
        traffic: {},
        leds: { power: { mode: 'on', brightness: 180, rgb: [255, 255, 255] } },
        inventory: { hardware: hw, system: original.info, conflicts: [] }
    };
    const admin = {
        settings_sha256: 'first',
        led_sha256: 'led-first',
        settings: { fan_control: '1', native_led_enabled: '1', mqtt_enabled: '0' },
        led_settings: { mode: 'status' },
        services: { fan: 'inactive', led: 'inactive', mqtt: 'inactive', button: 'inactive' }
    };
    const profile = {
        schema: 1,
        kind: 'ugreen-nas-fan-profile',
        fan: { mode: 'standard', cpu_curve: original.settings.cpu_curve, case_curve: original.settings.case_curve, min_pct: '25' }
    };
    return {
        snapshot,
        admin,
        profile,
        commands: {
            status: admin,
            'ui.config': { settings: original.settings, presets: original.presets, calibration: original.calibration },
            'profile.export': profile,
            'calibration.status': { state: 'idle', running: false },
            'ui.led': { ...led.status, daemon: false },
            'ui.bays': { ok: true, bays: [] },
            'inputs.list': {
                ok: true,
                options: [
                    { spec: 'cpu', kind: 'cpu', label: 'CPU', reading: 58, usable: true },
                    { spec: 'nvme', kind: 'nvme', label: 'NVMe', reading: 42, usable: true }
                ],
                disks: [],
                groups: { cpu: { spec: 'auto', reading: 58, usable: true }, case: { spec: 'auto', reading: 27, usable: true } }
            },
            'panel.read': { ok: true, model: model.fixtureDmi, power: 'unreadable', reset: 'unreadable' },
            'power.read': {
                ok: true,
                model: model.fixtureDmi,
                readable: false,
                mode: 'unknown',
                raw: {},
                settable: ['on', 'off'],
                source: 'fch-mmio',
                last_set: null
            }
        },
        history: {
            ok: true,
            range: '1h',
            source: 'passive',
            running: false,
            now: 1000,
            since: 0,
            step: 60,
            t: [],
            cpu: [],
            case: [],
            fans: [],
            series: [],
            drivers: []
        }
    };
};
