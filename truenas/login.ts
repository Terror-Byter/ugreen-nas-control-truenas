export type LoginStatus = { ok: true; available: boolean; authenticated: boolean; guest: boolean; username: string | null };
export const loginDefault: LoginStatus = { ok: true, available: false, authenticated: false, guest: false, username: null };

export async function loginRequest(change?: object): Promise<LoginStatus> {
    const response = await fetch('login.php', {
        credentials: 'same-origin', cache: 'no-store',
        ...(change ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-UGREEN-Control': '1' },
            body: JSON.stringify(change)
        } : { signal: AbortSignal.timeout(3500) })
    });
    const data = await response.json();
    if (!response.ok || data.ok !== true || typeof data.guest !== 'boolean' || typeof data.available !== 'boolean')
        throw new Error(data.error || 'Login settings are unavailable.');
    return data;
}

export function setupLoginPanel(state: LoginStatus, monitoringOnly: boolean): void {
    const card = document.querySelector<HTMLElement>('#unc-login-panel');
    if (!card) return;
    const guest = card.querySelector<HTMLInputElement>('#unc-login-guest')!;
    const signOut = card.querySelector<HTMLButtonElement>('#unc-login-signout')!;
    const signin = card.querySelector<HTMLElement>('#unc-login-signin')!;
    const status = card.querySelector<HTMLElement>('#unc-login-status')!;
    const username = card.querySelector<HTMLElement>('#unc-login-username')!;
    const forms = Array.from(card.querySelectorAll<HTMLFormElement>('form'));
    const render = (): void => {
        guest.checked = state.guest;
        username.textContent = state.available && state.username ? 'Username: ' + state.username : 'Login is managed by this installation’s existing configuration.';
        signin.hidden = !monitoringOnly;
        signOut.hidden = !state.available || !state.authenticated;
        forms.forEach(form => { form.hidden = !state.available || !state.authenticated || monitoringOnly; });
    };
    render();
    if (!state.available || !state.authenticated || monitoringOnly) return;
    signOut.addEventListener('click', async () => {
        signOut.disabled = true;
        try {
            await loginRequest({ action: 'signout' });
            window.location.replace('sign-in.html');
        } catch (error) {
            status.textContent = error instanceof Error ? error.message : 'Could not sign out.';
        } finally { signOut.disabled = false; }
    });

    for (const form of forms) form.addEventListener('submit', async event => {
        event.preventDefault();
        const values = new FormData(form);
        const current = values.get('current');
        const policy = form.dataset.loginForm === 'guest';
        const revoke = form.dataset.loginForm === 'revoke';
        if (!policy && !revoke && values.get('password') !== values.get('confirmation')) {
            status.textContent = 'New passwords do not match.';
            return;
        }
        if (policy && guest.checked && !state.guest &&
            !window.confirm('Allow anyone who can reach this app to view NAS readings without a password? Hardware controls will still require sign-in.')) {
            guest.checked = state.guest;
            return;
        }
        const inputs = Array.from(card.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button'));
        inputs.forEach(input => { input.disabled = true; });
        status.textContent = 'Saving…';
        try {
            const enabled = guest.checked;
            state = await loginRequest(policy ? { action: 'guest', enabled, current }
               : revoke ? { action: 'revoke', current } : { action: 'password', password: values.get('password'), current });
            status.textContent = policy ? 'Guest View preference updated.' : revoke ? 'All browsers signed out.' : 'Password changed. Sign in again with the new password.';
            if (!state.authenticated) window.location.replace('sign-in.html');
        } catch (error) {
            status.textContent = error instanceof Error ? error.message : 'Could not save login settings.';
        } finally {
            for (const field of form.querySelectorAll<HTMLInputElement>('input[type="password"]')) field.value = '';
            inputs.forEach(input => { input.disabled = false; });
            render();
        }
    });
}
