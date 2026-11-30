// From the repository root: bun website/build-demo.ts
import { readFile, writeFile, mkdtemp, mkdir, rm, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
const source = resolve(import.meta.dir, '..');
const output = resolve(source, '.build/project-site');
const { buildCockpit } = await import(resolve(source, 'truenas/build-cockpit.ts'));
const { default: fixtures } = await import(resolve(source, 'truenas/tests/fixtures/cockpit.cjs'));
const scratch = await mkdtemp(join(tmpdir(), 'ugreen-native-demo-'));
try {
    await buildCockpit(scratch);
    const data = fixtures();
    const { snapshot: s, admin: a, commands: c, profile: p } = data;
    Object.assign(a.services, { fan: 'active', led: 'active' });
    Object.assign(a.led_settings, { mode: 'status', disk_color_mode: 'temperature' });
    Object.assign(c['ui.config'].settings, { mode: 'performance', fan_control: true });
    p.fan.mode = 'performance';
    s.truenas_version = '25.10.8';
    s.inventory.system = { bios: '1.0', cpu: 'AMD Ryzen Embedded R2514', threads: 8, memory_kb: 32768 * 1024, kernel: 'Linux · demo', uptime: 64000 };
    const hw = s.inventory.hardware;
    hw.memory = hw.memory.map((d: object) => ({ ...d, size_mb: 16384, configured_mt: 2667, speed_mt: 2667 }));
    hw.net = [{ name: 'lan1', link: true, speed_mbit: 2500, max_mbit: 10000 }, { name: 'lan2', link: true, speed_mbit: 2500, max_mbit: 10000 }];
    hw.bays = [39, 43, 41, 38].map((temp, i) => ({
        bay: i + 1, device: 'sd' + 'abcd'[i], role: 'Bay ' + (i + 1), model: 'Sample HDD',
        present: true, temp, standby: false, hdd: true, size_bytes: 4e12
    }));
    s.nvme = hw.nvme.map((d: { id: string; model: string }, i: number) => ({ id: d.id, model: d.model, composite: 44 - i, extra: [] }));
    Object.assign(s.temperatures[0], { celsius: 56 });
    s.temperatures[1].celsius = 54;
    s.temperatures[2].celsius = 45;
    s.temperatures.push({ driver: 'enp1s0', channel: 'temp1', label: 'PHY Temperature', celsius: 52 }, { driver: 'enp2s0', channel: 'temp1', label: 'PHY Temperature', celsius: 54 });
    s.control = { watchdog_armed: true, firmware_curve: { fan1: false, fan3: false }, duty_percent: { fan1: 60, fan3: 60 } };
    s.fans[0].rpm=2760; s.fans[1].rpm=1080;
    s.inventory.watchdog = { state: 'armed', timeout: 300, interval: 60 };
    s.inventory.daemon = { mode: 'performance', cpu_temp: 56, case_temp: 45, targets: { fan1: 60, fan3: 60 } };
    s.leds = Object.fromEntries([['power',[220,177,40]],['netdev',[38,180,75]],['disk1',[45,190,90]],['disk2',[200,200,30]],['disk3',[139,190,39]],['disk4',[31,180,76]]].map(([id,rgb]) => [id,{mode:'on',brightness:180,rgb}]));
    c['ui.bays'].bays = hw.bays.map((b: any) => ({ ...b, led: 'disk'+b.bay, slot:'', status:'ONLINE', serial:'', standby_known:false, errors:0, error:false, temp_hot:45, temp_max:52, smart_warnings:'', smart_now:'', smart_key:'' }));
    const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";
    const icon = 'data:image/svg+xml;base64,' + Buffer.from(await readFile(join(scratch,'icon.svg'))).toString('base64');
    let page = (await readFile(join(scratch,'cockpit.html'),'utf8')).replaceAll('icon.svg',icon);
    page = page.replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">');
    const styles = [...page.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)];
    for (const [, name] of styles) page = page.replace('<link rel="stylesheet" href="'+name+'">','<style>'+await readFile(join(scratch,name!),'utf8')+'</style>');
    const safe = (value: string) => value.replace(/<\/script/gi, '<\\/script');
    const fixture = safe(JSON.stringify(data).replace(/</g,'\\u003c'));
    const adapter = safe(await readFile(join(import.meta.dir,'demo-adapter.js'),'utf8'));
    const runtime = safe(await readFile(join(scratch,'cockpit.js'),'utf8'));
    const sampleBar = '<style>.sample-banner{padding:.55rem .85rem;background:#1c2e41;color:#eef4ff;font:600 12px/1.45 system-ui;border-bottom:1px solid #385778}.sample-banner strong{color:#b6d7ff}#unc-login-panel{display:none}#unc{min-height:calc(100vh - 32px)}</style><div class="sample-banner"><strong>Interactive demo</strong> · Sample data only. Changes stay in this preview.</div>';
    page = page.replace('<body>', '<body>'+sampleBar).replace('<script src="cockpit.js"></script>',()=>'<script>const demoFixture='+fixture+';\n'+adapter+'</script>\n<script>'+runtime+'</script>');
    await mkdir(output, { recursive: true });
    await writeFile(join(output,'demo.html'),page);
    for (const asset of ['index.html', '.nojekyll']) await copyFile(join(import.meta.dir, asset), join(output, asset));
    await copyFile(resolve(source, 'LICENSE'),join(output,'LICENSE.txt'));
    await copyFile(resolve(source, 'docs/third-party.md'),join(output,'third-party.md'));
} finally { await rm(scratch,{ recursive:true,force:true }); }
