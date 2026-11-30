import { effectivePoints, type CurvePoint } from '../web/src/core/curve';

// Mirrored from the native daemon; the parity test compares these with config.go.
export const fanPresets: Record<string, [string, string]> = {
    quiet: ['50:15,65:25,75:45,85:80,92:100', '35:20,40:25,45:40,50:70,55:100'],
    standard: ['45:25,60:35,70:55,80:80,88:100', '30:25,38:30,44:50,50:80,55:100'],
    performance: ['40:35,55:50,65:70,75:90,85:100', '30:35,36:45,42:65,48:90,52:100']
};

/** Read only explicit saved settings or edited controls, never generated form defaults. */
export function fanDraft(): Record<string, string> {
    let values: Record<string, string> = {};
    try {
        values = JSON.parse((document.getElementById('profile-json') as HTMLTextAreaElement).value).fan || {};
    } catch {
        /* Not loaded. */
    }
    const draft = { ...values };
    document.querySelectorAll<HTMLInputElement>('[data-fan-key]').forEach(field => {
        const key = field.dataset.fanKey!;
        if (field.dataset.edited === 'true') draft[key] = field.type === 'checkbox' ? (field.checked ? '1' : '0') : field.value;
    });
    return draft;
}
export function fanLimits(values: Record<string, string>, channel: string) {
    const role = channel === 'fan1' ? 'cpu' : 'case';
    const global = Number(values.min_pct ?? 25);
    const running = Number(values[`fan.${channel}.min_run`] ?? values[`${role}_min_run`] ?? global);
    const valid = Number.isInteger(global) && global >= 10 && global <= 60 && Number.isInteger(running) && running >= 10 && running <= 100;
    return { minimum: valid ? Math.max(global, running) : null, allowOff: (values[`fan.${channel}.allow_off`] ?? values[`${role}_allow_off`]) === '1' };
}
export function pointDuty(pct: number, limits: ReturnType<typeof fanLimits>): number | null {
    if (!Number.isFinite(pct) || pct < 0 || pct > 100 || limits.minimum === null) return null;
    return pct === 0 && limits.allowOff ? 0 : Math.max(pct, limits.minimum);
}
export function runningOverlay(points: CurvePoint[], limits: ReturnType<typeof fanLimits>): CurvePoint[] {
    if (limits.minimum === null) return [];
    // Preserve the zero/positive discontinuity: draw a vertical transition at a zero endpoint.
    const raised = effectivePoints(points, 0, 120, limits.minimum);
    if (!limits.allowOff) return raised;
    return raised.flatMap((point, i) => {
        const raw = points.find(p => p.temp === point.temp) ?? (point.temp === 0 ? points[0] : point.temp === 120 ? points.at(-1) : undefined);
        if (raw?.pct !== 0) return [point];
        const before = points.filter(p => p.temp < point.temp).at(-1);
        const after = points.find(p => p.temp > point.temp);
        return [...(i > 0 && before && before.pct > 0 ? [point] : []), { ...point, pct: 0 }, ...(after && after.pct > 0 ? [point] : [])];
    });
}
