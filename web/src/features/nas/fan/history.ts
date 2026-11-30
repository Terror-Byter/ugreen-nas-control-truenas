import { temperatureText } from '../ui/sensor-row';
// Fan history page: per fan the speed, the rpm and the temperatures over the last hour or 24 hours, and which input drove
// the speed at each moment. The data is the fan daemon's RAM (action fan_history); the card asks only while it is on screen.
// Pure shaping: history-model.ts; the SVG: history-chart.ts.
import { errorMessage } from '../../../core/api';
import { MOD, type FanHistoryRange, type FanHistoryResponse } from '../../../core/contract-fan-history';
import { deg as fmtDeg, unitSign } from '../../../core/format';
import { escapeHtml } from '../../../core/html';
import { fanChart, geometry, type ChartText, type Geometry } from './history-chart';
import {
    clock,
    dayClock,
    domain,
    modNames,
    nearest,
    REFRESH_SECONDS,
    sampleIndexes,
    sourceArg,
    sourceKind,
    tracks,
    type FanTrack,
    type SourceKind
} from './history-model';
import { registerFanModule, type FanCtx, type FanModule } from './module';

const RANGES: FanHistoryRange[] = ['1h', '24h'];
const KNOWN_SOURCES = [
    'cpu',
    'disk',
    'disk_avg',
    'disk_max',
    'nvme',
    'gpu',
    'hba',
    'nic',
    'script',
    'idle',
    'missing',
    'hold',
    'emergency',
    'bios',
    'rival',
    'calibration'
];
const KINDS: SourceKind[] = ['cpu', 'disk', 'nvme', 'gpu', 'hba', 'nic', 'script', 'idle', 'emergency', 'off', 'other'];

/** The text of a source: "Hottest drive disk2", "CPU", "Emergency: The CPU reached the emergency limit." */
export function sourceText(ctx: Pick<FanCtx, 'tRaw'>, source: string): string {
    const kind = source.split(':')[0] ?? '';
    const name = sourceArg(source);
    if (kind === 'emergency') return ctx.tRaw('hist.src.emergency', { reason: ctx.tRaw(`failsafe.${name}`) });
    return ctx.tRaw(`hist.src.${KNOWN_SOURCES.includes(kind) ? kind : 'other'}`, { name });
}

/** The few characters that fit into a band. */
function shortText(ctx: Pick<FanCtx, 'tRaw'>, source: string): string {
    const kind = source.split(':')[0] ?? '';
    switch (kind) {
        case 'disk':
        case 'nic':
        case 'script':
            return sourceArg(source);
        case 'disk_avg':
            return 'Ø';
        case 'cpu':
        case 'gpu':
        case 'hba':
            return kind.toUpperCase();
        case 'nvme':
            return 'NVMe';
        case 'disk_max':
            return ctx.tRaw('hist.kind.disk');
        default:
            return ctx.tRaw(`hist.kind.${sourceKind(source)}`);
    }
}

function fanNames(list: FanTrack[], ctx: Pick<FanCtx, 't'>): Map<string, string> {
    const cases = list.filter(f => f.role !== 'cpu');
    const names = new Map<string, string>();
    for (const f of list) {
        if (f.role === 'cpu') names.set(f.id, ctx.t('fan.cpu'));
        else names.set(f.id, cases.length === 1 ? ctx.t('fan.case_one') : ctx.t('fan.case', { n: cases.indexOf(f) + 1 }));
    }
    return names;
}

const last = <T>(list: (T | null)[]): T | null => {
    for (let i = list.length - 1; i >= 0; i--) if (list[i] != null) return list[i] as T;
    return null;
};

const deg = (v: number | null | undefined): string => (v == null ? '–' : fmtDeg(Math.round(v * 10) / 10));

type HistoryContext = Pick<FanCtx, 'ui' | 't' | 'tEnum' | 'tRaw'>;
export const historyCard = (ctx: HistoryContext): string => `<article class="unc-card unc-hist" aria-labelledby="unc-hist-title">
            ${ctx.ui.cardHead(ctx.t('hist.title'), {
                ico: 'activity',
                titleId: 'unc-hist-title',
                actions: `<div class="unc-hist-range" role="group" aria-label="${escapeHtml(ctx.t('hist.range'))}">${RANGES.map(
                    r => `<button type="button" data-range="${r}" aria-pressed="${r === '1h'}">${escapeHtml(ctx.tRaw(`hist.range_${r}`))}</button>`
                ).join('')}</div>`
            })}
            <p class="unc-muted unc-hist-note" data-note>${escapeHtml(ctx.t('hist.note'))}</p>
            <div class="unc-hist-legend" data-legend></div>
            <p class="unc-muted unc-hist-note" id="unc-hist-help">${escapeHtml(ctx.t('hist.inspect'))}</p>
            <div class="unc-hist-body" data-body></div>
        </article>`;

function create(): FanModule {
    let tick: (() => void) | undefined;

    return {
        id: 'history',
        host: 'history',
        order: 0,
        visible: status => Boolean(status.fan_caps && status.fan_caps.channels > 0),
        render: historyCard,
        bind(ctx) {
            const root = ctx.el;
            const body = root.querySelector<HTMLElement>('[data-body]');
            const legend = root.querySelector<HTMLElement>('[data-legend]');
            const note = root.querySelector<HTMLElement>('[data-note]');
            if (body && legend && note)
                tick = mountHistory(
                    ctx,
                    root,
                    body,
                    legend,
                    note,
                    (range, cache) => ctx.api.get('fan_history', { range }, cache),
                    () => root.offsetParent !== null && !document.hidden
                );
        },
        update: () => tick?.()
    };
}

export function mountHistory(
    ctx: HistoryContext,
    root: HTMLElement,
    body: HTMLElement,
    legend: HTMLElement,
    note: HTMLElement,
    read: (range: FanHistoryRange, cache: number) => Promise<FanHistoryResponse>,
    visible: () => boolean
): (redraw?: boolean) => void {
    let range: FanHistoryRange = '1h';
    let data: FanHistoryResponse | null = null;
    let error = '';
    let loadedAt = 0;
    let pending: number | null = null;
    let generation = 0;
    let width = 0;
    let tableOpen = false;

    const text = (): ChartText => ({
        speed: ctx.t('hist.speed'),
        rpm: ctx.t('fan.rpm'),
        temp: `${ctx.t('hist.temp')} ${unitSign()}`,
        short: source => shortText(ctx, source)
    });

    const controllerSensor = () => ctx.t('sensors.chip_sensor', { n: 1 });
    const modText = (mods: number): string[] => modNames(mods).map(m => ctx.tEnum(`hist.mod.${m}`, m));

    function legendHtml(h: FanHistoryResponse): string {
        const swatch = (cls: string, label: string) => `<span class="unc-hist-key"><i class="sw ${cls}" aria-hidden="true"></i>${escapeHtml(label)}</span>`;
        if (h.source === 'passive') {
            return h.cpu?.some(v => v != null) ? swatch('line ref cpu', controllerSensor()) : '';
        }
        const list = tracks(h);
        const drivers = h.drivers ?? [];
        const kinds = new Set<SourceKind>();
        let mods = 0;
        for (const f of list) {
            f.series.drv.forEach(d => d >= 0 && kinds.add(sourceKind(drivers[d] ?? 'other')));
            mods = f.series.mods.reduce((a, m) => a | m, mods);
        }
        const lane = KINDS.filter(k => kinds.has(k)).map(k => swatch(`band k-${k}`, ctx.tRaw(`hist.kind.${k}`)));
        const limits = [
            mods & MOD.quiet ? swatch('mod m-quiet', ctx.t('hist.mod.quiet')) : '',
            mods & (MOD.mover | MOD.parity) ? swatch('mod m-job', ctx.t('hist.mod.job')) : '',
            mods & MOD.pool_scan ? swatch('mod m-job', ctx.t('hist.mod.pool_scan')) : '',
            mods & MOD.floor ? swatch('mod m-floor', ctx.t('hist.mod.floor')) : ''
        ].filter(Boolean);
        const temps = [
            swatch('line drive', ctx.t('hist.legend_drive')),
            swatch('line ref cpu', ctx.t('hist.legend_cpu')),
            swatch('line ref disk', ctx.t('hist.legend_disk'))
        ];
        const group = (title: string, items: string[]) =>
            items.length ? `<div class="unc-hist-group"><b>${escapeHtml(title)}</b>${items.join('')}</div>` : '';
        return group(ctx.t('hist.lane'), lane) + group(ctx.t('hist.limits'), limits) + group(`${ctx.t('hist.temp')} ${unitSign()}`, temps);
    }

    function fanHtml(f: FanTrack, name: string, h: FanHistoryResponse): string {
        const s = f.series;
        const drivers = h.drivers ?? [];
        const i = s.pct.length - 1;
        const passive = h.source === 'passive';
        const pct = passive ? s.pct[i] : last(s.pct);
        const rpm = passive ? s.rpm[i] : last(s.rpm);
        const time = dayClock(h.t?.[i] ?? 0, range === '1h');
        const drv = s.drv[i] ?? -1;
        const source = drv >= 0 ? drivers[drv] : undefined;
        const nowText = passive
            ? [ctx.t('hist.passive_latest', { time }), (rpm ?? '–') + ' ' + ctx.t('fan.rpm'), pct == null ? '' : pct + ' %'].filter(Boolean).join(' · ')
            : pct == null
              ? ''
              : ctx.t('hist.now', { pct, rpm: rpm ?? '–' });
        const by = source ? ctx.t('hist.now_by', { source: `${sourceText(ctx, source)}${s.temp[i] != null ? ` ${deg(s.temp[i])}` : ''}` }) : '';
        const known = (passive ? s.rpm : s.pct).filter((v): v is number => v != null);
        const [from, to] = domain(h, range);
        const summary = ctx.t(passive ? 'hist.passive_summary' : 'hist.summary', {
            time,
            rpm: rpm ?? '–',
            name,
            min: known.length ? Math.min(...known) : '–',
            max: known.length ? Math.max(...known) : '–',
            pct: pct ?? '–',
            from: clock(Math.max(from, h.t?.[0] ?? from)),
            to: clock(to)
        });
        return `<section class="unc-hist-fan" data-fan="${escapeHtml(f.id)}">
                <div class="unc-hist-fanhead"><h3>${escapeHtml(name)}</h3><span class="unc-hist-now">${temperatureText([nowText, by].filter(Boolean).join(' · '))}</span></div>
                <div class="unc-hist-plot" tabindex="0" role="group" aria-describedby="unc-hist-help" aria-label="${escapeHtml(summary)}">
                    <svg class="unc-hist-svg" role="img" aria-label="${escapeHtml(summary)}"></svg>
                    <div class="unc-hist-tip" role="status" hidden></div>
                </div>
            </section>`;
    }

    function tableHtml(list: FanTrack[], names: Map<string, string>, h: FanHistoryResponse): string {
        const drivers = h.drivers ?? [];
        const t = h.t ?? [];
        const rows = sampleIndexes(t.length, 24).reverse();
        const withSeconds = range === '1h';
        const passive = h.source === 'passive';
        const headings = [
            ctx.t('hist.col_time'),
            ctx.t('hist.col_speed'),
            ctx.t('fan.rpm'),
            ...(passive ? [controllerSensor()] : [ctx.t('hist.col_temp'), ctx.t('hist.col_by'), ctx.t('hist.col_limits')])
        ];
        const header = headings.map(label => `<th scope="col">${escapeHtml(label)}</th>`).join('');
        const tables = list
            .map(f => {
                const s = f.series;
                const cells = rows
                    .map(i => {
                        const pct = s.pct[i];
                        const sourceIndex = s.drv[i] ?? -1;
                        const values = [
                            dayClock(t[i] as number, withSeconds),
                            pct == null ? '–' : pct + ' %',
                            String(s.rpm[i] ?? '–'),
                            ...(passive
                                ? [deg(h.cpu?.[i])]
                                : [
                                      deg(s.temp[i]),
                                      sourceIndex >= 0 ? sourceText(ctx, drivers[sourceIndex] ?? 'other') : '–',
                                      modText(s.mods[i] ?? 0).join(', ') || '–'
                                  ])
                        ];
                        return '<tr>' + values.map(v => '<td>' + temperatureText(v) + '</td>').join('') + '</tr>';
                    })
                    .join('');
                return `<table><caption>${escapeHtml(names.get(f.id) ?? f.id)}</caption><thead><tr>${header}</tr></thead><tbody>${cells}</tbody></table>`;
            })
            .join('');
        return `<details class="unc-hist-table"${tableOpen ? ' open' : ''}><summary>${escapeHtml(ctx.t('hist.table'))}</summary>${tables}</details>`;
    }

    /** The tooltip at one point of one fan. */
    function tipHtml(f: FanTrack, h: FanHistoryResponse, i: number): string {
        const s = f.series;
        const drivers = h.drivers ?? [];
        const d = s.drv[i] ?? -1;
        const source = d >= 0 ? (drivers[d] ?? 'other') : '';
        const kind = source ? sourceKind(source) : 'other';
        const pct = s.pct[i];
        const mods = modText(s.mods[i] ?? 0);
        const step = h.step ?? 10;
        const readings = `<div class="tip-time">${escapeHtml(dayClock(h.t?.[i] ?? 0, range === '1h'))}${
            range === '24h' ? ` <small>${escapeHtml(ctx.t('hist.tip_avg', { s: step }))}</small>` : ''
        }</div>
                <div class="tip-row"><span>${escapeHtml(ctx.t('hist.tip_speed'))}</span><b>${pct == null ? '–' : `${pct} %`} · ${s.rpm[i] ?? '–'} ${escapeHtml(ctx.t('fan.rpm'))}</b></div>`;
        if (h.source === 'passive') {
            return readings + `<div class="tip-row"><span>${escapeHtml(controllerSensor())}</span><b class="${h.cpu?.[i] != null ? 'unc-temperature-value' : ''}">${deg(h.cpu?.[i])}</b></div>`;
        }
        return (
            readings +
            `<div class="tip-row"><span>${escapeHtml(ctx.t('hist.tip_temp'))}</span><b class="${s.temp[i] != null ? 'unc-temperature-value' : ''}">${deg(s.temp[i])}</b></div>
                <div class="tip-row"><span>CPU</span><b class="${h.cpu?.[i] != null ? 'unc-temperature-value' : ''}">${deg(h.cpu?.[i])}</b></div>
                <div class="tip-row"><span>${escapeHtml(ctx.t('hist.legend_disk'))}</span><b class="${h.case?.[i] != null ? 'unc-temperature-value' : ''}">${deg(h.case?.[i])}</b></div>
                <div class="tip-by"><span>${escapeHtml(ctx.t('hist.tip_by'))}</span><b><i class="sw band k-${kind}" aria-hidden="true"></i>${escapeHtml(source ? sourceText(ctx, source) : '–')}${
                    source && s.temp[i] != null ? ` ${temperatureText(deg(s.temp[i]))}` : ''
                }</b></div>
                ${mods.length ? `<div class="tip-mods">${mods.map(m => `<span>${escapeHtml(m)}</span>`).join('')}</div>` : ''}`
        );
    }

    function draw(): void {
        const h = data;
        const sourceNote = ctx.t(h?.source === 'passive' ? 'hist.passive_note' : 'hist.note');
        note.textContent = sourceNote;
        if (error) {
            legend.innerHTML = '';
            body.innerHTML = ctx.ui.note(escapeHtml(ctx.t('hist.failed', { error })), { tone: 'warn', box: true, ico: 'alert', tag: 'div' });
            return;
        }
        if (!h) {
            legend.innerHTML = '';
            body.innerHTML = ctx.ui.emptyText(ctx.t('hist.empty_wait'));
            return;
        }
        if (!h.running && h.source !== 'passive') {
            legend.innerHTML = '';
            body.innerHTML = ctx.ui.emptyText(ctx.t('hist.empty_stopped'));
            return;
        }
        const list = tracks(h);
        if (!h.t?.length || !list.length) {
            legend.innerHTML = '';
            body.innerHTML = ctx.ui.emptyText(ctx.t(h.source === 'passive' ? 'hist.passive_empty' : 'hist.empty_wait'));
            return;
        }
        if (h.since) note.textContent = sourceNote + ' ' + ctx.t('hist.since', { time: dayClock(h.since) }) + '.';
        legend.innerHTML = legendHtml(h);
        const names = fanNames(list, ctx);
        const wasOpen = body.querySelector<HTMLDetailsElement>('.unc-hist-table')?.open;
        tableOpen = wasOpen ?? tableOpen;
        const focusedFan = document.activeElement?.closest<HTMLElement>('.unc-hist-plot')?.closest<HTMLElement>('[data-fan]')?.dataset.fan;
        const selectedTime = hoverAt?.id === focusedFan ? hoverAt?.time : undefined;
        hoverAt = null;
        body.innerHTML = list.map(f => fanHtml(f, names.get(f.id) ?? f.id, h)).join('') + tableHtml(list, names, h);
        paint();
        if (focusedFan) {
            const plot = body.querySelector<HTMLElement>(`[data-fan="${CSS.escape(focusedFan)}"] .unc-hist-plot`);
            plot?.focus({ preventScroll: true });
            if (plot && selectedTime != null && geom && h.t.includes(selectedTime)) {
                const box = plot.getBoundingClientRect();
                hover({ target: plot, clientX: box.left + geom.x(selectedTime + (h.step ?? 10) / 2), clientY: box.top + 40 }, h.t.indexOf(selectedTime));
            }
        }
    }

    let geom: Geometry | null = null;
    // Where the pointer is, so a redraw at a new width keeps the crosshair.
    let hoverAt: { id: string; time: number } | null = null;

    /** Draws the charts at the width of the card; needs the card on screen. */
    function paint(): void {
        const h = data;
        if (!h?.t?.length) return;
        const list = tracks(h);
        const first = body.querySelector<HTMLElement>('.unc-hist-plot');
        width = Math.round(first?.clientWidth ?? 0) || 640;
        const [from, to] = domain(h, range);
        geom = geometry(width, from, to);
        const g = geom;
        for (const f of list) {
            const svg = body.querySelector<SVGSVGElement>(`[data-fan="${CSS.escape(f.id)}"] svg`);
            if (!svg) continue;
            // The passive profile has no source lanes. Show the duty axis only when a duty reading exists.
            const top = h.source === 'passive' ? (f.series.pct.some(v => v != null) ? g.rows.speed[0] : g.rows.rpm[0]) - 20 : 0;
            svg.setAttribute('viewBox', `0 ${top} ${g.W} ${g.H - top}`);
            svg.setAttribute('height', String(g.H - top));
            svg.innerHTML = fanChart(f, h, range, g, text());
            if (hoverAt?.id === f.id) {
                const cross = svg.querySelector('[data-cross]');
                const x = g.x(hoverAt.time + (h.step ?? 10) / 2);
                cross?.setAttribute('x1', String(x));
                cross?.setAttribute('x2', String(x));
                cross?.removeAttribute('hidden');
            }
        }
    }

    function hover(event: Pick<PointerEvent, 'target' | 'clientX' | 'clientY'>, sample?: number): void {
        const h = data;
        const target = event.target instanceof Element ? event.target.closest<HTMLElement>('.unc-hist-fan') : null;
        const plot = target?.querySelector<HTMLElement>('.unc-hist-plot');
        if (!h || !geom || !target || !plot) return;
        const f = tracks(h).find(x => x.id === target.dataset.fan);
        if (!f) return;
        const box = plot.getBoundingClientRect();
        const x = event.clientX - box.left;
        if (x < geom.L || x > geom.W - geom.R) return leave();
        const i = sample ?? nearest(h.t ?? [], geom.time(x) - (h.step ?? 10) / 2);
        const tip = plot.querySelector<HTMLElement>('.unc-hist-tip');
        const cross = plot.querySelector<SVGLineElement>('[data-cross]');
        if (i < 0 || !tip || !cross) return;
        // A point only counts where the daemon recorded one: not across a hole.
        const step = h.step ?? 10;
        if (Math.abs((h.t?.[i] ?? 0) + step / 2 - geom.time(x)) > step * 1.5) return leave();
        const cx = geom.x((h.t?.[i] ?? 0) + step / 2);
        cross.setAttribute('x1', String(cx));
        cross.setAttribute('x2', String(cx));
        cross.removeAttribute('hidden');
        hoverAt = { id: f.id, time: h.t![i]! };
        tip.innerHTML = tipHtml(f, h, i);
        tip.hidden = false;
        const room = geom.W - cx;
        tip.style.left = room > tip.offsetWidth + 24 ? `${cx + 12}px` : `${Math.max(0, cx - tip.offsetWidth - 12)}px`;
        tip.style.top = `${Math.max(0, event.clientY - box.top - tip.offsetHeight / 2)}px`;
        leaveOthers(plot);
    }

    function leaveOthers(keep: Element | null): void {
        body.querySelectorAll<HTMLElement>('.unc-hist-plot').forEach(p => {
            if (p === keep) return;
            p.querySelector<HTMLElement>('.unc-hist-tip')?.setAttribute('hidden', '');
            p.querySelector('[data-cross]')?.setAttribute('hidden', '');
        });
    }
    const leave = (): void => {
        hoverAt = null;
        leaveOthers(null);
    };

    body.addEventListener('pointermove', event => hover(event));
    body.addEventListener('pointerdown', event => hover(event));
    body.addEventListener('pointerleave', leave);
    body.addEventListener('pointercancel', leave);
    body.addEventListener('focusout', leave);
    body.addEventListener('keydown', event => {
        const plot = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('.unc-hist-plot') : null;
        if (!plot || !data?.t?.length || !geom) return;
        if (event.key === 'Escape') {
            leave();
            return;
        }
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const id = plot.closest<HTMLElement>('[data-fan]')?.dataset.fan;
        const current = hoverAt && hoverAt.id === id ? nearest(data.t, hoverAt.time) : data.t.length - 1;
        const index =
            event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? data.t.length - 1
                  : Math.max(0, Math.min(data.t.length - 1, current + (event.key === 'ArrowLeft' ? -1 : 1)));
        const box = plot.getBoundingClientRect();
        hover({ target: plot, clientX: box.left + geom.x(data.t[index]! + (data.step ?? 10) / 2), clientY: box.top + 40 }, index);
    });

    async function load(): Promise<void> {
        const request = generation;
        if (pending === request) return;
        pending = request;
        try {
            const result = await read(range, REFRESH_SECONDS[range] * 500);
            if (request !== generation) return;
            data = result;
            error = '';
        } catch (e) {
            if (request !== generation) return;
            data = null;
            error = errorMessage(e);
        } finally {
            if (pending === request) pending = null;
        }
        loadedAt = Date.now();
        draw();
    }

    root.querySelectorAll<HTMLButtonElement>('[data-range]').forEach(button =>
        button.addEventListener('click', () => {
            generation++;
            error = '';
            range = button.dataset.range === '24h' ? '24h' : '1h';
            root.querySelectorAll<HTMLButtonElement>('[data-range]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
            data = null;
            draw();
            void load();
        })
    );

    // Redraw when the card changes width.
    if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => {
            const w = Math.round(body.querySelector<HTMLElement>('.unc-hist-plot')?.clientWidth ?? 0);
            if (w && w !== width) paint();
        }).observe(root);
    }

    // The status poll calls this; the history is asked for only while the card is on screen.
    return (redraw = false) => {
        if (redraw && data) draw();
        if (!visible()) return;
        if (!data || Date.now() - loadedAt >= REFRESH_SECONDS[range] * 1000 - 500) void load();
    };
}

registerFanModule(create());
