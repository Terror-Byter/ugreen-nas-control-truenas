const assert = require('node:assert/strict');
const { createNativeTransport } = require('../cockpit-transport.ts');
const { originalStatus } = require('../cockpit-model.ts');
const fixture = require('./fixtures/cockpit.cjs')();
global.window = { UGREEN_NAS_LANG: 'en', UGREEN_NAS_VERSION: 'test', confirm: () => false };
const displayStorage = new Map();
global.localStorage = { getItem: key => displayStorage.get(key) ?? null, setItem: (key, value) => displayStorage.set(key, value) };
const calls = [];
const request = async (action, body = {}) => {
    calls.push({ action, ...body });
    if (failedNative.has(action)) throw new Error('temporary native read failure');
    if (action === 'service.start') {
        assert.equal(body.expected, fixture.admin.settings_sha256);
        fixture.admin.services[body.service] = 'active';
        return structuredClone(fixture.admin);
    }
    if (action === 'profile.preview') return { token: 'preview', settings_sha256: fixture.admin.settings_sha256 };
    if (action === 'profile.apply') {
        assert.equal(body.expected, fixture.admin.settings_sha256);
        fixture.profile.fan = { ...body.profile.fan };
        fixture.admin.settings_sha256 += '-next';
        fixture.commands['ui.config'].settings.mode = body.profile.fan.mode;
        return { changed: true, settings_sha256: fixture.admin.settings_sha256 };
    }
    if (action === 'led.patch') {
        assert.equal(body.expected, fixture.admin.led_sha256);
        fixture.admin.led_sha256 = 'led-second';
        Object.assign(fixture.admin.led_settings, body.values);
        return structuredClone(fixture.admin);
    }
    if (!Object.hasOwn(fixture.commands, action)) throw new Error('unexpected native command: ' + action);
    return structuredClone(fixture.commands[action]);
};
let heldRead;
let failedRead = false;
let failedNative = new Set();
const native = createNativeTransport(request, async () => {
    if (heldRead) await heldRead;
    if (failedRead) throw new Error('dashboard unavailable');
    return structuredClone(fixture.snapshot);
});
const api = (action, p = {}, post = false) => native.transport('/plugins/ugreen-nas-control/api.php', { action, ...p }, post, 0);
const led = (action, p = {}, post = false) => native.transport('/plugins/ugreen-nas-control/led/api.php', { action, ...p }, post, 0);
(async () => {
    const displayKey = 'ugreen-truenas-monitor.display';
    for (const raw of ['null', '{', 'false', '[]']) {
        displayStorage.set(displayKey, raw);
        assert.equal((await api('status')).settings.ui_theme, 'dark');
        await api('theme', { value: 'light' }, true);
        assert.equal((await api('status')).settings.ui_theme, 'light');
    }
    const status = await api('status');
    assert.equal(status.settings.fan_control, false, 'boot-enabled but stopped must not look active');
    assert.equal(status.led.enabled, false);
    assert.equal(status.sensors.cpu, 58);
    fixture.snapshot.traffic = { eth0: { rx: '1234', tx: '0' }, eth1: null, eth2: { rx: '', tx: '7' } };
    const partialNetwork = await api('status');
    assert.equal(partialNetwork.sensors.cpu, 58);
    assert.deepEqual(partialNetwork.net_io, [{ name: 'eth0', rx: 1234, tx: 0 }]);
    fixture.snapshot.traffic = {};

    assert.equal(status.sensors.gpu, 49);
    assert.equal(status.sensors.board, 29);
    assert.deepEqual(status.calibration.table, fixture.commands['ui.config'].calibration.table);
    assert.ok(calls.every(c => ['status', 'ui.config', 'profile.export', 'calibration.status'].includes(c.action)));
    failedNative.add('calibration.status');
    assert.equal((await api('status')).sensors.cpu, 58, 'optional calibration does not mark the NAS offline');
    failedNative.add('status');
    fixture.snapshot.temperatures.find(v => v.label === 'Tctl' || v.label === 'CPU').celsius = 57;
    assert.equal((await api('status')).sensors.cpu, 57, 'auxiliary status failure retains settings but fresh temperatures');
    failedRead = true;
    await assert.rejects(api('status'), /dashboard unavailable/, 'do not disguise a genuine loss of telemetry');
    failedRead = false;
    failedNative.clear();
    const sampleBay = fixture.snapshot.inventory.hardware.bays.find(row => row.present);
    fixture.commands['ui.bays'].bays = [
        {bay: sampleBay.bay,device:'mismatched',temp:99,standby:false},
        {bay: sampleBay.bay,device:sampleBay.device,temp:43.5,standby:false}
    ];
    assert.equal((await api('hardware')).bays.find(b => b.bay === sampleBay.bay).temp, 43.5);
    assert.equal((await api('status')).sensors.disks.find(d => d.device === sampleBay.device).temp, 43.5);
    fixture.commands['ui.bays'].bays = [{bay:sampleBay.bay,device:sampleBay.device,temp:43.5,standby:true}];
    assert.equal((await api('hardware')).bays.find(b => b.bay === sampleBay.bay).temp, null, 'standby is not a numeric reading');
    fixture.commands['ui.bays'].bays[0].standby_known = false;
    const unknownStandby = (await api('hardware')).bays.find(b => b.bay === sampleBay.bay);
    assert.equal(unknownStandby.standby, false, 'an unknown power state overrides an inconsistent standby bit');
    assert.equal(unknownStandby.temp, 43.5, 'unknown power state does not hide a valid cached temperature');
    fixture.commands['ui.bays'].bays[0].standby_known = true;
    assert.equal((await api('hardware')).bays.find(b => b.bay === sampleBay.bay).standby, true, 'accept a confirmed standby state');

    const oldLED = fixture.admin.led_settings;
    fixture.admin.led_settings = { fx_name: 'temperature' };
    assert.deepEqual((await led('status')).saved_effects, { power: 'temperature' }, 'legacy settings target the power LED by default');
    fixture.admin.led_settings = { fx_name: 'rainbow', fx_leds: 'netdev' };
    assert.deepEqual((await led('status')).saved_effects, { netdev: 'rainbow' }, 'respect an explicit target');
    fixture.admin.led_settings = oldLED;
    fixture.admin.led_sha256 = 'external-led-change';
    await api('fan_v2', { 'values[cpu_up_step]': '25', reset: 'cpu_deadband' }, true);
    const apply = calls.find(c => c.action === 'profile.apply');
    assert.equal(apply.profile.fan.cpu_up_step, '25');
    assert.deepEqual(apply.reset, ['cpu_deadband']);
    assert.equal(apply.expected, 'first');
    assert.equal(apply.profile.fan.mode, 'standard');
    assert.ok(calls.some(c => c.action === 'service.start' && c.service === 'fan'));
    assert.equal((await api('status')).settings.fan_control, true);
    await assert.rejects(led('brightness', { led: 'power', value: 128 }, true));
    assert.equal(calls.find(c => c.action === 'led.patch').expected, 'led-first');
    fixture.admin.led_sha256 = 'led-first';
    await led('brightness', { led: 'power', value: 128 }, true);
    assert.deepEqual(calls.find(c => c.action === 'led.patch').values, { power_brightness: '128' });
    let releasePoll;
    heldRead = new Promise(resolve => (releasePoll = resolve));
    const poll = api('status');
    await new Promise(resolve => setTimeout(resolve, 0));
    await led('fx', { value: 'rainbow', led: 'power', speed: 1, reverse: 0, idle: 0 }, true);
    releasePoll();
    heldRead = undefined;
    await poll;
    await led('blink', { led: 'power', on: 450, off: 450 }, true);
    assert.equal(calls.filter(c => c.action === 'led.patch').at(-1).values.fx_name, '', 'a delayed poll cannot undo the acknowledged Rainbow selection');

    const beforeMode = calls.length;
    await api('mode', { value: 'quiet' }, true);
    await api('mode', { value: 'standard' }, true);
    assert.deepEqual(calls.slice(beforeMode).map(c => c.action), ['profile.preview', 'profile.apply', 'profile.preview', 'profile.apply'], 'the acknowledged mode needs no post-save readback');
    assert.equal(calls.at(-1).expected, 'first-next-next', 'the second save uses the revision from the first acknowledgement');

    // A poll may update live readings but must not silently advance a draft's write revision.
    fixture.admin.settings_sha256 = 'external-change';
    fixture.commands['ui.config'].settings.min_pct = 42;
    assert.equal((await api('status')).settings.min_pct, 42, 'display reflects externally saved fan configuration');
    const configRequests = calls.filter(call => call.action === 'ui.config').length;
    assert.equal((await api('status')).settings.min_pct, 42);
    assert.equal(calls.filter(call => call.action === 'ui.config').length, configRequests, 'reuse unchanged display configuration');
    await assert.rejects(api('min', { min_pct: 35, case_follows_cpu: '0' }, true), /Settings changed/);
    const before = calls.length;
    await assert.rejects(led('identify', { led: 'disk1', value: 'start' }, true), /cancelled/);
    assert.equal(calls.length, before, 'cancelled physical test must not reach the NAS');
    fixture.admin.services.fan = 'inactive';
    const stopped = originalStatus(fixture.snapshot, fixture.admin, fixture.commands['ui.config'], { state: 'interrupted', time: 123 }, {});
    assert.equal(stopped.calibration.progress.state, 'aborted');
    assert.equal(stopped.daemon, null);
    console.log('PASS original UI contracts, native readings, revision-bound saves, reset requests and cancelled LED test');
})().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
