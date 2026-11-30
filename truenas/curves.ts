import { parseCurve } from '../web/src/core/curve';
import { deg, degCompact } from '../web/src/core/format';
import { escapeHtml } from '../web/src/core/html';
import { t, tEnum, type Key } from '../web/src/features/nas/text';

const guidance = {
    en: ['Saved software profile, including defaults.', 'The saved software profile is unavailable.'],
    de: ['Gespeichertes Softwareprofil mit Standardwerten.', 'Das gespeicherte Softwareprofil ist nicht verfügbar.'],
    es: ['Perfil de software guardado, incluidos los valores predeterminados.', 'El perfil de software guardado no está disponible.'],
    fr: ['Profil logiciel enregistré, valeurs par défaut comprises.', 'Le profil logiciel enregistré est indisponible.'],
    it: ['Profilo software salvato, inclusi i valori predefiniti.', 'Il profilo software salvato non è disponibile.'],
    nl: ['Opgeslagen softwareprofiel met standaardwaarden.', 'Het opgeslagen softwareprofiel is niet beschikbaar.'],
    zh: ['已保存的软件配置，包括默认值。', '无法读取已保存的软件配置。']
} as const;

function curveChart(title: string, raw: string | undefined): string {
    if (!raw || raw.length > 4096 || !/^\d{1,3}:\d{1,3}(,\d{1,3}:\d{1,3})*$/.test(raw)) return '';
    const points = parseCurve(raw);
    if (points.some(({ temp, pct }, i) => temp > 120 || pct > 100 || (points[i - 1]?.temp ?? -1) > temp)) return '';
    const low = Math.max(0, points[0]!.temp - 5);
    const high = Math.min(120, points[points.length - 1]!.temp + 5);
    const x = (value: number) => Math.round(42 + ((value - low) / (high - low)) * 254);
    const y = (value: number) => 85 - value * 0.7;
    const path = [[low, points[0]!.pct], ...points.map(p => [p.temp, p.pct]), [high, points[points.length - 1]!.pct]]
        .map(([temp, pct]) => x(temp!) + ',' + y(pct!))
        .join(' ');
    const values = points.map(p => deg(p.temp) + ' → ' + p.pct + '%').join(' · ');
    return (
        '<figure style="margin:.5em 0"><svg viewBox="0 0 320 112" style="width:100%;max-width:32em" aria-hidden="true">' +
        '<path d="M42 15V85H296" fill="none" stroke="currentColor" opacity=".45"/>' +
        '<g fill="currentColor" font-size="10"><text x="4" y="18">100 %</text><text x="14" y="87">0 %</text>' +
        '<text x="42" y="103">' +
        degCompact(low) +
        '</text><text x="296" y="103" text-anchor="end">' +
        degCompact(high) +
        '</text></g>' +
        '<polyline fill="none" stroke="var(--unc-accent)" stroke-width="2" points="' +
        path +
        '"/>' +
        points.map(p => '<circle r="2.5" fill="var(--unc-accent)" cx="' + x(p.temp) + '" cy="' + y(p.pct) + '"/>').join('') +
        '</svg><figcaption>' +
        escapeHtml(title + ' · ' + values) +
        '</figcaption></figure>'
    );
}

export function renderCurves(profile: Record<string, string>): string {
    const copy = guidance[document.documentElement.lang as keyof typeof guidance] ?? guidance.en;
    const mode = profile.resolved_mode;
    if (!mode) return escapeHtml(copy[1]);
    const modeName = tEnum('mode.' + mode, mode);
    const sections = ['<p>' + escapeHtml(copy[0] + ' ' + t('mode.title') + ' · ' + modeName) + '</p>'];
    if (mode === 'bios') return sections.join('');
    const numbers: [string, Key, string][] = [
        ['deadband', 'shaping.deadband', ' %'],
        ['min_run', 'shaping.min_run', ' %'],
        ['start_pct', 'shaping.start_pct', ' %'],
        ['start_ms', 'shaping.start_ms', ' ms'],
        ['up_step', 'shaping.up_step', ' % / 2 s'],
        ['down_step', 'shaping.down_step', ' % / 2 s']
    ];
    for (const channel of ['fan1', 'fan3']) {
        const prefix = 'resolved_' + channel + '_';
        const title = t(channel === 'fan1' ? 'fan.cpu' : 'fan.case_one');
        sections.push('<h3>' + escapeHtml(title) + '</h3>', curveChart(t('curves.heading'), profile[prefix + 'curve']) || '—');
        const specs: string[] = [];
        const input = profile[prefix + 'input'];
        if (input)
            specs.push(
                t('inputs.source') + ' · ' + (input === 'script' || input === 'nic' ? tEnum('hist.kind.' + input, input) : tEnum('inputs.kind_' + input, input))
            );
        const policy = profile[prefix + 'on_missing'];
        if (policy) specs.push(t('inputs.on_missing') + ' · ' + tEnum('inputs.missing.' + policy, policy));
        for (const [key, label, unit] of numbers) {
            const value = profile[prefix + key];
            if (value !== undefined) specs.push(t(label) + ' · ' + value + unit);
        }
        const off = profile[prefix + 'allow_off'];
        if (off === '1' || off === '0') specs.push(t('shaping.allow_off') + ' · ' + t(off === '1' ? 'leds.on' : 'leds.off'));
        if (specs.length) sections.push('<ul>' + specs.map(s => '<li>' + escapeHtml(s) + '</li>').join('') + '</ul>');
    }
    return sections.join('');
}
