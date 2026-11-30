<?php
declare(strict_types=1);
require dirname(__DIR__) . '/monitor.php';

function verify(bool $condition, string $message): void {
    if (!$condition) throw new RuntimeException($message);
}
$dir = sys_get_temp_dir() . '/gt-source-health-' . bin2hex(random_bytes(6));
mkdir($dir, 0700);
$now = time();
$model = 'DXP4800 GT';
$lamp = ['mode'=>'off','brightness'=>0,'rgb'=>[0,0,0]];
$samples = [
    'tach'=>['rpm'=>['fan1'=>900, 'fan3'=>700]],
    'panel'=>['signature'=>'0xc5b2','leds'=>array_fill_keys(['power','netdev','disk1','disk2','disk3','disk4'], $lamp)],
    'inventory'=>['hardware'=>['bays'=>[]], 'system'=>['kernel'=>'fixture']]
];
try {
    foreach ($samples as $source => $doc) {
        $path = "$dir/$source.json";
        $doc['model'] = $model;
        $doc['sample_time'] = $now;
        $ttl = $source === 'inventory' ? 90 : 15;
        $read = function(int $at, ?array &$health) use ($dir,$path,$source,$model) {
            $control = null;
            $temps = [];
            return match ($source) {
                'tach' => monitorGTFans($path,$at,$control,$temps,$health),
                'panel' => monitorGTPanel($path,$at,$health),
                'inventory' => monitorInventory($dir,$at,$model,$health)
            };
        };
        file_put_contents($path, json_encode($doc));
        $health = null;
        verify((bool)$read($now + $ttl, $health) && $health === ['state'=>'fresh','age_seconds'=>$ttl], "$source boundary");
        verify(!$read($now + $ttl + 1, $health) && $health === ['state'=>'expired','age_seconds'=>$ttl+1], "$source expiry");
        verify(!$read($now - 1, $health) && $health === null, "$source future timestamp");
        $bad = $doc;
        unset($bad[['tach'=>'rpm','panel'=>'leds','inventory'=>'hardware'][$source]]);
        file_put_contents($path, json_encode($bad));
        verify(!$read($now + $ttl + 1, $health) && $health === null, "$source malformed old payload");
        unlink($path);
        verify(!$read($now, $health) && $health === null, "$source missing file");
    }
    echo "PASS validated source ages, inclusive expiry boundaries and unavailable snapshots\n";
} finally {
    foreach (glob("$dir/*") as $file) unlink($file);
    rmdir($dir);
}
