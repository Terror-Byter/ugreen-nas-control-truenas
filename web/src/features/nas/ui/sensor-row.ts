import { escapeHtml } from '../../../core/html';
import { glyph } from './components';

// Only the numeric reading, never its adjacent warning, status or explanatory label.
export const temperatureText = (text: string): string =>
    escapeHtml(text).replace(/[+-]?\d+(?:\.\d+)? °[CF]/g, reading => `<span class="unc-temperature-value">${reading}</span>`);

export const tempBadge = ({ text, level = '' }: { text: string; level?: string }): string =>
    `<b class="unc-t${level ? ` ${level}` : ''}${/^[+-]?\d+(?:\.\d+)? °[CF](?: \([+-]?\d+(?:\.\d+)? °[CF]\))?$/.test(text) ? ' unc-temperature-value' : ''}">${escapeHtml(text)}</b>`;

// A label (with icon, sub text) and a value. cls: is-stack (label over value), is-row (label left, value right),
// is-lg (big figure), is-end (right aligned). value is html; text and level make a tempBadge. after: html behind the value.
export const statChip = ({
    ico = '',
    label = '',
    sub = '',
    value = '',
    text = '',
    level = '',
    hint = '',
    cls = '',
    after = ''
}: {
    ico?: string;
    label?: string;
    sub?: string;
    value?: string;
    text?: string;
    level?: string;
    hint?: string;
    cls?: string;
    after?: string;
}): string => `
    <span class="unc-stat${cls ? ` ${cls}` : ''}"${hint ? ` title="${escapeHtml(hint)}"` : ''}>${label || ico ? `<small class="unc-muted">${ico ? glyph(ico) : ''}${escapeHtml(label)}${sub ? ` <em>${escapeHtml(sub)}</em>` : ''}</small>` : ''}${text ? tempBadge({ text, level }) : value}${after}</span>`;

export interface SensorVal {
    label: string;
    text: string;
    level: string;
}

export function sensorRow({
    ico,
    name,
    src = '',
    badges = [],
    vals,
    title = ''
}: {
    ico: string;
    name: string;
    src?: string;
    badges?: string[];
    vals: SensorVal[];
    title?: string;
}): string {
    return `
        <div class="unc-sn-row ${vals.length > 1 ? 'multi' : ''}"${title ? ` title="${escapeHtml(title)}"` : ''}>
            ${glyph(ico, 'lg')}
            <span class="unc-sn-name"><strong>${escapeHtml(name)}</strong>${src ? `<small class="unc-muted">${escapeHtml(src)}</small>` : ''}</span>
            <span class="unc-sn-badges">${badges.join('')}</span>
            <span class="unc-sn-vals">${vals.map(v => statChip({ label: v.label, text: v.text, level: v.level, cls: 'is-stack is-end' })).join('')}</span>
        </div>`;
}
