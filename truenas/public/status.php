<?php
declare(strict_types=1);
require dirname(__DIR__) . '/login-session.php';
requireManagedView();
require dirname(__DIR__) . '/monitor.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
    header('Allow: GET');
    http_response_code(405);
    echo '{"error":"method"}';
} elseif ($_GET !== []) {
    http_response_code(400);
    echo '{"error":"query"}';
} else {
    echo json_encode(monitorSnapshot('/host', '/sys/class/hwmon'), JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
}
