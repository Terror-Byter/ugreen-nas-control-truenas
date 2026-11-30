import { sampledInputs } from './sensor-picker';
import { sourceView, missingSourceView } from './preset-telemetry';
import { escapeHtml } from '../web/src/core/html';
import { fanDraft, fanLimits, fanPresets, pointDuty, runningOverlay } from './fan-policy';
import { parseCurve, rpmAt, curveAt, validCurve } from '../web/src/core/curve';
import { curveGeometry, curveGrid } from '../web/src/features/nas/fan/curve-geometry';
import { calibrationRows } from './calibration';
import { t } from '../web/src/features/nas/text';
import type { Snapshot } from './monitor';

export function mountPresetPages() {
    const host = document.createElement('section');
    host.id = 'fan-preset-page';
    host.className = 'unc-card';
    document.getElementById('fan-flow')!.before(host);
    let snapshot: Snapshot | null = null;
    let html = '';
    const refresh = () => {
        const draft = fanDraft();
        const mode = draft.mode || 'standard';
        host.hidden = mode === 'custom';
        if (host.hidden) return;
        const preset = fanPresets[mode];
        const heading = mode === 'bios' ? t('mode.bios') : mode === 'full' ? t('mode.full') : preset ? t(`mode.${mode}` as 'mode.quiet') : 'Unknown mode';
        // Strings in the markup are translations, constants, or validated numbers only.
        let body = `<h3>${heading}</h3>`;
        if (!preset) {
            body += `<p>${mode === 'bios' ? t('mode.hint_bios') : mode === 'full' ? t('mode.note_full') : 'Choose a supported fan mode.'}</p>`;
        } else {
            body +=
                '<p>Read-only preset curves. Preview and apply to save this mode. Customize copies both curves into your custom draft; advanced fan settings remain intact.</p><div class="tn-preset-curves">';
            for (const [i, channel] of ['fan1', 'fan3'].entries()) {
                const override = draft[`fan.${channel}.curve`];
                const points = parseCurve(override || preset[i]!);
                const role = i === 0 ? 'cpu' : 'case';
                const spec = draft[`fan.${channel}.input`] ?? draft[`${role}_input`] ?? '';
                const sources = sourceView(spec, role, draft, sampledInputs());
                const tachFresh = snapshot?.sources?.tach?.state === 'fresh';
                const fan = tachFresh ? snapshot?.fans.find(f => f.channel === channel) : undefined;
                const rpm = fan && Number.isFinite(fan.rpm) && fan.rpm >= 0 ? fan.rpm : null;
                const firmware = tachFresh ? snapshot?.control?.firmware_curve[channel] : undefined;
                const actual = tachFresh ? snapshot?.control?.duty_percent?.[channel] : undefined;
                const duty = typeof actual === 'number' && Number.isFinite(actual) && actual >= 0 && actual <= 100 ? actual : null;
                const limits = fanLimits(draft, channel);
                const measured = calibrationRows(snapshot, channel);
                const geometry = curveGeometry(0, 120, host.querySelector('article')?.clientWidth || 440, false);
                const { x, y, W, H, L, R } = geometry;
                let markers =
                    duty !== null && firmware === false ? `<line class="tn-measured-duty" x1="${L}" x2="${W - R}" y1="${y(duty)}" y2="${y(duty)}"/>` : '';
                const target = validCurve(points)
                    ? sources.idle
                        ? pointDuty(points[0]!.pct, limits)
                        : sources.value !== null
                          ? pointDuty(curveAt(points, sources.value), limits)
                          : null
                    : null;
                if (sources.value !== null && sources.value >= 0 && sources.value <= 120 && target !== null)
                    markers += `<circle class="tn-source-target" cx="${x(sources.value)}" cy="${y(target)}" r="5"/>`;
                const missing = missingSourceView(spec, role, channel, draft, sampledInputs());
                const fallbackTarget =
                    missing?.source && validCurve(points)
                        ? missing.source.idle
                            ? pointDuty(points[0]!.pct, limits)
                            : missing.source.value !== null
                              ? pointDuty(curveAt(points, missing.source.value), limits)
                              : null
                        : null;
                if (fallbackTarget !== null)
                    markers += `<line class="tn-missing-target" stroke="#d99c30" stroke-dasharray="6 4" x1="${L}" x2="${W - R}" y1="${y(fallbackTarget)}" y2="${y(fallbackTarget)}"/>`;
                const fallbackText = missing
                    ? `<p class="tn-missing-summary">${escapeHtml(missing.label)} · ${fallbackTarget === null ? 'target unavailable' : `${fallbackTarget}% conditional target (amber dashed line)`}. Before CPU safeguard, safety and runtime modifiers; this is not a detected failure.</p>`
                    : '';
                let mixed = '';
                if (i === 1 && draft.case_follows_cpu === '1') {
                    const cpu = sourceView('cpu', 'cpu', draft, sampledInputs()).value;
                    const cpuRequest = cpu === null ? null : curveAt(parseCurve(preset[0]), cpu);
                    const caseRequest = validCurve(points)
                        ? sources.idle
                            ? points[0]!.pct
                            : sources.value === null
                              ? null
                              : curveAt(points, sources.value)
                        : null;
                    const combined = cpuRequest === null || caseRequest === null ? null : pointDuty(Math.max(cpuRequest, caseRequest), limits);
                    mixed =
                        combined === null
                            ? 'Case follows CPU · comparison unavailable until both sources are sampled.'
                            : `Case follows CPU · case request ${caseRequest}% / CPU safeguard ${cpuRequest}% → ${combined}% combined draft target`;
                    if (combined !== null) markers += `<line class="tn-mixed-target" x1="${L}" x2="${W - R}" y1="${y(combined)}" y2="${y(combined)}"/>`;
                }
                const live =
                    rpm === null
                        ? 'Live RPM unavailable'
                        : `${rpm} rpm · ${firmware === true ? 'Firmware control' : duty === null ? 'Duty unavailable' : `${duty}% measured duty`}`;
                const sourceText = sources.samples
                    .map(
                        sample =>
                            `<span class="tn-source-chip${sample.value !== null && sample.value === sources.value ? ' is-driving' : ''}">${escapeHtml(sample.name)} · ${sample.value === null ? 'unavailable / not sampled' : `${Math.round(sample.value * 10) / 10} °C`}</span>`
                    )
                    .join('');
                const path = runningOverlay(points, limits)
                    .map(p => `${x(p.temp)},${y(p.pct)}`)
                    .join(' ');
                const requested = points.map(p => `${x(p.temp)},${y(p.pct)}`).join(' ');
                body += `<article><h4>${i === 0 ? t('fan.cpu') : t('fan.case_one')}</h4><p class="tn-preset-live">${live} · saved control</p>${override ? '<p>Per-fan curve override</p>' : ''}<div class="tn-source-samples" aria-label="Sampled draft sources">${sourceText}</div><p>${target === null ? 'Draft source target unavailable; saved missing-source rules apply.' : sources.idle ? `No drive readings · lowest curve point → ${target}% draft target; CPU safeguard and safety still apply.` : `Sampled draft: ${Math.round(sources.value! * 10) / 10} °C → ${target}% target`}${sources.partial ? ' · Some sources are unavailable.' : ''}</p><svg class="unc-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${i === 0 ? 'CPU' : 'Case'} preset curve">${curveGrid(geometry, 20)}<polyline class="tn-requested-curve" points="${requested}"/><polyline class="curve" points="${path}"/>${markers}</svg>${fallbackText}<ul>`;
                for (const point of points) {
                    const duty = pointDuty(point.pct, limits);
                    const rpm = duty === null ? null : rpmAt(measured, duty);
                    body += `<li>${point.temp} °C · ${point.pct}% requested → ${duty === null ? 'check minimum' : `${duty}% target`} · ${rpm === null ? 'RPM not measured' : `≈ ${rpm} rpm`}</li>`;
                }
                if (mixed)
                    body += `<li class="tn-mixed-summary">${mixed}. The dot shows this case source alone; the dashed accent line shows the combined target before runtime modifiers.</li>`;
                body += '</ul></article>';
            }
            body +=
                '</div><p>Dashed: preset request · Solid: minimum-adjusted target. Dot: sampled draft source target. Short dotted line: measured duty under saved control. Amber dashed line: conditional missing-source target. Draft samples are not the active daemon decision; schedules, ramping, mixed CPU/case control and safety may change actual behavior.</p><button type="button" id="fan-customize-preset">Customize this curve</button>';
        }
        body += '<p>Draft only · use Preview, review the changes, then Apply.</p>';
        if (body === html) return;
        html = body;
        const restoreFocus = document.activeElement?.id === 'fan-customize-preset';
        host.innerHTML = body;
        if (restoreFocus) host.querySelector<HTMLButtonElement>('#fan-customize-preset')?.focus({ preventScroll: true });
        host.querySelector<HTMLButtonElement>('#fan-customize-preset')?.addEventListener('click', () => {
            if (!preset) return;
            const modeField = document.querySelector<HTMLSelectElement>('[data-fan-key="mode"]')!;
            modeField.value = 'custom';
            modeField.dispatchEvent(new Event('change', { bubbles: true }));
            document.dispatchEvent(new CustomEvent('fan-customize', { detail: preset }));
            document.getElementById('fan-tab-2')!.click();
        });
    };
    if (typeof ResizeObserver !== 'undefined') {
        // Mode changes can replace a short BIOS card with charts at the same
        // width. Observe height as well; unchanged markup stops resize loops.
        new ResizeObserver(refresh).observe(host);
    }
    document.addEventListener('fan-input-samples', refresh);
    return {
        refresh,
        live(value: Snapshot | null) {
            snapshot = value;
            refresh();
        }
    };
}
