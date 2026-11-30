import type { FanInputsResponse } from '../web/src/core/contract-fan-inputs';
import { specDisks, specParts } from '../web/src/features/nas/fan/input-spec';

export type SourceSample = { name: string; value: number | null };
export type SourceView = { samples: SourceSample[]; value: number | null; partial: boolean; idle?: boolean };
const temperature = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= -40 && value <= 150 ? value : null);

/** Visualize only sampled read-only inputs; never execute scripts or simulate missing-input policy. */
export function sourceView(spec: string, role: string, draft: Record<string, string>, report: FanInputsResponse | null, depth = 0): SourceView {
    const unavailable = { samples: [{ name: spec || 'Automatic', value: null }], value: null, partial: true };
    if (!report || depth > 2 || spec.length > 4096) return unavailable;
    if (!spec || spec === 'auto') {
        if (role === 'cpu') return sourceView('cpu', role, draft, report, depth + 1);
        const offset = Number(draft.nvme_offset ?? 15);
        if (!Number.isInteger(offset) || offset < 0 || offset > 40) return unavailable;
        const ignored = new Set((draft.ignore_drives || '').split(',').map(name => name.trim()));
        const samples = report.disks
            .filter(d => !ignored.has(d.name))
            .map(d => {
                const raw = d.standby ? null : temperature(d.temp);
                return { name: d.nvme ? `${d.name} · NVMe minus ${offset} °C` : d.name, value: raw === null ? null : raw - (d.nvme ? offset : 0) };
            });
        const values = samples.flatMap(sample => (sample.value === null ? [] : [sample.value]));
        return {
            samples: samples.length ? samples : unavailable.samples,
            value: values.length ? Math.max(...values) : null,
            idle: !values.length,
            partial: !values.length || samples.some(sample => sample.value === null)
        };
    }
    if (spec.startsWith('max:')) {
        const parts = specParts(spec);
        if (!parts.length || parts.length > 16) return unavailable;
        const children = parts.map(part => sourceView(part, role, draft, report, depth + 1));
        const samples = children.flatMap(child => child.samples);
        const values = samples.flatMap(s => (s.value === null ? [] : [s.value]));
        return { samples, value: values.length ? Math.max(...values) : null, partial: children.some(child => child.partial) };
    }
    if (/^(disk_max|disk_avg)(:|$)/.test(spec) || spec === 'nvme') {
        const selected = specDisks(spec);
        const ignored = new Set((draft.ignore_drives || '').split(',').map(name => name.trim()));
        // The daemon includes NVMe in disk_max/disk_avg only when explicitly named.
        const disks = report.disks.filter(d => !ignored.has(d.name) && (spec === 'nvme' ? d.nvme : selected.length ? selected.includes(d.name) : !d.nvme));
        const samples = disks.map(d => ({ name: d.name, value: d.standby ? null : temperature(d.temp) }));
        for (const name of selected) if (!ignored.has(name) && !disks.some(d => d.name === name)) samples.push({ name, value: null });
        const values = samples.flatMap(s => (s.value === null ? [] : [s.value]));
        const value = values.length ? (spec.startsWith('disk_avg') ? values.reduce((a, b) => a + b, 0) / values.length : Math.max(...values)) : null;
        // Keep the aggregate a single operand when nested inside max:.
        return { samples: [{ name: spec, value }], value, partial: !values.length || samples.some(s => s.value === null) };
    }
    const option = report.options.find(o => o.spec === spec);
    const value = spec.startsWith('script:') || !option?.usable ? null : temperature(option.reading);
    return { samples: [{ name: option?.label || spec, value }], value, partial: value === null };
}

/** Conditional preview only: no claim that a sampled or untested source has failed. */
export function missingSourceView(
    spec: string,
    role: string,
    channel: string,
    draft: Record<string, string>,
    report: FanInputsResponse | null
): { source: SourceView | null; label: string } | null {
    if (!spec || spec === 'auto') return null;
    const policy = draft[`fan.${channel}.on_missing`] || draft[`${role}_on_missing`] || 'fallback';
    if (policy === 'curve_low') return { source: { samples: [], value: null, partial: false, idle: true }, label: 'If this source fails: lowest curve point' };
    if (!['fallback', 'hold'].includes(policy)) return { source: null, label: 'Check missing-source policy' };
    const source = sourceView('auto', role, draft, report);
    return {
        source,
        label:
            policy === 'hold'
                ? 'If this source fails: hold the last target; without history, use automatic fallback (shown). Historical target is not available to this preview'
                : 'If this source fails: use automatic fallback'
    };
}
