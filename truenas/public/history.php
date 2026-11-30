<?php
declare(strict_types=1);
require dirname(__DIR__) . '/login-session.php';
requireManagedView();
require dirname(__DIR__) . '/inventory.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    header('Allow: GET');
    http_response_code(405);
    echo '{"error":"method"}';
} elseif (array_keys($_GET) !== ['range'] || !in_array($_GET['range'], ['1h','24h'], true)) {
    http_response_code(400);
    echo '{"error":"range"}';
} else {
    echo json_encode(monitorHistory('/host/run/ugreen-nas-monitor', $_GET['range'], time()), JSON_THROW_ON_ERROR);
}
