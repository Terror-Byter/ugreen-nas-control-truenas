<article class="unc-card" id="unc-login-panel">
    <div class="unc-card-head"><h2>
        <svg class="unc-ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 1 1 8 0v4M12 14v3"/></svg>
        Login
    </h2></div>
    <p class="unc-hint" id="unc-login-username">Checking login settings…</p>
    <p class="unc-note" id="unc-login-signin" hidden><a href="admin.html#settings">Sign in to change login settings</a>.</p>
    <form method="post" action="login.php" data-login-form="guest" hidden>
        <label class="unc-switch-row" for="unc-login-guest">
            <span class="unc-switch"><input type="checkbox" role="switch" id="unc-login-guest"><span aria-hidden="true"></span></span>
            <span><strong>Guest View</strong><small>Off by default. When on, visitors can see the dashboard without signing in. Sign in to make any changes.</small></span>
        </label>
        <p class="unc-note">Only enable this on a trusted network. Anyone who can reach the app can view your NAS readings. HTTPS stays on.</p>
        <div class="unc-login-fields">
            <div class="unc-login-field"><label for="unc-login-guest-current">Current password</label><input id="unc-login-guest-current" name="current" type="password" autocomplete="current-password" required></div>
        </div>
        <button type="submit" class="unc-btn">Save Guest View</button>
    </form>
    <form method="post" action="login.php" data-login-form="password" hidden>
        <h3>Change password</h3>
        <div class="unc-login-fields">
            <div class="unc-login-field"><label for="unc-login-current">Current password</label><input id="unc-login-current" name="current" type="password" autocomplete="current-password" required></div>
            <div class="unc-login-field"><label for="unc-login-new">New password</label><input id="unc-login-new" name="password" type="password" autocomplete="new-password" aria-describedby="unc-login-password-hint" required></div>
            <div class="unc-login-field"><label for="unc-login-confirm">Confirm new password</label><input id="unc-login-confirm" name="confirmation" type="password" autocomplete="new-password" required></div>
        </div>
        <p class="unc-hint" id="unc-login-password-hint">Use at least 12 characters for a typical password (72 bytes maximum).</p>
        <button type="submit" class="unc-btn">Change password</button>
    </form>
    <form method="post" action="login.php" data-login-form="revoke" hidden>
        <h3>Remembered browsers</h3>
        <p class="unc-hint">You can sign out every browser, including this one.</p>
        <div class="unc-login-fields"><div class="unc-login-field"><label for="unc-login-revoke">Current password</label><input id="unc-login-revoke" name="current" type="password" autocomplete="current-password" required></div></div>
        <button type="submit" class="unc-btn">Sign out all browsers</button>
    </form>
    <button type="button" class="unc-btn" id="unc-login-signout" hidden>Sign out this browser</button>
    <p class="unc-hint" role="status" id="unc-login-status"></p>
</article>
