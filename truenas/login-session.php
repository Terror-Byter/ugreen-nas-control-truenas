<?php
declare(strict_types=1);
const LOGIN_STORE = '/login';
const LOGIN_COOKIE = '__Host-ugreen-session';
const LOGIN_BROWSER_SECONDS = 43200;
const LOGIN_REMEMBERED_SECONDS = 2592000;

function managedLogin(): bool { return is_file('/config/managed-login'); }
function loginState(): array {
    clearstatcache();
    $line = managedLogin() ? @file_get_contents(LOGIN_STORE . '/users.htpasswd', false, null, 0, 512) : false;
    $match = [];
    $available = is_string($line) && preg_match('/\A([A-Za-z0-9_.-]{1,64}):(\$2[aby]\$[0-9]{2}\$[.\/A-Za-z0-9]{53})(?:\r?\n)*\z/D', $line, $match) === 1;
    return ['available' => $available, 'guest' => $available && is_file(LOGIN_STORE . '/guest-view'),
            'username' => $available ? $match[1] : null, 'hash' => $available ? $match[2] : null];
}
function loginSessions(): array {
    $raw = @file_get_contents(LOGIN_STORE . '/sessions.json', false, null, 0, 16385);
    if (!is_string($raw) || strlen($raw) > 16384) return [];
    $value = json_decode($raw, true);
    return is_array($value) ? $value : [];
}
function loginTokenDigest(): ?string {
    $token = $_COOKIE[LOGIN_COOKIE] ?? null;
    return is_string($token) && preg_match('/\A[0-9a-f]{64}\z/D', $token) === 1 ? hash('sha256', $token) : null;
}
function loginSessionValid(array $state, ?array $sessions = null): bool {
    if (!$state['available'] || ($digest = loginTokenDigest()) === null) return false;
    $value = ($sessions ?? loginSessions())[$digest] ?? null;
    return is_array($value) && is_int($value['expires'] ?? null) && $value['expires'] > time() &&
        is_string($value['credential'] ?? null) &&
        hash_equals(hash('sha256', $state['hash']), $value['credential']);
}
function loginCookie(string $value, int $expires): void {
    setcookie(LOGIN_COOKIE, $value, ['expires' => $expires, 'path' => '/',
        'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
}
function requireManagedView(): void {
    if (!managedLogin()) return; // Legacy Apache Basic/trusted-LAN policy continues to apply.
    $state = loginState();
    if ($state['guest'] || loginSessionValid($state)) return;
    http_response_code(401);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo '{"ok":false,"error":"Sign in required"}';
    exit;
}
function saveLoginFile(string $name, string $value): void {
    $path = LOGIN_STORE . '/.stage-' . bin2hex(random_bytes(16));
    try {
        $handle = fopen($path, 'xb');
        if (!$handle) throw new RuntimeException('Cannot stage login settings');
        try {
            if (!chmod($path, 0600) || fwrite($handle, $value) !== strlen($value) ||
                !fflush($handle) || !fsync($handle)) throw new RuntimeException('Cannot save login settings');
        } finally { fclose($handle); }
        if (!rename($path, LOGIN_STORE . '/' . $name)) throw new RuntimeException('Cannot commit login settings');
    } finally {
        if (is_file($path)) @unlink($path);
    }
}
