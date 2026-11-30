<?php
declare(strict_types=1);
require dirname(__DIR__) . '/login-session.php';
header('Cache-Control: no-store');
$method = $_SERVER['REQUEST_METHOD'] ?? '';
if (!in_array($method, ['GET', 'HEAD'], true)) {
    header('Allow: GET, HEAD');
    http_response_code(405);
    exit;
}
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$routes = ['/' => 'index.html', '/index.html' => 'index.html',
    '/cockpit.html' => 'cockpit.html', '/monitor.html' => 'monitor.html',
    '/admin.html' => 'admin.html', '/native.html' => 'native.html'];
if (!is_string($path) || !isset($routes[$path])) {
    http_response_code(404);
    exit;
}
$state = loginState();
$adminOnly = in_array($path, ['/admin.html', '/native.html'], true);
if (!managedLogin()) { http_response_code(404); exit; }
if (!loginSessionValid($state) && ($adminOnly || !$state['guest'])) {
    header('Location: /sign-in.html', true, 303);
    exit;
}
header('Content-Type: text/html; charset=utf-8');
if ($method !== 'HEAD') readfile(dirname(__DIR__) . '/managed-pages/' . $routes[$path]);
