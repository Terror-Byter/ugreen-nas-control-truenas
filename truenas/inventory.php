<?php
declare(strict_types=1);

function monitorDocument(string $path, int $limit): ?array
{
    $text = @file_get_contents($path, false, null, 0, $limit + 1);
    if ($text === false || strlen($text) > $limit) return null;
    $doc = json_decode($text, true, 32);
    return is_array($doc) ? $doc : null;
}

function monitorRecent(array $doc, string $field, int $now, int $age): bool
{
    $at = $doc[$field] ?? null;
    return is_int($at) && $at <= $now && $now - $at <= $age;
}

// Call after validating the source identity and its required payload fields.
function monitorSourceHealth(mixed $at, int $now, int $maxAge): ?array
{
    if (!is_int($at) || $at < 0 || $at > $now) return null;
    $age = $now - $at;
    return ['state' => $age <= $maxAge ? 'fresh' : 'expired', 'age_seconds' => $age];
}

function monitorInventory(string $dir, int $now, ?string $model, ?array &$health = null): ?array
{
    $health = null;
    $doc = monitorDocument("$dir/inventory.json", 65536);
    if ($model !== 'DXP4800 GT' || ($doc['model'] ?? null) !== $model ||
        !is_array($doc['system'] ?? null)) return null;
    $hw = $doc['hardware'] ?? null;
    if (!is_array($hw)) return null;
    foreach (['bays','memory','nvme','net'] as $key) {
        $rows = $hw[$key] ?? null;
        if ($rows !== null && (!is_array($rows) || !array_is_list($rows) || count($rows) > 32)) return null;
        foreach ($rows ?? [] as $row) if (!is_array($row)) return null;
    }
    $health = monitorSourceHealth($doc['sample_time'] ?? null, $now, 90);
    if (($health['state'] ?? null) !== 'fresh') return null;
    $names = $doc['conflicts'] ?? null;
    $findings = [];
    foreach ((array)($doc['conflict_details'] ?? []) as $finding) {
        if (!is_array($finding) || !is_string($finding['name'] ?? null)) continue;
        $controls = array_filter((array)($finding['controls'] ?? []),
            fn($c) => in_array($c, ['fan','led','watchdog'], true));
        $findings[] = ['name'=>$finding['name'], 'controls'=>array_values($controls),
            'kind'=>in_array($finding['kind'] ?? null, ['plugin','module','hwmon','daemon'], true) ? $finding['kind'] : null];
    }
    $calibration = [];
    foreach (['fan1','fan3'] as $channel) {
        $points = $doc['calibration'][$channel] ?? null;
        if (!is_array($points)) continue;
        $calibration[$channel] = array_values(array_filter($points, fn($point) =>
            is_array($point) && count($point) === 2 && is_int($point[0] ?? null) && is_int($point[1] ?? null)
            && $point[0] >= 0 && $point[0] <= 100 && $point[1] >= 0 && $point[1] <= 30000));
    }
    $answer = ['hardware' => $hw, 'system' => $doc['system'], 'sample_time' => $doc['sample_time'],
        'profile' => array_filter((array)($doc['profile'] ?? []), 'is_string'),
        'conflicts' => is_array($names) ? array_values(array_filter($names, 'is_string')) : null,
        'conflict_details' => $findings, 'calibration' => $calibration];
    foreach (['daemon','watchdog'] as $key) {
        $state = $doc[$key] ?? null;
        $answer[$key] = is_array($state) && monitorRecent($state, 'time', $now, 15) ? $state : null;
    }
    if (isset($answer['daemon']['stalled']) && !is_array($answer['daemon']['stalled'])) {
        $answer['daemon']['stalled'] = null;
    }
    if ($answer['daemon'] !== null) {
        $owners = $answer['daemon']['conflict'] ?? null;
        $answer['daemon']['conflict'] = is_array($owners) && array_is_list($owners)
            ? array_values(array_filter($owners, fn($v) => is_string($v) && trim($v) !== '')) : [];
        if (!is_string($answer['daemon']['unapplied'] ?? null)) unset($answer['daemon']['unapplied']);
    }
    return $answer;
}

function monitorHistory(string $dir, string $range, int $now): ?array
{
    if (!in_array($range, ['1h', '24h'], true)) return null;
    $doc = monitorDocument("$dir/history-$range.json", 1048576);
    if (!$doc || !monitorRecent($doc, 'sample_time', $now, 90)) return null;
    $h = $doc['data'] ?? null;
    if (!is_array($h) || ($h['ok'] ?? false) !== true || !is_bool($h['running'] ?? null)) return null;
    // A stopped daemon can still have separate, measured telemetry from the GT publisher.
    if (($h['source'] ?? null) === 'passive') {
        if ($h['running']) return null;
    } elseif (!$h['running']) {
        return ['ok' => true, 'running' => false];
    }
    if (($h['range'] ?? null) !== $range || !monitorRecent($h, 'now', $now, 90)) return null;
    $step = $range === '1h' ? 10 : 60;
    if (($h['step'] ?? null) !== $step || !is_int($h['since'] ?? null) ||
        $h['since'] < 0 || $h['since'] > $h['now']) return null;
    // Go omits empty slices. Restore them for a running daemon before its first sample.
    foreach (['fans', 't', 'series', 'cpu', 'case', 'drivers'] as $key) {
        if (!array_key_exists($key, $h)) $h[$key] = [];
        if (!is_array($h[$key]) || !array_is_list($h[$key])) return null;
    }
    $n = count($h['t']);
    // Each ring can also include its current, partially filled bucket.
    if ($n > ($range === '1h' ? 361 : 1441) || count($h['cpu']) !== $n || count($h['case']) !== $n) return null;
    if (count($h['fans']) > 2 || count($h['series']) !== count($h['fans']) || count($h['drivers']) > 64) return null;
    $previous = -1;
    foreach ($h['t'] as $v) {
        if (!is_int($v) || $v <= $previous || $v > $h['now']) return null;
        $previous = $v;
    }
    foreach ($h['drivers'] as $driver) if (!is_string($driver)) return null;
    foreach (array_merge($h['cpu'], $h['case']) as $v) if (!monitorHistoryTemperature($v)) return null;
    $roles = ['fan1'=>'cpu', 'fan3'=>'case'];
    foreach ($h['fans'] as $i => $fan) {
        $id = $fan['id'] ?? null;
        if (!is_string($id) || !isset($roles[$id]) || ($fan['role'] ?? null) !== $roles[$id]) return null;
        unset($roles[$id]);
        $series = $h['series'][$i];
        if (($series['id'] ?? null) !== $id) return null;
        foreach (['rpm','pct','temp','drv','mods'] as $key) {
            if (!is_array($series[$key] ?? null) || !array_is_list($series[$key]) || count($series[$key]) !== $n) return null;
            foreach ($series[$key] as $v) {
                $valid = match ($key) {
                    'rpm' => $v === null || is_int($v) && $v >= 0 && $v < 65535,
                    'pct' => $v === null || is_int($v) && $v >= 0 && $v <= 100,
                    'temp' => monitorHistoryTemperature($v),
                    'drv' => is_int($v) && $v >= -1 && $v < count($h['drivers']),
                    'mods' => is_int($v) && $v >= 0 && $v <= 255,
                };
                if (!$valid) return null;
            }
        }
    }
    return $h;
}

function monitorHistoryTemperature(mixed $value): bool
{
    return $value === null || is_int($value) || is_float($value) && is_finite($value);
}
