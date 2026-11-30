import { pickLang, type Lang } from '../web/src/core/i18n';
import { setTempUnit } from '../web/src/core/format';
import { t } from '../web/src/features/nas/text';

const labels = {
    en: ['Display preferences', 'Use system setting'],
    de: ['Anzeigeeinstellungen', 'Systemeinstellung verwenden'],
    es: ['Preferencias de visualización', 'Usar el ajuste del sistema'],
    fr: ['Préférences d’affichage', 'Suivre le système'],
    it: ['Preferenze di visualizzazione', 'Usa impostazione di sistema'],
    nl: ['Weergavevoorkeuren', 'Systeeminstelling gebruiken'],
    zh: ['显示偏好设置', '跟随系统']
} as const;

const storageKey = 'ugreen-truenas-monitor.display';
export function preferredLanguage(): Lang {
    const fallback = pickLang(navigator.language.slice(0, 2), 'en');
    try {
        return pickLang(localStorage.getItem('ugreen-truenas-language'), fallback);
    } catch {
        return fallback;
    }
}

export function initPreferences(language: Lang, redrawTemperatures: () => void): void {
    const languageSelect = document.querySelector<HTMLSelectElement>('#display-language')!;
    if (languageSelect && document.getElementById('display-language-label')) {
        document.getElementById('display-language-label')!.textContent = t('language.label');
        for (const [value, label] of Object.entries({
            en: 'English',
            de: 'Deutsch',
            es: 'Español',
            fr: 'Français',
            it: 'Italiano',
            nl: 'Nederlands',
            zh: '中文'
        }))
            languageSelect.add(new Option(label, value));
        languageSelect.value = language;
        languageSelect.addEventListener('change', () => {
            try {
                localStorage.setItem('ugreen-truenas-language', languageSelect.value);
                location.reload();
            } catch {
                languageSelect.value = language;
            }
        });
    }
    const theme = document.querySelector<HTMLSelectElement>('#display-theme')!;
    const unit = document.querySelector<HTMLSelectElement>('#display-unit')!;
    const both = document.querySelector<HTMLInputElement>('#display-both')!;
    document.getElementById('display-label')!.textContent = labels[language][0];
    document.getElementById('display-theme-label')!.textContent = t('theme.label');
    document.getElementById('display-unit-label')!.textContent = t('unit.label');
    document.getElementById('display-both-label')!.textContent = t('unit.both');
    theme.add(new Option(t('theme.dark'), 'dark'));
    theme.add(new Option(t('theme.light'), 'light'));
    theme.add(new Option(labels[language][1], 'system'));
    unit.add(new Option(t('unit.c'), 'c'));
    unit.add(new Option(t('unit.f'), 'f'));

    const restore = () => {
        theme.value = 'dark';
        unit.value = 'c';
        both.checked = false;
        try {
            const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
            if (saved?.theme === 'light' || saved?.theme === 'system') theme.value = saved.theme;
            if (saved?.unit === 'f') unit.value = saved.unit;
            both.checked = saved?.both === true;
        } catch {
            /* Private browsing and file previews can disable storage. */
        }
    };
    restore();

    const save = () => {
        try {
            localStorage.setItem(storageKey, JSON.stringify({ theme: theme.value, unit: unit.value, both: both.checked }));
        } catch {
            /* The controls still apply to this page. */
        }
    };
    const system = window.matchMedia?.('(prefers-color-scheme: light)');
    const applyTheme = () => {
        document.getElementById('monitor')!.dataset.theme = theme.value === 'light' || (theme.value === 'system' && system?.matches) ? 'light' : 'dark';
    };
    applyTheme();
    system?.addEventListener('change', applyTheme);
    theme.addEventListener('change', () => {
        applyTheme();
        save();
    });

    setTempUnit(unit.value, both.checked);
    const changeUnits = () => {
        setTempUnit(unit.value, both.checked);
        save();
        redrawTemperatures();
    };
    unit.addEventListener('change', changeUnits);
    both.addEventListener('change', changeUnits);
    window.addEventListener('storage', event => {
        if (event.key !== storageKey && event.key !== null) return;
        restore();
        applyTheme();
        setTempUnit(unit.value, both.checked);
        redrawTemperatures();
    });
}

/** Administration shares the monitor preference without changing control units or drafts. */
export function initAdminAppearance(): void {
    const root = document.querySelector<HTMLElement>('main.monitor');
    if (!root) return;
    const system = window.matchMedia?.('(prefers-color-scheme: light)');
    const apply = () => {
        let theme = 'dark';
        try {
            theme = JSON.parse(localStorage.getItem(storageKey) ?? 'null')?.theme ?? 'dark';
        } catch {
            /* Storage may be unavailable. */
        }
        root.dataset.theme = theme === 'light' || (theme === 'system' && system?.matches) ? 'light' : 'dark';
    };
    apply();
    system?.addEventListener('change', apply);
    window.addEventListener('storage', event => {
        if (event.key === storageKey || event.key === null) apply();
    });
}
