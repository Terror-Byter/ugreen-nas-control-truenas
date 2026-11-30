<?php
declare(strict_types=1);
require_once __DIR__ . '/inventory.php';

function monitorText(string $path): ?string
{
    $raw = @file_get_contents($path, false, null, 0, 4096);
    return $raw === false || trim($raw) === '' ? null : trim($raw);
}

// A complete recent sample from the optional host-side GT reader.
function monitorGTFans(string $path, int $now, ?array &$control = null, array &$temps = [], ?array &$health = null): array
{
    $health = null;
    $control = null;
    $temps = [];
    $sample = json_decode(monitorText($path) ?? '', true);
    if (($sample['model'] ?? null) !== 'DXP4800 GT' || !isset($sample['sample_time'])) return [];
    $fans = [];
    foreach (['fan1', 'fan3'] as $channel) {
        $rpm = $sample['rpm'][$channel] ?? null;
        if (!is_int($rpm) || $rpm < 0 || $rpm > 30000) {
            return [];
        }
        $fans[] = ['driver' => 'IT5571', 'channel' => $channel, 'label' => $channel, 'rpm' => $rpm,
            'sample_time' => $sample['sample_time']];
    }
    $health = monitorSourceHealth($sample['sample_time'], $now, 15);
    if (($health['state'] ?? null) !== 'fresh') return [];
    foreach (['board_celsius', 'chip_cpu_celsius'] as $key) {
        $v = $sample[$key] ?? null;
        if (is_int($v) && $v > 0 && $v <= 125) $temps[] = ['driver' => 'IT5571', 'channel' => $key, 'label' => $key, 'celsius' => $v];
    }
    $flags = $sample['control'] ?? null;
    if (is_bool($flags['watchdog_armed'] ?? null) && is_bool($flags['firmware_curve']['fan1'] ?? null)
        && is_bool($flags['firmware_curve']['fan3'] ?? null)) {
        $control = ['watchdog_armed' => $flags['watchdog_armed'], 'firmware_curve' => [
            'fan1' => $flags['firmware_curve']['fan1'], 'fan3' => $flags['firmware_curve']['fan3']]];
        foreach (['fan1', 'fan3'] as $channel) {
            $pct = $flags['duty_percent'][$channel] ?? null;
            if (!$flags['firmware_curve'][$channel] && is_int($pct) && $pct >= 0 && $pct <= 100) {
                $control['duty_percent'][$channel] = $pct;
            }
        }
    }
    return $fans;
}

function monitorGTPanel(string $path, int $now, ?array &$health = null): array
{
    $health = null;
    $sample = json_decode(monitorText($path) ?? '', true);
    if (($sample['model'] ?? null) !== 'DXP4800 GT' || ($sample['signature'] ?? null) !== '0xc5b2') return [];
    $leds = [];
    foreach (['power', 'netdev', 'disk1', 'disk2', 'disk3', 'disk4'] as $key) {
        $led = $sample['leds'][$key] ?? [];
        $rgb = $led['rgb'] ?? null;
        $brightness = $led['brightness'] ?? null;
        if (!in_array($led['mode'] ?? null, ['off','on','blink','breath'], true)
            || !is_int($brightness) || $brightness < 0 || $brightness > 255
            || !is_array($rgb) || !array_is_list($rgb) || count($rgb) !== 3) return [];
        foreach ($rgb as $component) {
            if (!is_int($component) || $component < 0 || $component > 255) return [];
        }
        $leds[$key] = ['brightness' => $brightness, 'mode' => $led['mode'], 'rgb' => $rgb];
    }
    $health = monitorSourceHealth($sample['sample_time'] ?? null, $now, 15);
    return ($health['state'] ?? null) === 'fresh' ? $leds : [];
}

function monitorTemperature(string $path): int|float|null
{
    $raw = monitorText($path);
    if ($raw === null || !preg_match('/^-?[0-9]+$/D', $raw) || (int)$raw < -40000 || (int)$raw > 150000) {
        return null;
    }
    return (int)$raw / 1000;
}

// Each visible controller was explicitly selected by a read-only sysfs mount.
function monitorNVMe(string $root): array
{
    $controllers = [];
    foreach (glob("$root/sys/class/nvme/nvme[0-9]*", GLOB_ONLYDIR) ?: [] as $dir) {
        $id = basename($dir);
        if (!preg_match('/^nvme[0-9]+$/D', $id)) continue;
        $composite = null;
        $extra = [];
        foreach (glob("$dir/hwmon*/temp*_label") ?: [] as $path) {
            $label = monitorText($path);
            if ($label !== 'Composite' && !preg_match('/^Sensor [0-9]+$/D', $label ?? '')) continue;
            $value = monitorTemperature(substr($path, 0, -6) . '_input');
            if ($label === 'Composite') $composite = $value;
            elseif ($value !== null) $extra[] = ['label' => $label, 'celsius' => $value];
        }
        $controllers[] = ['id' => $id, 'model' => monitorText("$dir/model"), 'composite' => $composite, 'extra' => $extra];
    }
    return $controllers;
}

// These optional read-only mounts are explicitly associated with a physical slot.
function monitorDIMMTemperatures(string $root): array
{
    $samples = [];
    foreach ([1, 2] as $slot) {
        $dir = "$root/sys/class/hwmon/dimm-slot-$slot";
        if (!in_array(monitorText("$dir/name"), ['jc42', 'spd5118'], true)) continue;
        $temp = monitorTemperature("$dir/temp1_input");
        if ($temp !== null) $samples[] = ['slot' => $slot, 'celsius' => $temp];
    }
    return $samples;
}

// The caller supplies the mount root. HTTP request fields never select files.
function monitorSnapshot(string $root, ?string $kernelHwmon = null): array
{
    $model = monitorText("$root/sys/class/dmi/id/product_name");
    $temperatures = [];
    $fans = [];
    $links = [];
    $traffic = [];
    $selected = glob("$root/sys/class/hwmon/hwmon[0-9]*", GLOB_ONLYDIR) ?: [];
    $dirs = $selected;
    if (!$selected && $kernelHwmon !== null) {
        $dirs = glob("$kernelHwmon/hwmon[0-9]*", GLOB_ONLYDIR) ?: [];
    }
    // Link and byte counters exist independently of optional PHY temperature sensors.
    foreach (glob("$root/sys/class/net/*", GLOB_ONLYDIR) ?: [] as $nic) {
        $name = basename($nic);
        if (!preg_match('/^(?:en[a-z][a-z0-9]*|eth[0-9]+)$/D', $name)) continue;
        $state = monitorText("$nic/operstate");
        $speed = monitorText("$nic/speed");
        $role = monitorText("$nic/bonding_slave/state");
        $links[$name] = [
            'state' => in_array($state, ['up', 'down'], true) ? $state : null,
            'role' => in_array($role, ['active', 'backup'], true) ? $role : null,
            'speed_mbit' => $state === 'up' && ctype_digit($speed ?? '') && (int)$speed > 0 ? (int)$speed : null,
        ];
        $rx = monitorText("$nic/statistics/rx_bytes");
        $tx = monitorText("$nic/statistics/tx_bytes");
        if (ctype_digit($rx ?? '') && ctype_digit($tx ?? '')) $traffic[$name] = ['rx' => $rx, 'tx' => $tx];
    }
    foreach ($dirs as $dir) {
        $driver = monitorText("$dir/name");
        $network = preg_match('/^(?:en[a-z][a-z0-9]*|eth[0-9]+)$/D', $driver ?? '') === 1;
        if ($driver === 'k10temp' || $driver === 'amdgpu' || $network) {
            foreach (glob("$dir/temp*_input") ?: [] as $path) {
                if (!preg_match('/^(temp[0-9]+)_input$/D', basename($path), $m)) {
                    continue;
                }
                $label = monitorText("$dir/{$m[1]}_label");
                if ($network && !in_array($label, ['PHY Temperature', 'MAC Temperature'], true)) {
                    continue;
                }
                if ($driver === 'amdgpu' && $label !== 'edge') {
                    continue;
                }
                $value = monitorTemperature($path);
                if ($value === null) continue;
                $temperatures[] = ['driver' => $driver, 'channel' => $m[1],
                    'label' => $label ?? $m[1], 'celsius' => $value];
            }
        }
        // Read kernel-exported tachometers only. No PWM, SMART or embedded-controller transactions.
        if (!$selected || $driver === null || in_array($driver, ['nvme', 'drivetemp'], true)) {
            continue;
        }
        foreach (glob("$dir/fan*_input") ?: [] as $path) {
            if (!preg_match('/^(fan[0-9]+)_input$/D', basename($path), $m)) {
                continue;
            }
            $raw = monitorText($path);
            if ($raw !== null && ctype_digit($raw) && (int)$raw <= 30000) {
                $fans[] = ['driver' => $driver, 'channel' => $m[1],
                    'label' => monitorText("$dir/{$m[1]}_label") ?? $m[1], 'rpm' => (int)$raw];
            }
        }
    }
    $control = null;
    $leds = [];
    $inventory = null;
    $sources = null;
    $now = time();
    if ($model === 'DXP4800 GT') {
        $ecTemps = [];
        $gt = monitorGTFans("$root/run/ugreen-nas-monitor/tach.json", $now, $control, $ecTemps, $tachHealth);
        $leds = monitorGTPanel("$root/run/ugreen-nas-monitor/panel.json", $now, $panelHealth);
        $inventory = monitorInventory("$root/run/ugreen-nas-monitor", $now, $model, $inventoryHealth);
        $sources = ['tach' => $tachHealth, 'panel' => $panelHealth, 'inventory' => $inventoryHealth];
        array_push($temperatures, ...$ecTemps);
        if ($gt) {
            $fans = $gt;
        }
    }
    $osVersion = monitorText("$root/etc/version");
    if ($osVersion !== null && !preg_match('/^(?:TrueNAS(?:[- ]SCALE)?[- ])?[0-9][A-Za-z0-9.-]{0,79}$/iD', $osVersion)) $osVersion = null;
    return ['model' => $model, 'truenas_version' => $osVersion, 'observed_at' => gmdate('c', $now), 'temperatures' => $temperatures, 'fans' => $fans, 'links' => $links, 'traffic' => $traffic, 'control' => $control, 'inventory' => $inventory, 'sources' => $sources, 'nvme' => monitorNVMe($root),
        'dimm_temperatures' => $model === 'DXP4800 GT' ? monitorDIMMTemperatures($root) : [], 'leds' => $leds];
}
