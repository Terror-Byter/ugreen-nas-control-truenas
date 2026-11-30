<?php
declare(strict_types=1);
require dirname(__DIR__) . '/login-session.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
function rejectControl(int $status, string $message): never {
    http_response_code($status);
    echo json_encode(['ok'=>false,'error'=>$message], JSON_THROW_ON_ERROR);
    exit;
}
if (managedLogin() ? !loginSessionValid(loginState()) : empty($_SERVER['REMOTE_USER'])) rejectControl(401, 'Administrator authentication required');
if ($_GET !== []) rejectControl(400, 'Unexpected query');
$method = $_SERVER['REQUEST_METHOD'] ?? '';
if ($method === 'GET') {
    $request = ['action'=>'status'];
} elseif ($method === 'POST') {
    $origin = 'https://' . ($_SERVER['HTTP_HOST'] ?? '');
    if (($_SERVER['HTTP_ORIGIN'] ?? '') !== $origin || ($_SERVER['HTTP_X_UGREEN_CONTROL'] ?? '') !== '1') rejectControl(403, 'Same-origin request required');
    if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') rejectControl(415, 'JSON required');
    $input = fopen('php://input', 'r');
    $raw = stream_get_contents($input, 65537);
    if (strlen($raw) > 65536) rejectControl(413, 'Request too large');
    try { $request = json_decode($raw, true, 64, JSON_THROW_ON_ERROR); }
    catch (JsonException) { rejectControl(400, 'Invalid JSON'); }
    if (!is_array($request) || !is_string($request['action'] ?? null)) rejectControl(400, 'Invalid request');
} else {
    header('Allow: GET, POST');
    rejectControl(405, 'Method not allowed');
}
if ($request === ['action'=>'host.cleanup.status']) {
    // The host helper must stop the admin socket, so the final receipt is read
    // independently. Return only a fixed state, never arbitrary host data.
    $raw = @file_get_contents('/control/cleanup-status.json', false, null, 0, 128);
    $receipt = $raw !== false ? json_decode($raw, true) : null;
    $state = $receipt['state'] ?? '';
    if (!in_array($state, ['queued','running','complete','failed'], true)) $state = 'unavailable';
    echo json_encode(['ok'=>true,'result'=>['state'=>$state]], JSON_THROW_ON_ERROR);
    exit;
}
$socket = @stream_socket_client('unix:///control/admin.sock', $error, $message, 3);
if ($socket === false) rejectControl(503, 'Native administration service is unavailable');
stream_set_timeout($socket, 45);
$wire = json_encode($request, JSON_THROW_ON_ERROR) . "\n";
while ($wire !== '') {
    $written = fwrite($socket, $wire);
    if ($written === false || $written === 0) rejectControl(503, 'Native request failed');
    $wire = substr($wire, $written);
}
$response = fgets($socket, 1048577);
fclose($socket);
if ($response === false || !str_ends_with($response, "\n")) rejectControl(503, 'Native response unavailable');
try { $body = json_decode($response, true, 64, JSON_THROW_ON_ERROR); }
catch (JsonException) { rejectControl(503, 'Invalid native response'); }
if (!is_array($body) || !is_bool($body['ok'] ?? null)) rejectControl(503, 'Invalid native response');
if (!$body['ok']) http_response_code(409);
echo json_encode($body, JSON_THROW_ON_ERROR);
