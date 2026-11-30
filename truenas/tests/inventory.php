<?php
declare(strict_types=1);
require dirname(__DIR__) . '/inventory.php';

$dir = sys_get_temp_dir() . '/gt-views-' . bin2hex(random_bytes(8));
mkdir($dir, 0700);
function expect($ok): void { if (!$ok) throw new RuntimeException('inventory test at line ' . debug_backtrace()[0]['line']); }
try {
    $now = time();
    $inv = ['sample_time'=>$now,'model'=>'DXP4800 GT','system'=>['cpu'=>'Fixture CPU'],
        'hardware'=>['bays'=>[['bay'=>1,'present'=>true,'device'=>'sda','model'=>'Fixture SATA','size_bytes'=>500000000000,'hdd'=>true,'temp'=>37]],
        'memory'=>[['locator'=>'DIMM A','size_mb'=>16384,'type'=>'DDR4','manufacturer'=>'Fixture RAM']],
        'nvme'=>[['id'=>'nvme0','size_bytes'=>500000000000,'slot'=>'m2-2','model'=>'Fixture NVMe']], 'net'=>[]],
        'daemon'=>['time'=>$now,'mode'=>'custom','case_from'=>'nvme','case_temp'=>35,'targets'=>['fan1'=>40],'failsafe'=>'cpu_hot'],'profile'=>['cpu_crit'=>'88','quiet_enabled'=>'1','quiet_from'=>'22:00','quiet_to'=>'06:00'],
        'conflicts'=>['Fixture tool'],'conflict_details'=>[['name'=>'Fixture tool','kind'=>'module','controls'=>['fan']]],
        'calibration'=>['fan1'=>[[25,900]]]];
    file_put_contents("$dir/inventory.json", json_encode($inv));
    $decoded = monitorInventory($dir,$now,$inv['model']);
    expect($decoded['hardware']===$inv['hardware'] && $decoded['daemon']['mode']==='custom');
    expect(monitorInventory($dir,$now+16,$inv['model'])['daemon']===null);
    expect(monitorInventory($dir,$now+91,$inv['model'])===null && monitorInventory($dir,$now-1,$inv['model'])===null);
    expect(monitorInventory($dir,$now,'Other NAS')===null);
    $partial = array_replace($inv, ['conflict_details'=>['bad'], 'calibration'=>['fan1'=>[null,'bad',[25,900]]]]);
    file_put_contents("$dir/inventory.json", json_encode($partial));
    $stillUsable = monitorInventory($dir,$now,$inv['model']);
    expect($stillUsable['system'] === $inv['system'] && $stillUsable['conflict_details'] === []);
    expect($stillUsable['calibration']['fan1'] === [[25,900]]);
    $partial['daemon']['conflict'] = ['Controller A', [], false, ''];
    $partial['daemon']['unapplied'] = 'cpu_hot';
    file_put_contents("$dir/inventory.json", json_encode($partial));
    $yielded = monitorInventory($dir, $now, $inv['model'])['daemon'];
    expect($yielded['conflict'] === ['Controller A'] && $yielded['unapplied'] === 'cpu_hot');
    expect(monitorInventory($dir, $now + 16, $inv['model'])['daemon'] === null);
    $h = ['ok'=>true,'running'=>true,'range'=>'1h','step'=>10,'now'=>$now,'since'=>$now-120,
        'fans'=>[['id'=>'fan1','role'=>'cpu']],'drivers'=>['cpu'],'t'=>[$now-10,$now],'cpu'=>[50,52],'case'=>[32,33],
        'series'=>[['id'=>'fan1','rpm'=>[950,971],'pct'=>[35,36],'temp'=>[50,52],'drv'=>[0,0],'mods'=>[0,0]]]];
    $write = fn($v) => file_put_contents("$dir/history-1h.json",json_encode(['sample_time'=>$now,'data'=>$v]));
    $write($h);
    expect(monitorHistory($dir,'1h',$now)===$h && monitorHistory($dir,'1h',$now+91)===null);
    expect(monitorHistory($dir,'../inventory',$now)===null);
    $bad = $h;
    $bad['series'][0]['rpm'] = ['bad'];
    $write($bad);
    expect(monitorHistory($dir,'1h',$now)===null);
    foreach ([false, 0, '0', [$now, $now-10]] as $invalidTimes) {
        $write(array_replace($h, ['t'=>$invalidTimes]));
        expect(monitorHistory($dir,'1h',$now)===null);
    }
    $write(['ok'=>true,'running'=>false]);
    expect(monitorHistory($dir,'1h',$now)['running']===false);
    // The daemon omits t/cpu/case before its first tick, but includes an empty series per fan.
    $empty = array_diff_key($h, array_flip(['t','cpu','case']));
    foreach (['rpm','pct','temp','drv','mods'] as $key) $empty['series'][0][$key] = [];
    $write($empty);
    expect(monitorHistory($dir,'1h',$now)['t'] === []);
    $write(array_diff_key($h, ['t'=>true]));
    expect(monitorHistory($dir,'1h',$now) === null);
    foreach (['rpm'=>65535, 'pct'=>101, 'temp'=>'nan', 'drv'=>1, 'mods'=>-1] as $key => $value) {
        $malformed = $h;
        $malformed['series'][0][$key][0] = $value;
        $write($malformed);
        expect(monitorHistory($dir,'1h',$now) === null);
    }
    $other = $h;
    $other['series'][0]['rpm'] = [null,0];
    $other['series'][0]['pct'] = [null,100];
    $other['series'][0]['drv'] = [-1,0];
    $other['series'][0]['mods'] = [0,96];
    $write($other);
    expect(monitorHistory($dir,'1h',$now) === $other);
    $passive = array_replace($other, ['source'=>'passive', 'running'=>false, 'case'=>[null,null], 'drivers'=>[]]);
    $passive['series'][0]['drv'] = [-1,-1];
    $write($passive);
    expect(monitorHistory($dir,'1h',$now) === $passive);
    $write(array_replace($passive, ['series'=>[]]));
    expect(monitorHistory($dir,'1h',$now) === null);
    $write(array_replace($passive, ['running'=>true]));
    expect(monitorHistory($dir,'1h',$now) === null);
    $write(array_replace($empty, ['running'=>false, 'source'=>'passive']));
    $emptyPassive = monitorHistory($dir,'1h',$now);
    expect(!$emptyPassive['running'] && $emptyPassive['source'] === 'passive' && $emptyPassive['t'] === []);
    $other['series'][0]['id'] = 'fan3';
    $write($other);
    expect(monitorHistory($dir,'1h',$now) === null);
    $coarse = array_replace($h, ['range'=>'24h','step'=>60, 't'=>[$now - 60, $now]]);
    file_put_contents("$dir/history-24h.json", json_encode(['sample_time'=>$now,'data'=>$coarse]));
    expect(monitorHistory($dir,'24h',$now) === $coarse);
    // Both rings retain the current bucket as well as their completed buckets.
    foreach (['1h'=>[10,361], '24h'=>[60,1441]] as $range => [$step,$count]) {
        $first = $now - $step * ($count - 1);
        $full = array_replace($passive, ['range'=>$range, 'step'=>$step, 'since'=>$first,
            't'=>range($first,$now,$step), 'cpu'=>array_fill(0,$count,48.5), 'case'=>array_fill(0,$count,null)]);
        $full['fans'][] = ['id'=>'fan3','role'=>'case'];
        $full['series'] = [];
        foreach ($full['fans'] as $fan) {
            $full['series'][] = ['id'=>$fan['id'], 'rpm'=>array_fill(0,$count,970),
                'pct'=>array_fill(0,$count,null), 'temp'=>array_fill(0,$count,null),
                'drv'=>array_fill(0,$count,-1), 'mods'=>array_fill(0,$count,0)];
        }
        $historyPath = "$dir/history-$range.json";
        file_put_contents($historyPath,json_encode(['sample_time'=>$now,'data'=>$full]));
        expect(monitorHistory($dir,$range,$now) === $full);
    }
    if (in_array('--json',$argv,true)) echo json_encode(['inventory'=>$decoded,'history'=>['1h'=>$h,'24h'=>['ok'=>true,'running'=>false]]], JSON_THROW_ON_ERROR);
    else echo "PASS inventory, model gating, separate expiry, history ranges and malformed history\n";
} finally {
    foreach(glob("$dir/*") as $file) unlink($file);
    rmdir($dir);
}
