import { missingSourceView } from './preset-telemetry';
import { sampledInputs } from './sensor-picker';
import { fanDraft, fanLimits, pointDuty, runningOverlay } from './fan-policy';
import { calibrationRows, calibrationTicks, renderCalibration } from './calibration';
import type { Snapshot } from './monitor';
import { curveGeometry, curveGrid } from '../web/src/features/nas/fan/curve-geometry';
import type { DraftEditor } from './draft';
import { parseCurve, curveText, validCurve, curveAt, rpmAt, type CurvePoint } from '../web/src/core/curve';

/** Keep independent curve drafts and preserve unrelated upstream profile fields. */
export function mountCurveEditor(changed: () => void): DraftEditor & { live(value: Snapshot | null): void } {
    const source = document.getElementById('profile-json') as HTMLTextAreaElement;
    const select = document.getElementById('curve-key') as HTMLSelectElement;
    const calibrationFan = document.getElementById('calibration-fan') as HTMLSelectElement;
    const rows = document.getElementById('curve-points')!;
    const chart = document.getElementById('curve-chart')!;
    const note = document.getElementById('curve-message')!;
    const calibration = document.getElementById('curve-calibration')!;
    const legend = document.createElement('p');
    legend.className = 'unc-muted';
    legend.textContent =
        'Dashed: requested curve · Solid: minimum-adjusted target. Fan stop, start boost, ramping, schedules and safety can change actual duty.';
    chart.after(legend);
    const fallbackNote = document.createElement('p');
    fallbackNote.className = 'tn-custom-missing-summary';
    legend.after(fallbackNote);
    let snapshot: Snapshot | null = null;
    const liveNote = document.createElement('p');
    liveNote.className = 'unc-muted';
    liveNote.setAttribute('aria-live', 'polite');
    chart.before(liveNote);
    const pointNote = document.createElement('p');
    pointNote.className = 'tn-curve-point-readout';
    pointNote.setAttribute('aria-live', 'polite');
    chart.after(pointNote);
    const pointPicker = document.createElement('div');
    pointPicker.className = 'tn-point-picker';
    pointPicker.setAttribute('role', 'group');
    pointPicker.setAttribute('aria-label', 'Select a curve point');
    pointNote.after(pointPicker);
    let activePoint: number | null = null;
    let cancelDrag: (() => void) | null = null;
    window.addEventListener('blur', () => cancelDrag?.());
    const describePoint = () => {
        if (activePoint !== null && activePoint >= points.length) activePoint = null;
        pointPicker.querySelectorAll('button').forEach((button, i) => button.setAttribute('aria-pressed', String(i === activePoint)));
        chart.querySelectorAll('[data-point]').forEach((point, i) => point.classList.toggle('is-selected', i === activePoint));
        const p = activePoint === null ? null : points[activePoint];
        pointNote.textContent = p
            ? `Point ${activePoint! + 1} · ${p.temp} °C · ${p.pct}% requested`
            : 'Focus or touch a point to inspect it; numeric fields below remain available.';
    };
    let points: CurvePoint[] = [];
    let loaded = '';
    let dirty = false;
    let selectedKey = select.value;
    const drafts = new Map<string, CurvePoint[]>();
    const edit = () => {
        dirty = true;
        drafts.set(selectedKey, points);
        changed();
    };
    const read = () => {
        const profile = JSON.parse(source.value);
        if (!profile || typeof profile.fan !== 'object' || Array.isArray(profile.fan) || !profile.fan) throw new Error('Load a profile first.');
        return profile;
    };
    const draw = () => {
        chart.replaceChildren();
        describePoint();
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const channel = select.value === 'cpu_curve' ? 'fan1' : select.value === 'case_curve' ? 'fan3' : select.value.split('.')[1];
        const measured = calibrationRows(snapshot, channel);
        const ticks = calibrationTicks(measured);
        const g = curveGeometry(0, 120, chart.clientWidth || 440, ticks.length > 0);
        const draft = fanDraft();
        const limits = fanLimits(draft, channel || 'fan3');
        fallbackNote.textContent = '';
        const minimum = limits.minimum ?? 0;
        calibrationFan.value = select.value;
        renderCalibration(calibration, measured, minimum, select.selectedOptions[0]?.textContent || 'Fan');
        const { W, H, L, R, T, B, x, y } = g;
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        svg.classList.add('unc-chart');
        svg.setAttribute('role', 'group');
        svg.setAttribute('aria-label', 'Fan curve: drag points or use arrow keys');
        let markup = curveGrid(g, 20);
        if (ticks.length) {
            markup += `<text class="axis rpm-axis" x="${W - R + 6}" y="${T - 12}">RPM</text>`;
            for (const tick of ticks)
                markup += `<line class="tick" x1="${W - R}" x2="${W - R + 4}" y1="${y(tick.pct)}" y2="${y(tick.pct)}"/><text class="axis rpm-axis" x="${W - R + 6}" y="${y(tick.pct) + 4}">${tick.rpm}</text>`;
        }
        rows.querySelectorAll<HTMLOutputElement>('[data-rpm-point]').forEach(output => {
            const point = points[Number(output.dataset.rpmPoint)];
            const duty = point ? pointDuty(point.pct, limits) : null;
            const expected = duty === null ? null : rpmAt(measured, duty);
            output.textContent =
                duty === null
                    ? 'Check minimum and duty values'
                    : `${point!.pct}% requested → ${duty}% target · ${duty === 0 ? 'stop requested' : expected === null ? 'RPM not measured' : `≈ ${expected} rpm`}${point!.pct < duty ? ' · raised to minimum' : ''}`;
        });
        if (validCurve(points)) {
            const role = channel === 'fan1' ? 'cpu' : 'case';
            const spec = draft[`fan.${channel}.input`] ?? draft[`${role}_input`] ?? '';
            const missing = missingSourceView(spec, role, channel || 'fan3', draft, sampledInputs());
            const fallback = missing?.source;
            const target = fallback
                ? fallback.idle
                    ? pointDuty(points[0]!.pct, limits)
                    : fallback.value !== null
                      ? pointDuty(curveAt(points, fallback.value), limits)
                      : null
                : null;
            if (missing)
                fallbackNote.textContent = `${missing.label} · ${target === null ? 'target unavailable' : `${target}% conditional target (amber dashed line)`}. Before CPU safeguard, safety and runtime modifiers; this is not a detected failure.`;
            if (target !== null)
                markup += `<line class="tn-custom-missing-target" stroke="#d99c30" stroke-dasharray="6 4" x1="${L}" x2="${W - R}" y1="${y(target)}" y2="${y(target)}"/>`;
            const profile = read();
            const floor = minimum;
            const effective = runningOverlay(points, limits);
            markup += `<rect class="minband" x="${L}" y="${y(floor)}" width="${W - L - R}" height="${H - B - y(floor)}"/><line class="minline" x1="${L}" x2="${W - R}" y1="${y(floor)}" y2="${y(floor)}"/>`;
            markup += `<polyline class="tn-requested-curve" points="${points.map(p => `${x(p.temp)},${y(p.pct)}`).join(' ')}"/>`;
            markup += `<polyline class="curve" points="${effective.map(p => `${x(p.temp)},${y(p.pct)}`).join(' ')}"/>`;
            markup += points
                .map(
                    (p, i) =>
                        `<circle class="point" data-point="${i}" cx="${x(p.temp)}" cy="${y(p.pct)}" r="6" tabindex="0" role="slider" aria-label="Curve point ${i + 1}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.pct}" aria-valuetext="${p.temp} degrees Celsius, ${p.pct} percent"/>`
                )
                .join('');
            const crit = Number(profile.fan[select.value.startsWith('cpu') ? 'cpu_crit' : 'disk_crit']);
            if (crit > 0 && crit <= 120) markup += `<line class="crit" x1="${x(crit)}" x2="${x(crit)}" y1="${T}" y2="${H - B}"/>`;
        }

        const fan = snapshot?.fans.find(f => f.channel === channel);
        const rpm = fan && Number.isFinite(fan.rpm) && fan.rpm >= 0 ? fan.rpm : null;
        const firmware = channel ? snapshot?.control?.firmware_curve[channel] : undefined;
        const duty = channel ? snapshot?.control?.duty_percent?.[channel] : undefined;
        const daemon = snapshot?.sources?.inventory?.state === 'fresh' ? snapshot.inventory?.daemon : null;
        const temp = channel === 'fan1' ? daemon?.cpu_temp : channel === 'fan3' ? daemon?.case_temp : null;
        liveNote.textContent =
            rpm == null
                ? 'Live fan readings unavailable.'
                : `Live · ${rpm} rpm · ${firmware === true ? 'Firmware control' : duty != null ? duty + '% measured duty' : 'Duty unavailable'} · saved control settings`;
        if (rpm != null) {
            markup += `<text class="axis" x="${L}" y="14">${rpm} rpm · live</text>`;
            if (typeof temp === 'number' && Number.isFinite(temp)) {
                markup += `<line class="now" x1="${x(temp)}" x2="${x(temp)}" y1="${T}" y2="${H - B}"/>`;
                if (typeof duty === 'number' && Number.isFinite(duty) && duty >= 0 && duty <= 100 && firmware === false)
                    markup += `<circle class="now-dot" cx="${x(temp)}" cy="${y(duty)}" r="4"/>`;
            }
        }
        svg.innerHTML = markup;
        chart.append(svg);
        describePoint();
        const move = (i: number, temp: number, pct: number) => {
            const p = points[i]!;
            p.temp = Math.max((points[i - 1]?.temp ?? -1) + 1, Math.min((points[i + 1]?.temp ?? 121) - 1, Math.round(temp)));
            p.pct = Math.max(0, Math.min(100, Math.round(pct)));
            edit();
            render();
        };
        for (const point of svg.querySelectorAll<SVGCircleElement>('[data-point]')) {
            const i = Number(point.dataset.point);
            point.onfocus = () => {
                activePoint = i;
                describePoint();
            };
            point.onpointerenter = () => {
                activePoint = i;
                describePoint();
            };
            point.onkeydown = event => {
                const p = points[i]!;
                if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                event.preventDefault();
                move(
                    i,
                    p.temp + (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0),
                    p.pct + (event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0)
                );
                chart.querySelector<SVGCircleElement>(`[data-point="${i}"]`)?.focus();
            };
            point.onpointerdown = event => {
                if (cancelDrag) return;
                activePoint = i;
                describePoint();
                event.preventDefault();
                const rect = svg.getBoundingClientRect();
                if (!rect.width || !rect.height) return;
                const pointerId = event.pointerId,
                    startX = event.clientX,
                    startY = event.clientY;
                let dragging = false;
                const drag = (event: PointerEvent) => {
                    if (event.pointerId !== pointerId) return;
                    if (!dragging && Math.hypot(event.clientX - startX, event.clientY - startY) < 6) return;
                    dragging = true;
                    move(
                        i,
                        ((((event.clientX - rect.left) * W) / rect.width - L) / (W - L - R)) * 120,
                        (1 - (((event.clientY - rect.top) * H) / rect.height - T) / (H - T - B)) * 100
                    );
                };
                const done = (event?: PointerEvent) => {
                    if (event && event.pointerId !== pointerId) return;
                    cancelDrag = null;
                    window.removeEventListener('pointermove', drag);
                    window.removeEventListener('pointerup', done);
                    window.removeEventListener('pointercancel', done);
                };
                cancelDrag = done;
                window.addEventListener('pointermove', drag);
                window.addEventListener('pointerup', done);
                window.addEventListener('pointercancel', done);
            };
        }
    };
    const render = () => {
        rows.replaceChildren();
        pointPicker.replaceChildren();
        points.forEach((point, i) => {
            const pick = document.createElement('button');
            pick.type = 'button';
            pick.textContent = String(i + 1);
            pick.setAttribute('aria-label', `Select curve point ${i + 1}`);
            pick.onclick = () => {
                cancelDrag?.();
                activePoint = i;
                describePoint();
            };
            pointPicker.append(pick);
            const row = document.createElement('div');
            const number = document.createElement('strong');
            number.textContent = `Point ${i + 1}`;
            row.append(number);
            for (const field of ['temp', 'pct'] as const) {
                const label = document.createElement('label');
                label.textContent = field === 'temp' ? 'Temperature °C ' : 'Duty % ';
                const input = document.createElement('input');
                input.type = 'number';
                input.min = '0';
                input.max = field === 'temp' ? '120' : '100';
                input.step = '1';
                input.value = String(point[field]);
                input.setAttribute('aria-label', `Point ${i + 1} ${field === 'temp' ? 'temperature °C' : 'duty %'}`);
                input.oninput = () => {
                    edit();
                    point[field] = input.value === '' ? NaN : Number(input.value);
                    draw();
                };
                label.append(input);
                row.append(label);
            }
            const estimate = document.createElement('output');
            estimate.dataset.rpmPoint = String(i);
            estimate.className = 'unc-rpm';
            row.append(estimate);
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = 'Remove point';
            remove.disabled = points.length <= 2;
            remove.onclick = () => {
                cancelDrag?.();
                activePoint = null;
                edit();
                points.splice(i, 1);
                render();
            };
            row.append(remove);
            rows.append(row);
        });
        draw();
    };
    if (typeof ResizeObserver !== 'undefined') {
        let width = 0;
        new ResizeObserver(() => {
            if (chart.clientWidth !== width) {
                width = chart.clientWidth;
                if (loaded && width > 0) draw();
            }
        }).observe(chart);
        let calibrationWidth = 0;
        new ResizeObserver(() => {
            if (calibration.clientWidth !== calibrationWidth) {
                calibrationWidth = calibration.clientWidth;
                if (loaded && calibrationWidth > 0) draw();
            }
        }).observe(calibration);
    }
    const attempt = (fn: () => void) => {
        try {
            fn();
        } catch (error) {
            note.textContent = error instanceof Error ? error.message : 'Invalid curve';
        }
    };
    const load = () => {
        cancelDrag?.();
        activePoint = null;
        loaded = '';
        dirty = false;
        drafts.clear();
        points = [];
        rows.replaceChildren();
        chart.replaceChildren();
        const profile = read();
        const key = select.value;
        const keys = [...new Set(['cpu_curve', 'case_curve', ...Object.keys(profile.fan).filter(k => /^fan\.[^.]+\.curve$/.test(k))])];
        select.replaceChildren(
            ...keys.map(
                k =>
                    new Option(
                        k === 'cpu_curve'
                            ? 'CPU fan'
                            : k === 'case_curve'
                              ? 'Case fan'
                              : k === 'fan.fan1.curve'
                                ? 'CPU fan (fan1)'
                                : k === 'fan.fan3.curve'
                                  ? 'Case fan (fan3)'
                                  : 'Fan ' + k.split('.')[1],
                        k
                    )
            )
        );
        calibrationFan.replaceChildren(...Array.from(select.options, option => new Option(option.text, option.value)));
        select.value = keys.includes(key) ? key : keys[0]!;
        const text = profile.fan[select.value];
        selectedKey = select.value;
        points = typeof text === 'string' && text ? parseCurve(text) : [];
        loaded = source.value;
        render();
        note.textContent = points.length
            ? 'Drag points or use arrow keys, then preview and apply to save.'
            : 'No explicit curve saved. Live readings remain available. Add at least two points to draft a custom curve.';
        dirty = false;
    };
    document.getElementById('curve-load')!.onclick = () => attempt(load);
    select.onchange = () =>
        attempt(() => {
            cancelDrag?.();
            activePoint = null;
            const key = select.value;
            if (loaded !== source.value) {
                select.value = selectedKey;
                throw new Error('The profile changed. Reload before switching curves.');
            }
            const text = read().fan[key];
            selectedKey = key;
            points = drafts.get(key) ?? (typeof text === 'string' && text ? parseCurve(text) : []);
            render();
        });
    calibrationFan.onchange = () => {
        select.value = calibrationFan.value;
        select.dispatchEvent(new Event('change'));
        calibrationFan.value = select.value;
    };
    document.getElementById('curve-add')!.onclick = () =>
        attempt(() => {
            cancelDrag?.();
            activePoint = null;
            if (points.length >= 8) throw new Error('Upstream profiles support at most eight points.');
            edit();
            points.push({ temp: Math.min(120, (points.at(-1)?.temp ?? 30) + 10), pct: points.at(-1)?.pct ?? 100 });
            render();
        });
    const patch = (): Record<string, string> => {
        if (!dirty) return {};
        if (!loaded || loaded !== source.value) throw new Error('The profile changed. Load its curve again before editing.');
        const result: Record<string, string> = {};
        for (const [key, curve] of drafts) {
            if (curve.length > 8 || !validCurve(curve)) throw new Error('Use 2–8 integer points, rising temperatures 0–120 °C and duty 0–100%.');
            result[key] = curveText(curve);
            if (['cpu_curve', 'case_curve'].includes(key)) result.mode = 'custom';
        }
        return result;
    };
    document.getElementById('curve-use')!.onclick = () =>
        attempt(() => {
            if (!loaded || loaded !== source.value) throw new Error('The profile changed. Load its curve again before editing.');
            const profile = read();
            profile.fan = { ...profile.fan, ...patch() };
            source.value = JSON.stringify(profile, null, 2);
            loaded = source.value;
            dirty = false;
            drafts.clear();
            changed();
            note.textContent = 'Curve draft updated. Preview and apply to save.';
        });
    document.addEventListener('input', event => {
        if ((event.target as HTMLElement)?.matches('[data-fan-key]')) draw();
    });
    document.addEventListener('change', event => {
        if ((event.target as HTMLElement)?.matches('[data-fan-key]')) draw();
    });
    document.addEventListener('fan-input-samples', draw);
    document.addEventListener('fan-customize', event => {
        const preset = (event as CustomEvent<[string, string]>).detail;
        drafts.set('cpu_curve', parseCurve(preset[0]));
        drafts.set('case_curve', parseCurve(preset[1]));
        points = drafts.get(selectedKey) ?? points;
        dirty = true;
        render();
        changed();
    });
    return {
        patch,
        load,
        dirty: () => dirty,
        live: value => {
            snapshot = value;
            draw();
        }
    };
}
