const fs = require('node:fs');
const assert = require('node:assert/strict');
const { JSDOM } = require(process.env.UNC_JSDOM);
const html = fs.readFileSync('.build/truenas/cockpit/cockpit.html','utf8');
const dom = new JSDOM(html,{ url:'https://nas/cockpit.html#feedback',runScripts:'outside-only',pretendToBeVisual:true });
const w=dom.window, d=w.document, requests=[];
const fixture=require('./fixtures/cockpit.cjs')();
let copied='', opened=0;
fixture.snapshot.hostname='private-host-fixture';
fixture.snapshot.truenas_version='25.10.8';
const hw=fixture.snapshot.inventory.hardware;
Object.assign(hw.bays[0], {serial:'private-serial-fixture',device:'private-device-fixture',id:'private-id-fixture',role:'private-pool-fixture'});
Object.assign(hw.net[0], {name:'enx001122334455', mac:'00:11:22:33:44:55', address:'198.51.100.9'});
const disk=hw.nvme[0];
disk.namespaces=[{id:'private-namespace-fixture',size_bytes:disk.size_bytes}];
fixture.snapshot.nvme=[{id:disk.id,model:disk.model,composite:45.75,extra:[{label:'private-sensor-fixture',celsius:51}]}];
fixture.snapshot.temperatures.push({driver:'enx001122334455',channel:'private-channel-fixture',label:'PHY Temperature',celsius:42});
fixture.snapshot.dimm_temperatures=[{slot:1,celsius:39.25}];
fixture.snapshot.sources={tach:{state:'fresh',age_seconds:1},panel:null,inventory:{state:'expired',age_seconds:95}};
fixture.snapshot.inventory.daemon={mode:'custom',targets:{fan1:51},failsafe:'private-failsafe-fixture',conflict:['private-service-fixture']};
fixture.snapshot.inventory.profile={secret:'private-settings-fixture'};
fixture.snapshot.control.duty_percent={fan1:50};
fixture.snapshot.leds['private-led-fixture']={mode:'blink',rgb:[0,1,2],brightness:32};
w.ResizeObserver=class { observe(){} disconnect(){} };
w.structuredClone=structuredClone;
w.matchMedia=()=>({ matches:false,addEventListener(){},removeEventListener(){} });
Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async text=>{copied=text;}}});
w.open=()=>{ opened++; };
w.fetch=async (url,options={})=>{
    requests.push({url:String(url),method:options.method || 'GET'});
    assert.equal(new URL(url,w.location.href).origin,w.location.origin);
    let data;
    if (String(url)==='login.php') data={ok:true,available:true,guest:false,authenticated:true,username:'Admin'};
    else if (String(url)==='status.php') data=fixture.snapshot;
    else if (String(url).startsWith('history.php')) data=fixture.history;
    else data={ok:true,result:fixture.commands[JSON.parse(options.body).action]};
    return {ok:true,status:200,json:async()=>structuredClone(data)};
};
const delay=()=>new Promise(r=>setTimeout(r,25));
(async()=>{
 try {
    w.eval(fs.readFileSync('.build/truenas/cockpit/cockpit.js','utf8')); await delay();
    const panel=d.getElementById('unc-feedback');
    const id=s=>d.getElementById('tn-feedback-'+s);
    assert.ok(!panel.querySelector('#unc-fb-bug'));
    assert.equal(id('repo').href,'https://github.com/Terror-Byter/ugreen-nas-control-truenas/issues');
    assert.ok(![...d.querySelectorAll('a')].some(a=>/github\.com\/ugreen-nas-control\/ugreen-nas-control\/(issues|discussions)/.test(a.href)));
    assert.equal(id('include').checked,false);
    const before=requests.length;
    id('description').value='Example notes <img src=x> @someone';
    id('preview').click(); await delay();
    assert.match(id('output').textContent,/Example notes <img src=x>/);
    assert.equal(id('output').querySelector('img'),null);
    assert.doesNotMatch(id('output').textContent,/Hardware and software snapshot/);
    assert.equal(requests.length,before);
    id('include').checked=true;
    id('include').dispatchEvent(new w.Event('change'));
    assert.equal(id('output').hidden,true);
    id('preview').click(); await delay();
    assert.match(id('output').textContent,/Hardware and software snapshot/);
    const report=id('output').textContent;
    for (const expected of [/TrueNAS release: 25\.10\.8/,/Dashboard build: [a-f0-9]{16}/,/BIOS: 1\.0/,/CPU: AMD Ryzen/,/DIMM 1:.*configured/,
      /DIMM slot 1 sensor: 39\.25 °C/,/SATA bay 1: Occupied · HDD.*36 °C/,/NVMe drive 1:.*45\.75 °C/,
      /Namespace 1: 2000\.0 GB/,/Temperature sensor 1: 51 °C/,/Ethernet sensor 1: PHY Temperature · 42 °C/,
      /CPU fan: 1800 RPM.*50% measured duty.*51% requested duty/,/Fan failsafe active: yes/,/Cooling conflict reported: yes/,
      /Ethernet port 1: Link up · 10000 Mbit\/s negotiated/,/Power LED: on/,/Hardware inventory: expired · 95 s old at capture/]) {
        assert.match(report, expected);
    }
    assert.doesNotMatch(report,/private-|00:11:22:33:44:55|001122334455|198\.51\.100\.9/);
    assert.deepEqual(requests.slice(before),[{url:'status.php',method:'GET'}]);
    id('copy').click(); await delay();
    assert.equal(copied,id('output').textContent);
    assert.equal(opened,0);
    fixture.snapshot.inventory=null;
    fixture.snapshot.control=null;
    fixture.snapshot.temperatures=[];
    fixture.snapshot.fans=[];
    id('preview').click(); await delay();
    assert.match(id('output').textContent,/SATA bay inventory: Unavailable/);
    assert.match(id('output').textContent,/Fan RPM: Unavailable/);
    assert.equal(id('output').hidden,false);
    console.log('PASS fork-only links, text-only default, optional redacted summary, local copy with no outbound requests');
 } finally { w.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
