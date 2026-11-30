import '../web/src/features/nas/i18n';
import '../web/src/features/led/i18n';
import '../web/src/features/nas/ledfx';
import { adaptHostTranslations, hostText } from './cockpit-text';
import { setPlatformTransport } from '../web/src/core/api';
import { preferredLanguage } from './preferences';
import { createNativeTransport, nativeRequest } from './cockpit-transport';
import { loginDefault, loginRequest, setupLoginPanel } from './login';
import { setupPortFeedback } from './port-feedback';

window.UGREEN_NAS_LANG = preferredLanguage();
window.UGREEN_NAS_LANG_SETTING = window.UGREEN_NAS_LANG;
try {
    if (localStorage.getItem('ugreen-truenas-language') === 'auto') window.UGREEN_NAS_LANG_SETTING = 'auto';
} catch {
    /* browser storage */
}
window.UGREEN_LED_LANG = window.UGREEN_NAS_LANG;
window.UGREEN_NAS_VERSION = 'truenas';
window.UNC_LED = true;
adaptHostTranslations();
let theme = 'dark';
try {
    theme = JSON.parse(localStorage.getItem('ugreen-truenas-monitor.display') || '{}').theme || 'dark';
} catch {
    /* browser storage */
}
if (theme === 'system') theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
window.UGREEN_NAS_THEME = theme;
window.UGREEN_LED_THEME = theme;
document.documentElement.lang = window.UGREEN_NAS_LANG;
for (const root of document.querySelectorAll<HTMLElement>('#unc, #ulc')) root.dataset.theme = theme;
const routes: Record<string, string> = {
    fans: 'curves',
    leds: 'led:overview',
    'led-settings': 'led:drives',
    night: 'led:schedules',
    alerts: 'led:system',
    button: 'panel',
    preferences: 'settings'
};
const page = location.hash.slice(1);
if (page) sessionStorage.setItem('unc-nav', routes[page] || page);
let monitoringOnly = false;
const native = createNativeTransport((action, values) => monitoringOnly
    ? Promise.reject(new Error('Sign in to make changes.'))
    : nativeRequest(action, values), undefined, () => monitoringOnly);
setPlatformTransport(native.transport);
document.addEventListener('click', async event => {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[download]');
    if (!link?.href.includes('action=fan_profile_export')) return;
    event.preventDefault();
    try {
        const data = await native.exportProfile();
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const download = document.createElement('a');
        download.href = url;
        download.download = 'ugreen-fan-profile.json';
        download.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
        window.alert(error instanceof Error ? error.message : String(error));
    }
});
// Dynamic imports keep bootstrap/transport setup ahead of the original page closures.
void (async () => {
    const login = await loginRequest().catch(() => loginDefault);
    monitoringOnly = login.guest && !login.authenticated;
    setupLoginPanel(login, monitoringOnly);
    setupPortFeedback();
    if (monitoringOnly) {
        const notice = document.createElement('p');
        notice.className = 'unc-note unc-login-banner';
        notice.textContent = 'Guest View: you can see NAS readings but cannot change settings. ';
        const signIn = document.createElement('a');
        signIn.href = 'admin.html';
        signIn.textContent = 'Sign in to make changes';
        notice.append(signIn);
        document.querySelector('#unc')?.prepend(notice);
    }
    await import('../web/src/features/nas/app');
    await import('../web/src/features/led/app');
    const settings = document.querySelector('[data-view="settings"]');
    const advanced = document.createElement('a');
    advanced.className = 'unc-btn';
    advanced.href = 'native.html#settings';
    advanced.textContent = hostText(8);
    const hostIntegration = document.createElement('a');
    hostIntegration.className = 'unc-btn';
    hostIntegration.href = 'native.html#settings';
    hostIntegration.textContent = 'TrueNAS host integration';
    if (!monitoringOnly) settings?.append(advanced, hostIntegration);
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'unc-btn';
    cancel.textContent = hostText(9);
    cancel.addEventListener('click', async () => {
        cancel.disabled = true;
        try {
            await native.cancelCalibration();
        } catch (error) {
            window.alert(error instanceof Error ? error.message : String(error));
        } finally {
            cancel.disabled = false;
        }
    });
    cancel.id = 'native-calibration-cancel';
    document.querySelector('#unc-curves-block')?.append(cancel);
})();
