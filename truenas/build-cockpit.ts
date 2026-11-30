// Assemble the actual upstream page. Only Unraid's PHP bootstrap is replaced;
// page markup, styles, translations and interaction code stay source-shared.
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

export function cockpitMarkup(page: string): string {
    const start = page.indexOf('<div class="unc" id="unc"');
    if (start < 0) throw new Error('Missing upstream cockpit root');
    const end = page.indexOf('<script src=', start);
    if (end < 0) throw new Error('Missing upstream script boundary after cockpit root');
    return page.slice(start, end);
}

export async function buildCockpit(output: string): Promise<void> {
    const root = resolve(import.meta.dir, '..');
    let page = await readFile(resolve(root, 'web/plugin/UGREENNASControl.page'), 'utf8');
    page = cockpitMarkup(page);
    page = page.replace(/<\?php include[^?]+\?>/, await readFile(resolve(root, 'web/plugin/led/include/views.php'), 'utf8'));
    page = page.replace(/<\?= \$unc_theme.*?\?>/g, 'dark').replace(/<\?php (?:if \(\$unc_led_on\):|endif;) \?>/g, '');
    const feedbackStart = page.indexOf('<section class="unc-view" data-view="feedback">');
    const aboutStart = page.indexOf('<section class="unc-view" data-view="about">');
    if (feedbackStart < 0 || aboutStart <= feedbackStart) throw new Error('Missing upstream Feedback/About boundaries');
    const portFeedback = await readFile(resolve(root, 'truenas/public/port-feedback.inc'), 'utf8');
    page = page.slice(0, feedbackStart) + portFeedback + '\n' + page.slice(aboutStart);
    const upstream = 'https://github.com/ugreen-nas-control/ugreen-nas-control';
    const port = 'https://github.com/Terror-Byter/ugreen-nas-control-truenas';
    page = page.replace(`href="${upstream}/issues" target="_blank" rel="noopener"`, `href="#feedback" data-nav="feedback"`)
        .replace(`href="${upstream}/discussions" target="_blank" rel="noopener"`, `href="${port}" target="_blank" rel="noopener noreferrer"`)
        .replace('<strong data-i18n="about.issues">Fehler melden</strong><small data-i18n="about.issues_hint">Probleme und Wünsche als Issue</small>', '<strong>TrueNAS port feedback</strong><small>Prepare a report for the port maintainers</small>')
        .replace('<strong data-i18n="about.discussions">Fragen und Ideen</strong><small data-i18n="about.discussions_hint">Fragen, Ideen und dein Setup in den Discussions</small>', '<strong>TrueNAS port repository</strong><small>Source and updates for this port</small>')
        .replace(/<p class="unc-muted unc-about-help" data-i18n-html="about.help">.*?<\/p>/, '')
        .replace('<strong>GitHub</strong><small data-i18n="about.github_hint">Quellcode, Releases und Änderungen</small>', '<strong>Original project</strong><small>Upstream source and credits, not TrueNAS support</small>');
    const upstreamMaintainers = /(<dt data-i18n="about\.maintainers">[^<]*<\/dt>)<dd>(.*?)<\/dd>/;
    if (!upstreamMaintainers.test(page)) throw new Error('Missing About maintainer credits');
    page = page.replace(upstreamMaintainers, (_match, label: string, credit: string) =>
        label + '<dd data-port-maintainer><a href="https://github.com/Terror-Byter" target="_blank" rel="noopener noreferrer">Terror-Byter</a>, <span>Mike (Sproxsie)</span></dd>' +
        '<dt data-i18n="about.upstream_maintainers">Original project maintainers</dt><dd data-upstream-maintainers>' + credit + '</dd>'
    );
    const settingsMarker = '<div data-unc="cardhead" data-unc-title="settings.title" data-unc-ico="gear"></div>';
    const settingsIndex = page.indexOf(settingsMarker);
    const settingsCard = page.lastIndexOf('<article class="unc-card">', settingsIndex);
    if (settingsIndex < 0 || settingsCard < 0) throw new Error('Missing Interface settings card');
    const loginCard = await readFile(resolve(root, 'truenas/public/login-panel.inc'), 'utf8');
    page = page.slice(0, settingsCard) + loginCard + page.slice(settingsCard);
    page = page.replaceAll('/plugins/ugreen-nas-control/images/ugreen-nas-control.png', 'icon.svg');
    if (page.includes('<?')) throw new Error('Unconverted PHP in upstream page');
    await mkdir(output, { recursive: true });
    const styles = ['app', 'fan-inputs', 'fan-schedule', 'fan-history', 'fan-tools', 'led-embed'];
    for (const name of styles) await copyFile(resolve(root, `web/plugin/css/${name}.css`), resolve(output, `original-${name}.css`));
    await copyFile(resolve(root, 'web/plugin/led/css/app.css'), resolve(output, 'original-led.css'));
    await copyFile(resolve(root, 'web/assets/icon.svg'), resolve(output, 'icon.svg'));
    const built = await Bun.build({ entrypoints: [resolve(root, 'truenas/cockpit.ts')], target: 'browser', format: 'iife', splitting: false });
    if (!built.success || built.outputs.length !== 1) throw new Error(String(built.logs));
    const bundle = await built.outputs[0]!.text();
    const buildId = createHash('sha256').update(bundle).update(page).digest('hex').slice(0, 16);
    page = page.replace('id="unc-feedback"', `id="unc-feedback" data-build-id="${buildId}"`);
    await writeFile(
        resolve(output, 'cockpit.html'),
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>UGREEN NAS Control · TrueNAS</title><link rel="icon" href="icon.svg">${[...styles, 'led'].map(name => `<link rel="stylesheet" href="original-${name}.css">`).join('')}<link rel="stylesheet" href="cockpit.css"></head><body>${page}<script src="cockpit.js"></script></body></html>`
    );
    await copyFile(resolve(root, 'truenas/public/index.html'), resolve(output, 'monitor.html'));
    await copyFile(resolve(root, 'truenas/public/admin.html'), resolve(output, 'native.html'));
    for (const name of ['index.html', 'admin.html']) await copyFile(resolve(output, 'cockpit.html'), resolve(output, name));
    await copyFile(resolve(root, 'truenas/public/cockpit.css'), resolve(output, 'cockpit.css'));
    await writeFile(resolve(output, 'cockpit.js'), bundle);
}
if (import.meta.main) await buildCockpit(resolve(process.argv[2] || '.build/truenas/cockpit'));
