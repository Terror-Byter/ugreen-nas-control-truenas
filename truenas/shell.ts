import { t, type Key } from '../web/src/features/nas/text';
import { preferredLanguage } from './preferences';
import { icon, cardHead, meter, type IconName } from '../web/src/features/nas/ui/components';
import { escapeHtml as esc } from '../web/src/core/html';
import { deg, fmtRam, speedText } from '../web/src/core/format';
import type { Snapshot } from './monitor';

const links: [string, string, IconName, string][] = [
    ['overview', 'Overview', 'home', 'Cockpit'],
    ['case', 'Case', 'box', ''],
    ['sensors', 'Sensors', 'chip', ''],
    ['fans', 'Fans', 'fan', 'Fans'],
    ['history', 'History', 'fan', ''],
    ['safety', 'Safety', 'shield', ''],
    ['leds', 'LED overview', 'bulb', 'LEDs'],
    ['led-settings', 'Drive status & effects', 'drives', ''],
    ['night', 'Night mode', 'bulb', ''],
    ['alerts', 'Alerts & shutdown', 'shield', ''],
    ['button', 'Front panel', 'box', 'System'],
    ['settings', 'Settings', 'chip', ''],
    ['preferences', 'Display & system', 'chip', ''],
    ['feedback', 'Feedback', 'info', ''],
    ['about', 'About', 'info', '']
];
const navigationKeys: Record<string, Key> = {
    overview: 'nav.overview',
    case: 'nav.case',
    sensors: 'nav.sensors',
    fans: 'nav.curves',
    history: 'nav.history',
    safety: 'nav.safety',
    leds: 'nav.led_overview',
    'led-settings': 'nav.led_drives',
    night: 'nav.led_schedules',
    alerts: 'nav.led_system',
    button: 'nav.panel',
    settings: 'nav.settings',
    feedback: 'nav.feedback',
    about: 'nav.about'
};
const groupKeys: Record<string, Key> = { Cockpit: 'nav.group_cockpit', Fans: 'nav.group_fans', LEDs: 'nav.group_leds', System: 'nav.group_system' };
const pageLabel = (key: string, fallback: string): string => (navigationKeys[key] ? t(navigationKeys[key]) : fallback);
const administrative = new Set(['fans', 'led-settings', 'night', 'alerts', 'button', 'settings']);
export function initShell(admin = false): void {
    const root = document.querySelector<HTMLElement>(admin ? 'main.monitor' : '#monitor');
    if (!root) return;
    window.UGREEN_NAS_LANG ||= preferredLanguage();
    document.documentElement.lang = window.UGREEN_NAS_LANG;
    root.classList.add('unc', 'tn-shell');
    root.dataset.theme ||= 'dark';
    const content = document.createElement('div');
    content.className = 'unc-main tn-content';
    content.id = 'main-content';
    content.tabIndex = -1;
    const skip = document.createElement('a');
    skip.className = 'tn-skip';
    skip.href = '#main-content';
    skip.textContent = 'Skip to content';
    skip.onclick = event => {
        event.preventDefault();
        content.focus();
    };
    content.append(...root.childNodes);
    const side = document.createElement('aside');
    side.className = 'unc-side tn-side';
    side.innerHTML =
        '<a class="unc-brand" href="/">' +
        '<img src="icon.svg" width="42" height="42" alt=""><span><strong>UGREEN NAS<br>Control</strong><small>TrueNAS · DXP4800 GT</small></span></a><nav class="unc-nav" aria-label="Main navigation">' +
        links
            .map(
                ([key, label, symbol, group]) =>
                    (group ? '<div class="tn-nav-group">' + esc(t(groupKeys[group]!)) + '</div>' : '') +
                    '<a data-page="' +
                    key +
                    '" href="' +
                    (administrative.has(key) ? (admin && location.pathname.endsWith('/native.html') ? 'native.html' : 'admin.html') : './') +
                    '#' +
                    key +
                    '">' +
                    icon(symbol) +
                    '<span>' +
                    esc(pageLabel(key, label)) +
                    '</span></a>'
            )
            .join('') +
        '</nav>';
    root.append(skip, side, content);
    const assign = (id: string, page: string) => {
        const el = document.getElementById(id)?.closest('details');
        if (el) {
            el.dataset.pages = page;
            el.open = true;
        }
    };
    if (!admin) {
        content.querySelector('header')?.classList.add('tn-heading');
        const title = content.querySelector('h1');
        if (title) title.id = 'page-title';
        const sensors = document.getElementById('sensors-title')?.closest('section');
        if (sensors) {
            sensors.dataset.pages = 'sensors';
            content.append(sensors);
        }
        const panels = content.querySelector<HTMLElement>('.panels')!;
        panels.dataset.pages = 'overview case';
        const cooling = document.createElement('section');
        cooling.className = 'unc-card';
        cooling.id = 'overview-cooling';
        cooling.dataset.pages = 'overview';
        panels.append(cooling);
        const foot = document.createElement('div');
        foot.id = 'overview-case-foot';
        foot.className = 'unc-ov-foot';
        document.getElementById('case-card')?.append(foot);
        const feedback = document.createElement('section');
        feedback.className = 'unc-card';
        feedback.dataset.pages = 'feedback';
        feedback.innerHTML =
            '<h2>Feedback</h2><p>Download diagnostics from Display &amp; system, review the contents, then describe the issue in the project.</p><a href="#preferences">Diagnostics</a> · <a href="https://github.com/ugreen-nas-control/ugreen-nas-control/discussions" target="_blank" rel="noreferrer">Upstream discussions</a>';
        content.append(feedback);
        const summary = document.createElement('div');
        summary.id = 'overview-summary';
        summary.dataset.pages = 'overview';
        summary.className = 'tn-summary';
        panels.after(summary);
        for (const [id, page] of [
            ['system-label', 'settings preferences'],
            ['curves-label', 'fans'],
            ['safety-label', 'safety'],
            ['history-label', 'history'],
            ['display-label', 'settings preferences'],
            ['about-label', 'about']
        ])
            assign(id!, page!);
        const leds = document.getElementById('led-label')?.closest('details');
        if (leds) {
            content.append(leds);
            leds.classList.add('unc-card');
            leds.dataset.pages = 'leds';
            leds.open = true;
            const edit = document.createElement('a');
            edit.href = 'admin.html#led-settings';
            edit.textContent = 'Edit LED colors, brightness and effects';
            leds.append(edit);
        }
    } else {
        const heading = content.querySelector('h1');
        if (heading) heading.id = 'page-title';
        for (const id of ['profile-json', 'led-json']) {
            const field = document.getElementById(id);
            const label = content.querySelector('label[for="' + id + '"]');
            if (field) {
                const advanced = document.createElement('details');
                const heading = document.createElement('summary');
                heading.textContent = 'Advanced JSON';
                advanced.append(heading);
                field.before(advanced);
                if (label) advanced.append(label);
                advanced.append(field);
            }
        }
        for (const id of ['fan-form-fields', 'curve-chart', 'led-form-fields']) {
            const detail = document.getElementById(id)?.closest('details');
            if (detail) detail.open = true;
        }
        const sections = [...content.querySelectorAll<HTMLElement>(':scope > section')];
        for (const section of sections) {
            const title = section.querySelector('h2')?.textContent ?? '';
            section.dataset.pages = /Fan/.test(title)
                ? 'fans'
                : /LED/.test(title)
                  ? 'led-settings night alerts'
                  : /button/i.test(title)
                    ? 'button'
                    : 'settings';
        }
    }
    function route(): void {
        let page = location.hash.slice(1) || (admin ? 'fans' : 'overview');
        if (!links.some(l => l[0] === page)) page = admin ? 'fans' : 'overview';
        root!.dataset.page = page;
        for (const el of content.querySelectorAll<HTMLElement>('[data-pages]')) el.hidden = !el.dataset.pages!.split(' ').includes(page);
        for (const link of side.querySelectorAll<HTMLAnchorElement>('a[data-page]')) {
            const active = link.dataset.page === page;
            link.classList.toggle('active', active);
            if (active) link.setAttribute('aria-current', 'page');
            else link.removeAttribute('aria-current');
        }
        for (const label of content.querySelectorAll<HTMLElement>('[data-led-pages]')) label.hidden = !label.dataset.ledPages!.split(' ').includes(page);
        const title = document.getElementById('page-title');
        if (title) {
            title.textContent = pageLabel(page, links.find(l => l[0] === page)?.[1] ?? 'Overview');
            document.title = title.textContent + ' · UGREEN NAS Control · TrueNAS';
        }
    }
    window.addEventListener('hashchange', route);
    route();
}

export function renderOverview(s: Snapshot | null): void {
    const cooling = document.getElementById('overview-cooling');
    const summary = document.getElementById('overview-summary');
    const foot = document.getElementById('overview-case-foot');
    if (!cooling || !summary) return;
    const card = (title: string, body: string) => '<section class="unc-card">' + cardHead(title) + body + '</section>';
    const mode = s?.inventory?.profile?.mode;
    cooling.innerHTML =
        cardHead(t('ov.cooling'), { ico: 'fan' }) +
        '<div class="unc-fantiles tn-fans">' +
        (s?.fans ?? [])
            .map(f => {
                const firmware = s?.control?.firmware_curve[f.channel];
                const duty = s?.control?.duty_percent?.[f.channel];
                return (
                    '<div class="unc-fantile' +
                    (f.rpm ? '' : ' stopped') +
                    '"><span class="unc-ico">' +
                    icon('fan') +
                    '</span><div class="unc-fantile-text"><strong>' +
                    esc(f.channel === 'fan1' ? 'CPU fan' : f.channel === 'fan3' ? 'Case fan' : f.label) +
                    '</strong><span>' +
                    (firmware === true ? 'Automatic (BIOS)' : firmware === false ? 'Native control' : 'Control state unavailable') +
                    '</span></div><div class="unc-fantile-val"><b>' +
                    esc(String(f.rpm)) +
                    ' <small>rpm</small></b><span>' +
                    (duty == null ? '' : esc(String(duty)) + ' % power') +
                    '</span></div>' +
                    (duty == null ? '' : meter(duty)) +
                    '</div>'
                );
            })
            .join('') +
        '</div><div class="tn-temps">' +
        (s?.temperatures ?? [])
            .filter(t => t.driver === 'k10temp' || t.driver === 'amdgpu' || t.channel === 'board_celsius')
            .map(
                t =>
                    '<div><small>' +
                    esc(t.driver === 'k10temp' ? 'CPU' : t.driver === 'amdgpu' ? 'Graphics (GPU)' : 'Mainboard') +
                    '</small><strong>' +
                    esc(deg(Math.round(t.celsius * 10) / 10)) +
                    '</strong></div>'
            )
            .join('') +
        '</div><div class="tn-presets">' +
        [
            ['bios', 'BIOS', 'bios'],
            ['quiet', 'Quiet', 'leaf'],
            ['standard', 'Standard', 'gauge'],
            ['performance', 'Performance', 'flame'],
            ['full', 'Full speed', 'max'],
            ['custom', 'Custom curve', 'pen']
        ]
            .map(
                ([value, label, glyph]) =>
                    '<a href="admin.html?preset=' +
                    value +
                    '#fans" class="' +
                    (mode === value ? 'selected' : '') +
                    '">' +
                    icon(glyph as IconName) +
                    '<span>' +
                    label +
                    '</span></a>'
            )
            .join('') +
        '</div><p class="tn-muted">Open fan settings to preview and apply a profile.</p><div class="tn-card-links"><a href="admin.html#fans">Edit curves</a><a href="#safety">Safety limits</a><a href="#sensors">All sensors</a></div>';
    if (!s) {
        if (foot) foot.replaceChildren();
        cooling.innerHTML = '<h2>Cooling</h2><p>Readings unavailable</p>';
        summary.innerHTML = card('System', '<p>Readings unavailable</p>');
        return;
    }
    const system = s.inventory?.system;
    if (foot)
        foot.innerHTML =
            '<div class="unc-m2">' +
            (s.nvme ?? [])
                .map(
                    d =>
                        '<span class="tn-nvme"><span class="unc-muted">' +
                        esc(d.id) +
                        '</span> <strong>' +
                        esc(d.composite == null ? '—' : deg(d.composite)) +
                        '</strong></span>'
                )
                .join('') +
            '</div><div class="tn-card-links"><a href="#case">Drive details</a><a href="#leds">LED status</a></div>';
    summary.innerHTML =
        card(
            t('ov.compute'),
            '<p>' +
                esc(system?.cpu || 'CPU information unavailable') +
                '</p><p>' +
                esc(
                    system?.memory_kb || s.inventory?.hardware.memory?.length
                        ? fmtRam(system?.memory_kb ? system.memory_kb / 1024 : (s.inventory?.hardware.memory ?? []).reduce((n, d) => n + d.size_mb, 0))
                        : 'Memory information unavailable'
                ) +
                '</p><a href="#case">Inside the case</a>'
        ) +
        card(
            t('ov.network'),
            Object.entries(s.links ?? {})
                .map(
                    ([name, link]) =>
                        '<div class="monitor-line"><span>' +
                        esc(name) +
                        '</span><strong>' +
                        esc(link.state === 'down' ? 'No link' : link.speed_mbit ? speedText(link.speed_mbit) : 'Unknown') +
                        '</strong></div>'
                )
                .join('') + '<a href="#case">Rear ports</a>'
        ) +
        card(
            'Watchdog',
            '<p>' +
                (s.control ? (s.control.watchdog_armed ? 'Armed by firmware' : 'Off · not armed by firmware') : 'State unavailable') +
                '</p><a href="#safety">Safety and recovery</a>'
        );
}
