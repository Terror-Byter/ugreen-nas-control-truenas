'use strict';
const form = document.getElementById('sign-in');
const username = document.getElementById('username');
const password = document.getElementById('password');
const remember = document.getElementById('remember');
const message = document.getElementById('status');
const button = form.querySelector('button');
const load = fetch('login.php', { credentials: 'same-origin', cache: 'no-store' })
    .then(r => r.json()).then(state => {
        if (state.username) username.value = state.username;
        document.getElementById('guest').hidden = !state.guest;
        if (state.authenticated) location.replace('admin.html');
        if (!state.available) {
            message.textContent = 'Login is not configured for this installation.';
            button.disabled = true;
        }
    }).catch(() => { message.textContent = 'Could not load login settings.'; });
form.addEventListener('submit', async event => {
    event.preventDefault();
    await load;
    if (button.disabled) return;
    button.disabled = true;
    message.textContent = 'Signing in…';
    try {
        const response = await fetch('login.php', {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-UGREEN-Control': '1' },
            body: JSON.stringify({ action: 'signin', username: username.value, current: password.value, remember: remember.checked })
        });
        const state = await response.json();
        if (!response.ok || state.authenticated !== true) throw new Error(state.error || 'Sign-in failed.');
        location.replace('admin.html');
    } catch (error) {
        message.textContent = error instanceof Error ? error.message : 'Sign-in failed.';
    } finally {
        password.value = '';
        button.disabled = false;
    }
});
