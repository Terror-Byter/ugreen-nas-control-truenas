#!/usr/bin/env bash
# Run on the development Mac from the project root.
set -euo pipefail
mkdir -p .build/truenas
exec > >(tee .build/truenas/https-smoke.log) 2>&1
engine=(docker --context orbstack)
image=${1:-ugreen-nas-control-truenas:monitor-dev}
platform=$("${engine[@]}" image inspect --format '{{.Os}}/{{.Architecture}}' "$image")
[[ $platform == linux/amd64 ]] || {
    echo "Unexpected image platform: $platform"
    exit 1
}
echo "Image: $platform"
"${engine[@]}" image inspect --format 'Image ID: {{.Id}}' "$image"
work=$(mktemp -d)
container=
cleanup() {
    result=$?
    if [[ -n $container ]]; then
        if ((result)); then
            "${engine[@]}" logs --tail 15 "$container" || true
            tail -15 "$work/logs/error.log" 2>/dev/null || true
        fi
        "${engine[@]}" rm -f "$container" >/dev/null || true
    fi
    rm -rf "$work"
}
trap cleanup EXIT
mkdir "$work/config" "$work/logs"
chmod 777 "$work/logs"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
    -addext 'subjectAltName=IP:127.0.0.1,DNS:localhost' \
    -addext 'basicConstraints=critical,CA:FALSE' \
    -keyout "$work/config/tls.key" -out "$work/config/tls.crt" 2>/dev/null
password=$(openssl rand -hex 20)
printf '%s\n' "$password" | htpasswd -niB smoke >"$work/config/users.htpasswd"
# The outer mktemp directory is private. UID 33 reads only the mounted child.
chmod 755 "$work/config"
chmod 644 "$work/config/"*
start_container() {
    container=$("${engine[@]}" run -d --platform linux/amd64 --read-only --user 33:33 \
        --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:mode=1777,nosuid,nodev,noexec \
        -v "$work/config:/config:ro" -v "$work/logs:/logs" -p 127.0.0.1::8443 "$image")
    address=$("${engine[@]}" port "$container" 8443/tcp)
    url="https://$address"
}
request=(curl --noproxy '*' --cacert "$work/config/tls.crt" -sS --max-time 3)
wait_ready() {
    # Docker can assign a different ephemeral host port after restart.
    address=$("${engine[@]}" port "$container" 8443/tcp)
    url="https://$address"
    status=
    for ((i = 0; i < 30; i++)); do
        status=$("${request[@]}" -o /dev/null -w '%{http_code}' "$url/" 2>/dev/null) || true
        [[ "$status" == 401 ]] && return
        sleep 1
    done
    echo "Expected HTTPS authentication challenge (401), received $status"
    return 1
}
start_container
wait_ready
auth=(--user "smoke:$password")
expect_status() {
    local expected=$1 path=$2
    shift 2
    status=$("${request[@]}" "$@" -o /dev/null -w '%{http_code}' "$url/$path")
    [[ "$status" == "$expected" ]] || {
        echo "Expected $expected for $path, received $status"
        exit 1
    }
}
for path in '' status.php 'history.php?range=1h' monitor.js license.txt admin.html cockpit.html native.html control.php; do
    expect_status 401 "$path"
done
expect_status 401 '' --user smoke:incorrect-password
expect_status 503 control.php "${auth[@]}"
expect_status 403 control.php "${auth[@]}" -X POST -H 'Content-Type: application/json' --data '{}'
expect_status 403 control.php "${auth[@]}" -X POST -H 'Content-Type: application/json' -H 'X-UGREEN-Control: 1' -H 'Origin: https://invalid.example' --data '{}'
expect_status 503 control.php "${auth[@]}" -X POST -H 'Content-Type: application/json' -H 'X-UGREEN-Control: 1' -H "Origin: $url" --data '{"action":"status"}'

"${request[@]}" -f "${auth[@]}" "$url/" -o "$work/page"
grep -q 'UGREEN NAS Control' "$work/page"
"${request[@]}" -f "${auth[@]}" "$url/status.php" -o "$work/status"
# shellcheck disable=SC2016 # PHP variables must not be expanded by the shell.
php -r '$d=json_decode(file_get_contents($argv[1]), true, 512, JSON_THROW_ON_ERROR); exit(isset($d["observed_at"]) && is_array($d["temperatures"]) && is_array($d["fans"]) ? 0 : 1);' "$work/status"
for asset in native.html monitor.html cockpit.html cockpit.js cockpit.css original-app.css original-led.css admin.html admin.js monitor.js i18n.js app.css monitor.css fan-history.css icon.svg; do
    "${request[@]}" -f "${auth[@]}" "$url/$asset" -o "$work/$asset"
    test -s "$work/$asset"
done
for range in 1h 24h; do
    "${request[@]}" -f "${auth[@]}" "$url/history.php?range=$range" -o "$work/history"
    # shellcheck disable=SC2016 # PHP variables must not be expanded by the shell.
    php -r '$v=json_decode(file_get_contents($argv[1]), true, 512, JSON_THROW_ON_ERROR); exit($v === null ? 0 : 1);' "$work/history"
done
"${request[@]}" -f "${auth[@]}" "$url/license.txt" -o "$work/license"
cmp LICENSE "$work/license"
"${request[@]}" -f "${auth[@]}" "$url/credits.txt" -o "$work/credits"
cmp docs/third-party.md "$work/credits"
for method in POST PUT PATCH DELETE; do
    expect_status 405 status.php "${auth[@]}" -X "$method"
    expect_status 405 'history.php?range=1h' "${auth[@]}" -X "$method"
done
for path in 'status.php?write=1' history.php 'history.php?range=invalid' 'history.php?range=1h&extra=1'; do
    expect_status 400 "$path" "${auth[@]}"
done
"${request[@]}" -f "${auth[@]}" -D "$work/headers" "$url/status.php" -o /dev/null
grep -qi '^Cache-Control: no-store' "$work/headers"
grep -qi '^X-Content-Type-Options: nosniff' "$work/headers"
grep -qi '^Content-Security-Policy:.*frame-ancestors' "$work/headers"
for asset in index.html admin.html monitor.js admin.js monitor.css; do
    "${request[@]}" -f "${auth[@]}" -D "$work/headers" "$url/$asset" -o /dev/null
    grep -qi '^Cache-Control: no-store' "$work/headers"
done
"${engine[@]}" inspect "$container" >"$work/container.json"
# shellcheck disable=SC2016 # PHP variables must not be expanded by the shell.
php -r '$d=json_decode(file_get_contents($argv[1]),true)[0]; $h=$d["HostConfig"]; exit($d["Config"]["User"] === "33:33" && $h["ReadonlyRootfs"] && in_array("ALL",$h["CapDrop"]) && in_array("no-new-privileges",$h["SecurityOpt"]) ? 0 : 1);' "$work/container.json"
cp "$work/config/users.htpasswd" "$work/password.before"
cp "$work/config/tls.crt" "$work/certificate.before"
cp "$work/config/tls.key" "$work/key.before"
printf 'retained log marker\n' >"$work/logs/retention-check"
log_marker="smoke-retained-$(openssl rand -hex 8)"
expect_status 404 "$log_marker" "${auth[@]}"
grep -q "$log_marker" "$work/logs/"access.log*
"${engine[@]}" restart "$container" >/dev/null
echo 'Checking restart'
wait_ready
expect_status 200 status.php "${auth[@]}"
previous=$container
"${engine[@]}" rm -f "$container" >/dev/null
container=
start_container
echo 'Checking recreation'
[[ "$container" != "$previous" ]]
wait_ready
expect_status 200 status.php "${auth[@]}"
cmp "$work/password.before" "$work/config/users.htpasswd"
cmp "$work/certificate.before" "$work/config/tls.crt"
cmp "$work/key.before" "$work/config/tls.key"
grep -qx 'retained log marker' "$work/logs/retention-check"
grep -q "$log_marker" "$work/logs/"access.log*
"${engine[@]}" rm -f "$container" >/dev/null
container=
container=$("${engine[@]}" run -d --platform linux/amd64 --read-only --user 33:33 \
    --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:mode=1777,nosuid,nodev,noexec \
    -e MONITOR_TRUSTED_SUBNET=192.168.0.0/16 -v "$work/config:/config:ro" -v "$work/logs:/logs" \
    -p 127.0.0.1::8443 "$image" apache2 -DFOREGROUND -DLAN_MONITOR)
address=$("${engine[@]}" port "$container" 8443/tcp)
url="https://$address"
for ((i = 0; i < 30; i++)); do
    status=$("${request[@]}" -o /dev/null -w '%{http_code}' "$url/monitor.html" 2>/dev/null) || true
    [[ "$status" == 200 ]] && break
    sleep 1
done
expect_status 401 ''
expect_status 200 monitor.html
expect_status 401 native.html
expect_status 401 cockpit.html
expect_status 401 admin.html
expect_status 401 control.php
expect_status 200 cockpit.html "${auth[@]}"
expect_status 200 admin.html "${auth[@]}"
expect_status 503 control.php "${auth[@]}"
echo 'PASS trusted-LAN monitoring stays open while administration requires authentication'
echo 'PASS: amd64 image, verified HTTPS, authentication, UI/assets/telemetry/history, credits, request rejection, isolation, restart and recreation with retained config/logs'

# Fresh installs use a form and an optional remembered browser, not Basic auth.
"${engine[@]}" rm -f "$container" >/dev/null
container=
mkdir "$work/login"
chmod 777 "$work/login"
cp "$work/config/users.htpasswd" "$work/login/users.htpasswd"
chmod 644 "$work/login/users.htpasswd"
printf '1\n' >"$work/config/managed-login"
start_managed() {
    container=$("${engine[@]}" run -d --platform linux/amd64 --read-only --user 33:33 \
        --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp:mode=1777,nosuid,nodev,noexec \
        -v "$work/config:/config:ro" -v "$work/logs:/logs" -v "$work/login:/login" \
        -p 127.0.0.1::8443 "$image")
    address=$("${engine[@]}" port "$container" 8443/tcp)
    url="https://$address"
    for ((i = 0; i < 30; i++)); do
        status=$("${request[@]}" -o /dev/null -w '%{http_code}' "$url/" 2>/dev/null) || true
        [[ "$status" == 303 ]] && return
        sleep 1
    done
    return 1
}
start_managed
expect_status 303 ''
expect_status 303 cockpit.html
expect_status 303 admin.html
expect_status 303 admin.html "${auth[@]}" # Managed mode does not accept Basic credentials.
expect_status 200 sign-in.html
expect_status 200 login.php
expect_status 401 status.php
expect_status 401 control.php
expect_status 403 login.php --json '{"action":"signin","username":"smoke","current":"incorrect","remember":true}'
login_headers=(-H "Origin: $url" -H 'X-UGREEN-Control: 1')
signin() {
    local passwd=$1 remember=$2 target=$3
    expect_status 200 login.php "${login_headers[@]}" -c "$target" \
        --json "{\"action\":\"signin\",\"username\":\"smoke\",\"current\":\"$passwd\",\"remember\":$remember}"
}
expect_status 401 login.php "${login_headers[@]}" --json "{\"action\":\"guest\",\"enabled\":true,\"current\":\"$password\"}"
signin "$password" true "$work/remembered"
grep -q '^#HttpOnly_.*__Host-ugreen-session' "$work/remembered"
awk -v now="$(date +%s)" '$6 == "__Host-ugreen-session" { found=1; if ($4!="TRUE" || $5<=now) exit 1 } END { if (!found) exit 1 }' "$work/remembered"
signin "$password" false "$work/session-only"
awk '$6 == "__Host-ugreen-session" { found=1; if ($5!=0) exit 1 } END { if (!found) exit 1 }' "$work/session-only"
expect_status 200 '' -b "$work/remembered"
expect_status 200 admin.html -b "$work/remembered"
expect_status 503 control.php -b "$work/remembered"
# Recreate the container while keeping managed login state on the same bind mount.
"${engine[@]}" rm -f "$container" >/dev/null
container=
start_managed
login_headers=(-H "Origin: $url" -H 'X-UGREEN-Control: 1')
expect_status 200 '' -b "$work/remembered"
expect_status 200 login.php "${login_headers[@]}" -b "$work/remembered" --json "{\"action\":\"guest\",\"enabled\":true,\"current\":\"$password\"}"
expect_status 200 ''
expect_status 200 status.php
expect_status 303 admin.html
expect_status 200 admin.html -b "$work/remembered"
expect_status 401 control.php
new_password=$(openssl rand -hex 20)
expect_status 200 login.php "${login_headers[@]}" -b "$work/remembered" --json "{\"action\":\"password\",\"current\":\"$password\",\"password\":\"$new_password\"}"
expect_status 401 control.php -b "$work/remembered"
expect_status 401 control.php -b "$work/session-only"
signin "$new_password" true "$work/new-login"
expect_status 200 login.php "${login_headers[@]}" -b "$work/new-login" --json "{\"action\":\"guest\",\"enabled\":false,\"current\":\"$new_password\"}"
expect_status 303 ''
expect_status 200 login.php "${login_headers[@]}" -b "$work/new-login" --json "{\"action\":\"revoke\",\"current\":\"$new_password\"}"
expect_status 401 control.php -b "$work/new-login"
signin "$new_password" true "$work/logout-test"
expect_status 200 login.php "${login_headers[@]}" -b "$work/logout-test" --json '{"action":"signout"}'
expect_status 401 control.php -b "$work/logout-test"
cmp "$work/certificate.before" "$work/config/tls.crt"
cmp "$work/key.before" "$work/config/tls.key"
echo 'PASS private default, remembered browser, Guest View, session invalidation and revocation'
