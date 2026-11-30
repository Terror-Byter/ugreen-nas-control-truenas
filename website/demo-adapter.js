// No fetch is forwarded to the original fetch or to any network transport.
(() => {
    const {snapshot,commands,admin,profile,history}=demoFixture;
    const memory=()=>{ const values=new Map();return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k),clear:()=>values.clear()}; };
    for(const key of ['localStorage','sessionStorage']) Object.defineProperty(window,key,{value:memory()});
    let revision=1;
    const modes={bios:[1700,900,0],quiet:[1450,830,35],standard:[2090,950,48],performance:[2760,1080,60],full:[4010,1790,100],custom:[2350,1010,53]};
    const reply=(data,status=200)=>Promise.resolve({ok:status===200,status,json:async()=>structuredClone(data)});
    window.fetch=(url,opts={})=>{
        const endpoint=String(url);
        if(endpoint==='login.php') return reply({ok:true,available:false,guest:false,authenticated:true,username:''});
        if(endpoint==='status.php') return reply({...snapshot,observed_at:new Date().toISOString()});
        if(/^history\.php\?range=(1h|24h)$/.test(endpoint)) return reply({...history,range:endpoint.split('=')[1]});
        if(endpoint!=='control.php') return reply({error:'No network access in this preview.'},403);
        try{
            const {action,...p}=JSON.parse(opts.body);
            if(action==='profile.preview') return reply({ok:true,result:{token:'sample-preview',settings_sha256:admin.settings_sha256}});
            if(action==='profile.apply' && p.token==='sample-preview' && p.expected===admin.settings_sha256 && Object.hasOwn(modes,p.profile?.fan?.mode)){
                const mode=p.profile.fan.mode;
                Object.assign(profile.fan,p.profile.fan);
                Object.assign(commands['ui.config'].settings,p.profile.fan);
                const [cpu,bay,duty]=modes[mode];
                snapshot.fans[0].rpm=cpu; snapshot.fans[1].rpm=bay;
                snapshot.control.firmware_curve={fan1:mode==='bios',fan3:mode==='bios'};
                snapshot.control.duty_percent={fan1:duty,fan3:duty};
                snapshot.inventory.daemon.targets={fan1:duty,fan3:duty};
                snapshot.inventory.daemon.mode=mode;
                admin.settings_sha256='demo-'+(++revision);
                return reply({ok:true,result:{changed:true,settings_sha256:admin.settings_sha256}});
            }
            if(Object.hasOwn(commands,action)) return reply({ok:true,result:commands[action]});
            return reply({error:'This action is not enabled in the sample demo.'},403);
        }catch{return reply({error:'Invalid demo request.'},400)}
    };
    window.open=()=>null;
    document.addEventListener('click',e=>{
        const el=e.target instanceof Element ? e.target.closest('a[href]') : null;
        if(!el)return;
        const href=el.getAttribute('href')||'';
        if(!href.startsWith('#')){e.preventDefault();e.stopImmediatePropagation();}
    },true);
    document.addEventListener('submit',e=>e.preventDefault(),true);
})();
