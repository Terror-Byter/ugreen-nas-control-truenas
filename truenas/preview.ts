// Run from the repository root with bun truenas/preview.ts. Only the offline artifact embeds fixtures.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
const fixture = (file: string) => JSON.parse(execFileSync('php', ['truenas/tests/' + file, '--json'], { cwd: root, encoding: 'utf8' }));
const sample = { ...fixture('monitor.php'), ...fixture('inventory.php') };
// The static preview combines fixtures from three independent publishers.
sample.sources = {
    tach: { state: 'fresh', age_seconds: 2 },
    panel: { state: 'fresh', age_seconds: 3 },
    inventory: { state: 'fresh', age_seconds: 7 }
};
let html = await read('truenas/public/index.html');
const icon = Buffer.from(await read('web/assets/icon.svg')).toString('base64');
html = html.replaceAll('icon.svg', 'data:image/svg+xml;base64,' + icon);
for (const [name, path] of [
    ['app.css', 'web/plugin/css/app.css'],
    ['fan-history.css', 'web/plugin/css/fan-history.css'],
    ['monitor.css', 'truenas/public/monitor.css']
] as const) {
    const css = await read(path);
    html = html.replace(new RegExp('<link rel="stylesheet" href="' + name.replaceAll('.', '\\.') + '"\\s*/?>'), () => '<style>' + css + '</style>');
}
for (const [name, entry] of [
    ['i18n', 'web/src/features/nas/i18n/index.ts'],
    ['monitor', 'truenas/monitor.ts']
] as const) {
    let bundle: string;
    if (process.env.ESBUILD_BINARY_PATH) {
        bundle = execFileSync(process.env.ESBUILD_BINARY_PATH, [entry, '--bundle', '--format=iife'], {
            cwd: root,
            encoding: 'utf8',
            maxBuffer: 4 * 1024 * 1024
        });
    } else {
        const result = await Bun.build({ entrypoints: [resolve(root, entry)], target: 'browser', format: 'iife' });
        if (!result.success || result.outputs.length !== 1) throw new Error(result.logs.join('\n'));
        bundle = await result.outputs[0]!.text();
    }
    const script = bundle.replace(/<\/script/gi, '<\\/script');
    html = html.replace('<script src="' + name + '.js"></script>', () => '<script>' + script + '</script>');
}
for (const [link, path] of [
    ['license.txt', 'LICENSE'],
    ['credits.txt', 'docs/third-party.md']
] as const) {
    html = html.replace('href="' + link + '"', 'href="data:text/plain;charset=utf-8;base64,' + Buffer.from(read(path)).toString('base64') + '"');
}
const embed = (id: string, value: unknown) => '<script type="application/json" id="' + id + '">' + JSON.stringify(value).replace(/</g, '\\u003c') + '</script>';
html = html.replace('</head>', () => embed('offline-snapshot', sample) + '</head>');
const out = resolve(root, '.build/truenas');
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, 'monitor-preview.html'), html);
console.log('.build/truenas/monitor-preview.html');
