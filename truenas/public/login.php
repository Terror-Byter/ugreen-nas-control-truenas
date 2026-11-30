<?php
declare(strict_types=1);
require dirname(__DIR__) . '/login-session.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
function reply(int $status, array $data): never {
    http_response_code($status);
    echo json_encode($data, JSON_THROW_ON_ERROR);
    exit;
}
function fail(int $status, string $message): never {
    reply($status, ['ok' => false, 'error' => $message]);
}
function publicStatus(array $state, ?bool $authenticated = null): array {
    $authenticated ??= loginSessionValid($state);
    unset($state['hash']);
    return ['ok' => true, 'authenticated' => $authenticated, ...$state];
}
$method = $_SERVER['REQUEST_METHOD'] ?? '';
if ($_GET !== []) fail(400, 'Unexpected query');
if ($method === 'GET') reply(200, publicStatus(loginState()));
if ($method !== 'POST') {
    header('Allow: GET, POST');
    fail(405, 'Method not allowed');
}
if (($_SERVER['HTTPS'] ?? '') !== 'on' ||
    ($_SERVER['HTTP_ORIGIN'] ?? '') !== 'https://' . ($_SERVER['HTTP_HOST'] ?? '') ||
    ($_SERVER['HTTP_X_UGREEN_CONTROL'] ?? '') !== '1') fail(403, 'Same-origin HTTPS request required');
if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') fail(415, 'JSON required');
$raw = stream_get_contents(fopen('php://input', 'rb'), 4097);
if (strlen($raw) > 4096) fail(413, 'Request too large');
try { $request = json_decode($raw, true, 8, JSON_THROW_ON_ERROR); }
catch (JsonException) { fail(400, 'Invalid JSON'); }
if (!is_array($request)) fail(400, 'Invalid request');
$action = $request['action'] ?? '';
$counts = ['signin' => 4, 'signout' => 1, 'revoke' => 2, 'guest' => 3, 'password' => 3];
if (!is_string($action) || !isset($counts[$action]) || count($request) !== $counts[$action])
    fail(400, 'Invalid login action');
if ($action !== 'signout' && (!is_string($request['current'] ?? null) ||
    strlen($request['current']) > 72 || str_contains($request['current'], "\0"))) fail(400, 'Enter your password');
if ($action === 'signin' && (!is_string($request['username'] ?? null) || !is_bool($request['remember'] ?? null)))
    fail(400, 'Invalid sign-in request');
if ($action === 'guest' && !is_bool($request['enabled'] ?? null)) fail(400, 'Invalid Guest View preference');
if ($action === 'password') {
    $password = $request['password'] ?? null;
    if (!is_string($password) || strlen($password) < 12 || strlen($password) > 72 || strpbrk($password, "\r\n\0") !== false)
        fail(400, 'Use 12 to 72 UTF-8 bytes for the new password');
}
if (!loginState()['available']) fail(409, 'Login settings are unavailable on this installation');
$lock = @fopen(LOGIN_STORE . '/.lock', 'c+');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) fail(503, 'Login settings are busy; try again');
try {
    $state = loginState();
    if (!$state['available']) fail(409, 'Login settings are unavailable');
    $sessions = loginSessions();
    $session = loginSessionValid($state, $sessions);
    if ($action === 'signout') {
        if ($session) {
            unset($sessions[loginTokenDigest()]);
            saveLoginFile('sessions.json', json_encode($sessions, JSON_THROW_ON_ERROR));
        }
        loginCookie('', time() - 3600);
        reply(200, publicStatus($state, false));
    }
    if ($action !== 'signin' && !$session) fail(401, 'Sign in required');
    $now = time();
    $attempts = (int)trim((string)stream_get_contents($lock, 30));
    $last = (int)@filemtime(LOGIN_STORE . '/.lock');
    if ($attempts >= 5 && $now - $last < 60) fail(429, 'Too many attempts. Try again in a minute.');
    if ($now - $last >= 60) $attempts = 0;
    $validPassword = password_verify($request['current'], $state['hash']);
    if (!$validPassword || ($action === 'signin' && !hash_equals($state['username'], $request['username']))) {
        rewind($lock); ftruncate($lock, 0); fwrite($lock, (string)($attempts + 1)); fflush($lock);
        fail(403, $action === 'signin' ? 'Username or password is incorrect' : 'Current password is incorrect');
    }
    ftruncate($lock, 0);
    if ($action === 'signin') {
        $credential = hash('sha256', $state['hash']);
        $sessions = array_filter($sessions, static fn($value) =>
            is_array($value) && ($value['expires'] ?? 0) > $now && ($value['credential'] ?? '') === $credential);
        if (($old = loginTokenDigest()) !== null) unset($sessions[$old]);
        $sessions = array_slice($sessions, -31, null, true);
        $token = bin2hex(random_bytes(32));
        $expires = $now + ($request['remember'] ? LOGIN_REMEMBERED_SECONDS : LOGIN_BROWSER_SECONDS);
        $sessions[hash('sha256', $token)] = ['expires' => $expires, 'credential' => $credential];
        saveLoginFile('sessions.json', json_encode($sessions, JSON_THROW_ON_ERROR));
        loginCookie($token, $request['remember'] ? $expires : 0);
        reply(200, publicStatus($state, true));
    } elseif ($action === 'password') {
        saveLoginFile('users.htpasswd', $state['username'] . ':' . password_hash($password, PASSWORD_BCRYPT) . "\n");
        // Password revision invalidates every token even if clearing the store fails.
        loginCookie('', $now - 3600);
        reply(200, publicStatus(loginState(), false));
    } elseif ($action === 'revoke') {
        saveLoginFile('sessions.json', '{}');
        loginCookie('', $now - 3600);
        reply(200, publicStatus($state, false));
    } elseif ($request['enabled']) {
        saveLoginFile('guest-view', "1\n");
    } else {
        if (is_file(LOGIN_STORE . '/guest-view') && !unlink(LOGIN_STORE . '/guest-view')) fail(500, 'Could not turn off Guest View');
    }
    reply(200, publicStatus(loginState(), true));
} catch (Throwable) {
    fail(500, 'Could not save login settings');
} finally {
    fclose($lock);
}
