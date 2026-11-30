import type { Lang } from '../web/src/core/i18n';

type Source = 'tach' | 'panel' | 'inventory';
export type SourceHealth = Record<Source, { state: 'fresh' | 'expired'; age_seconds: number } | null>;

const labels = {
    en: ['Telemetry sources', 'Fan controller', 'Front-panel LEDs', 'Hardware inventory', 'Fresh', 'Expired'],
    de: ['Telemetriequellen', 'Lüftersteuerung', 'Frontblenden-LEDs', 'Hardwareinventar', 'Aktuell', 'Veraltet'],
    es: ['Fuentes de telemetría', 'Controlador de ventiladores', 'LED del panel frontal', 'Inventario de hardware', 'Actual', 'Caducado'],
    fr: ['Sources de télémétrie', 'Contrôleur de ventilation', 'LED en façade', 'Inventaire matériel', 'À jour', 'Périmé'],
    it: ['Fonti di telemetria', 'Controller delle ventole', 'LED del pannello frontale', 'Inventario hardware', 'Aggiornato', 'Scaduto'],
    nl: ['Telemetriebronnen', 'Ventilatorcontroller', 'Leds op het voorpaneel', 'Hardware-inventaris', 'Actueel', 'Verouderd'],
    zh: ['遥测数据源', '风扇控制器', '前面板指示灯', '硬件清单', '最新', '已过期']
} as const;

export function renderSourceHealth(sources: SourceHealth | null | undefined, language: Lang, unavailable: string): void {
    const section = document.getElementById('source-health')!;
    section.hidden = !sources;
    section.replaceChildren();
    if (!sources) return;
    const [title, tach, panel, inventory, fresh, expired] = labels[language];
    const heading = document.createElement('h3');
    heading.textContent = title;
    section.append(heading);
    const relativeTime = new Intl.RelativeTimeFormat(language, { numeric: 'auto', style: 'short' });
    for (const key of ['tach', 'panel', 'inventory'] as const) {
        const row = document.createElement('div');
        row.className = 'monitor-line';
        const name = document.createElement('span');
        name.textContent = { tach, panel, inventory }[key];
        const value = document.createElement('strong');
        const source = sources[key];
        value.textContent = unavailable;
        if (source && (source.state === 'fresh' || source.state === 'expired') && Number.isSafeInteger(source.age_seconds) && source.age_seconds >= 0) {
            const age = source.age_seconds;
            const when =
                age < 120
                    ? relativeTime.format(-age, 'second')
                    : age < 7200
                      ? relativeTime.format(-Math.floor(age / 60), 'minute')
                      : relativeTime.format(-Math.floor(age / 3600), 'hour');
            value.textContent = (source.state === 'fresh' ? fresh : expired) + ' · ' + when;
        }
        row.append(name, value);
        section.append(row);
    }
}
