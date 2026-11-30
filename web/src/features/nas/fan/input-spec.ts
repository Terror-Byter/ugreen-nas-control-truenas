// Shared sensor expression construction for both platform UIs.
export const specMode = (spec: string): string => {
    if (spec === '') return 'auto';
    if (spec.startsWith('disk_max')) return 'disk_max';
    if (spec.startsWith('disk_avg')) return 'disk_avg';
    return spec.startsWith('max:') ? 'max' : spec;
};

export const specDisks = (spec: string): string[] =>
    specMode(spec).startsWith('disk_') && spec.includes(':') ? spec.slice(spec.indexOf(':') + 1).split('+') : [];

export const specParts = (spec: string): string[] => (spec.startsWith('max:') ? spec.slice(4).split('|') : []);

export const buildSpec = (mode: string, disks: string[], parts: string[]): string => {
    if (mode.startsWith('disk_')) return disks.length ? `${mode}:${disks.join('+')}` : mode;
    return mode === 'max' ? `max:${parts.join('|')}` : mode;
};
