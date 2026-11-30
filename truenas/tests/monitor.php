<?php
declare(strict_types=1);
require dirname(__DIR__) . '/monitor.php';

function check(bool $ok, string $message): void
{
    if (!$ok) throw new RuntimeException($message);
}
$root = sys_get_temp_dir() . '/ugreen-monitor-' . bin2hex(random_bytes(8));
$files = [
    'class/net/enp4s0/bonding_slave/state' => 'active',
    'class/net/enp4s0/statistics/rx_bytes' => '9007199254740993',
    'class/net/enp4s0/statistics/tx_bytes' => '12345',
    'class/net/eth1/operstate' => 'down',
    'class/net/eth1/speed' => '-1',
    'class/net/eth1/statistics/rx_bytes' => '0',
    'class/net/eth1/statistics/tx_bytes' => '125',
    'class/net/br0/operstate' => 'up',
    'class/net/enp4s0/operstate' => 'up',
    'class/net/enp4s0/speed' => '2500',
    'class/nvme/nvme0/model' => 'Test SSD',
    'class/nvme/nvme0/hwmon9/temp1_label' => 'Composite',
    'class/nvme/nvme0/hwmon9/temp1_input' => '45750',
    'class/nvme/nvme0/hwmon9/temp2_label' => 'Sensor 1',
    'class/nvme/nvme0/hwmon9/temp2_input' => '51000',
    'class/nvme/nvme1/hwmon4/temp1_label' => 'Composite',
    'class/nvme/nvme1/hwmon4/temp1_input' => 'bad',
    'class/dmi/id/product_name' => 'DXP4800 GT',
    'class/hwmon/dimm-slot-1/name' => 'jc42',
    'class/hwmon/dimm-slot-1/temp1_input' => '39250',
    'class/hwmon/dimm-slot-2/name' => 'wrong-driver',
    'class/hwmon/dimm-slot-2/temp1_input' => '42000',
    'class/hwmon/hwmon1/name' => 'k10temp',
    'class/hwmon/hwmon1/temp1_input' => '43750',
    'class/hwmon/hwmon1/temp1_label' => 'Tctl',
    'class/hwmon/hwmon1/temp2_input' => 'broken',
    'class/hwmon/hwmon1/temp3_input' => '999000',
    'class/hwmon/hwmon2/name' => 'example_tach',
    'class/hwmon/hwmon2/fan1_input' => '0',
    'class/hwmon/hwmon2/fan3_input' => '1530',
    'class/hwmon/hwmon2/pwm1' => '198',
    'class/hwmon/hwmon3/name' => 'nvme',
    'class/hwmon/hwmon3/temp1_input' => '58000',
    'class/hwmon/hwmon4/name' => 'amdgpu',
    'class/hwmon/hwmon4/temp1_input' => '48000',
    'class/hwmon/hwmon4/temp1_label' => 'edge',
    'class/hwmon/hwmon4/temp2_input' => '31000',
    'class/hwmon/hwmon4/temp2_label' => 'unverified',
    'class/hwmon/hwmon5/name' => 'enp4s0',
    'class/hwmon/hwmon5/temp1_label' => 'PHY Temperature',
    'class/hwmon/hwmon5/temp1_input' => '51000',
    'class/hwmon/hwmon5/temp2_label' => 'MAC Temperature',
    'class/hwmon/hwmon5/temp2_input' => '52000',
    'class/hwmon/hwmon6/name' => 'enp9s0',
    'class/hwmon/hwmon6/temp1_label' => 'PHY Temperature',
    'class/hwmon/hwmon6/temp1_input' => '49000',
    'class/hwmon/hwmon6/temp2_label' => 'MAC Temperature',
    'class/hwmon/hwmon6/temp2_input' => '51000',
    'class/hwmon/hwmon6/temp3_input' => '98000'
];
try {
    $empty = monitorSnapshot($root);
    check($empty['model'] === null && !$empty['temperatures'] && !$empty['fans'], 'missing mounts');
    check($empty['truenas_version'] === null, 'unmounted version is unknown');
    mkdir("$root/etc", 0700, true);
    file_put_contents("$root/etc/version", "25.10.8\n");
    check(monitorSnapshot($root)['truenas_version'] === '25.10.8', 'reads host TrueNAS version');
    file_put_contents("$root/etc/version", "25.10.8\nprivate data");
    check(monitorSnapshot($root)['truenas_version'] === null, 'rejects unrecognized release file content');
    foreach ($files as $name => $value) {
        $path = "$root/sys/$name";
        if (!is_dir(dirname($path))) mkdir(dirname($path), 0700, true);
        file_put_contents($path, "$value\n");
    }
    $data = monitorSnapshot($root);
    check($data['links']['enp4s0'] === ['state' => 'up', 'role' => 'active', 'speed_mbit' => 2500], 'bond member');
    check(!array_key_exists('enp9s0', $data['links']), 'selected physical network mounts');
    check(!array_key_exists('br0', $data['links']), 'bridge excluded');
    check($data['links']['eth1'] === ['state' => 'down', 'role' => null, 'speed_mbit' => null], 'link without PHY sensors');
    check($data['traffic'] === ['enp4s0' => ['rx' => '9007199254740993', 'tx' => '12345'], 'eth1' => ['rx' => '0', 'tx' => '125']], 'large byte counters retain precision');
    check($empty['nvme'] === [], 'unselected controllers');
    check($data['nvme'] === [
        ['id' => 'nvme0', 'model' => 'Test SSD', 'composite' => 45.75, 'extra' => [['label' => 'Sensor 1', 'celsius' => 51]]],
        ['id' => 'nvme1', 'model' => null, 'composite' => null, 'extra' => []],
    ], 'independent NVMe controllers and missing readings');
    check($empty['dimm_temperatures'] === [], 'no RAM temperatures by default');
    check($data['dimm_temperatures'] === [['slot' => 1, 'celsius' => 39.25]], 'only a verified DIMM sensor reports a temperature');
    file_put_contents("$root/sys/class/hwmon/dimm-slot-2/name", "spd5118\n");
    check(monitorSnapshot($root)['dimm_temperatures'] === [['slot' => 1, 'celsius' => 39.25], ['slot' => 2, 'celsius' => 42]],
        'both explicitly mapped DIMM temperature sensors are independent');
    file_put_contents("$root/sys/class/hwmon/dimm-slot-2/name", "wrong-driver\n");
    check($data['model'] === 'DXP4800 GT', 'model');
    check(array_column($data['temperatures'], 'celsius') === [43.75, 48, 51, 52, 49, 51], 'temperature filter');
    check(array_column($data['temperatures'], 'driver') === ['k10temp', 'amdgpu', 'enp4s0', 'enp4s0', 'enp9s0', 'enp9s0'], 'channel identity');
    check(array_column($data['fans'], 'rpm') === [0, 1530], 'stopped and running tachometers');
    foreach ($files as $name => $value) check(file_get_contents("$root/sys/$name") === "$value\n", "changed $name");
    $auto = monitorSnapshot("$root/missing", "$root/sys/class/hwmon");
    check($auto['temperatures'] === $data['temperatures'] && !$auto['fans'], 'automatic mode samples allowlisted temperatures');
    $dir = "$root/run/ugreen-nas-monitor";
    mkdir($dir, 0700, true);
    $path = "$dir/tach.json";
    $now = time();
    $sample = ['model' => 'DXP4800 GT', 'sample_time' => $now, 'rpm' => ['fan1' => 977, 'fan3' => 0]];
    file_put_contents($path, json_encode($sample));
    $data = monitorSnapshot($root);
    check(array_column($data['fans'], 'driver') === ['IT5571', 'IT5571'], 'EC source');
    check(array_column($data['fans'], 'rpm') === [977, 0], 'EC zero RPM');
    check($data['control'] === null, 'older sampler');
    $sample['control'] = ['watchdog_armed' => false, 'firmware_curve' => ['fan1' => true, 'fan3' => false]];
    file_put_contents($path, json_encode($sample));
    check(monitorSnapshot($root)['control'] === $sample['control'], 'independent control flags');
    $thermal = $sample;
    $thermal['board_celsius'] = 41;
    $thermal['chip_cpu_celsius'] = 255;
    $thermal['control']['duty_percent'] = ['fan1' => 19, 'fan3' => 0];
    file_put_contents($path, json_encode($thermal));
    $thermalData = monitorSnapshot($root);
    check(array_column(array_filter($thermalData['temperatures'], fn($t) => $t['driver'] === 'IT5571'), 'celsius') === [41], 'missing EC channel stays absent');
    check($thermalData['control']['duty_percent'] === ['fan3' => 0], 'only manual duty is reported');
    $thermal['sample_time'] -= 20;
    file_put_contents($path, json_encode($thermal));
    $expired = monitorSnapshot($root);
    check($expired['control'] === null && !in_array('IT5571', array_column($expired['temperatures'], 'driver'), true), 'EC temperatures expire with sample');
    $invalid = $sample;
    $invalid['control']['watchdog_armed'] = 1;
    file_put_contents($path, json_encode($invalid));
    check(monitorSnapshot($root)['control'] === null && count(monitorSnapshot($root)['fans']) === 2, 'invalid flags retain RPM');
    check(monitorGTFans($path, $now + 16) === [] && monitorGTFans($path, $now - 1) === [], 'EC sample age');
    foreach ([['model' => 'other'], ['rpm' => ['fan1' => 977]], ['rpm' => ['fan1' => 977, 'fan3' => -1]]] as $bad) {
        file_put_contents($path, json_encode(array_replace($sample, $bad)));
        check(monitorGTFans($path, $now) === [], 'invalid EC sample');
    }
    file_put_contents($path, '{');
    check(monitorSnapshot($root)['fans'][0]['driver'] === 'example_tach', 'fallback after invalid EC JSON');
    $panelPath = "$dir/panel.json";
    $lamp = ['mode' => 'on', 'brightness' => 180, 'rgb' => [255, 255, 255]];
    $panel = ['model' => 'DXP4800 GT', 'signature' => '0xc5b2', 'sample_time' => $now,
        'leds' => array_fill_keys(['power', 'netdev', 'disk1', 'disk2', 'disk3', 'disk4'], $lamp)];
    file_put_contents($panelPath, json_encode($panel));
    check(count(monitorGTPanel($panelPath, $now)) === 6, 'complete GT panel');
    check(!monitorGTPanel($panelPath, $now + 16), 'expired panel');
    $panel['leds']['disk3']['rgb'][0] = 256;
    file_put_contents($panelPath, json_encode($panel));
    check(!monitorGTPanel($panelPath, $now), 'out-of-range panel RGB');
    $data['leds'] = $panel['leds'];
    $data['leds']['disk3'] = $lamp;
    if (in_array('--json', $argv, true)) echo json_encode($data, JSON_THROW_ON_ERROR);
    else echo "PASS: DMI, missing sources, filtered sensors, fresh and stale EC samples, RPM and fixture integrity\n";
} finally {
    if (is_dir($root)) {
        $entries = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
        foreach ($entries as $entry) {
            if ($entry->isDir()) rmdir($entry->getPathname());
            else unlink($entry->getPathname());
        }
        rmdir($root);
    }
}
