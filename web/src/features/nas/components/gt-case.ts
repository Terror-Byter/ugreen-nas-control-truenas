import type { Dimm, Hardware, HostOS, Nvme } from '../../../core/contract';
import { degCompact, fmtRam, fmtSize, tempClass, type TempKind } from '../../../core/format';
import { escapeHtml } from '../../../core/html';
import { ssdRoleText } from '../names';
import { t } from '../text';
import { SOCKET, type SocketKind } from './front';

export const goldFingers = (x: number, y: number, w: number, h: number, n: number, notchAt: number | null): string => {
    const step = w / n;
    let out = '';

    for (let i = 0; i < n; i++) {
        if (notchAt != null && i >= notchAt && i < notchAt + 2) continue;
        out += `<rect x="${(x + i * step).toFixed(2)}" y="${y}" width="${(step * 0.62).toFixed(2)}" height="${h}" fill="#d9b44a"/>`;
    }
    return out;
};

const TEMP_COLOURS: Record<string, string> = { ok: '#22c55e', warm: '#f59e0b', hot: '#ef4444' };
const tempColour = (temp: number | null, kind: TempKind): string => TEMP_COLOURS[tempClass(temp, kind)] || '#8b96a3';

export function nvmeModule(L: number, H: number, ssd: Nvme, mirror = false): string {
    const name = String(ssd.model || ssd.id)
        .replace(/ SSD/, '')
        .replace(/\s+/g, ' ')
        .trim();
    const size = fmtSize(ssd.size_bytes);
    const fs = Math.min(H * 0.2, (L * (mirror ? 0.34 : 0.4)) / (Math.max(name.length, 1) * 0.58)).toFixed(1);
    const mark = ssd.boot
        ? `<rect x="${(L * 0.9 - 14).toFixed(1)}" y="${(H * 0.14).toFixed(1)}" width="14" height="14" rx="4" fill="#f15a2c"/><path d="M${(L * 0.9 - 10.5).toFixed(1)} ${(H * 0.14 + 3.5).toFixed(1)}v4.500a3.500 3.500 0 0 0 7 0V${(H * 0.14 + 3.5).toFixed(1)}" fill="none" stroke="#fff" stroke-width="1.800" stroke-linecap="round"/>`
        : '';

    // mirror: the connector sits on the right (the DXP4800 GT's slots); the drawing is flipped, the text is not.
    const tx = mirror ? L * 0.16 + 2 : L * 0.42;
    const flip = (inner: string): string => (mirror ? `<g transform="translate(${L} 0) scale(-1 1)">${inner}</g>` : inner);

    return `${flip(`<rect width="${L}" height="${H}" rx="3" fill="#17394f" stroke="#2c6a8f" stroke-width="1.200"/>
        ${goldFingers(1, H * 0.12, L * 0.085, H * 0.76, 9, 4)}
        <rect x="${L * 0.095}" y="${H * 0.12}" width="2" height="${H * 0.76}" fill="#0f2535"/>
        <rect x="${L * 0.14}" y="${H * 0.26}" width="${L * 0.12}" height="${H * 0.48}" rx="1.500" fill="#2a2f36" stroke="#4a5460" stroke-width=".8"/>
        <rect x="${L * 0.28}" y="${H * 0.12}" width="${L * 0.11}" height="${H * 0.76}" rx="1.500" fill="#20252b" stroke="#3a424c" stroke-width=".8"/>
        <rect x="${L * 0.4}" y="${H * 0.16}" width="${L * 0.44}" height="${H * 0.68}" rx="2" fill="#f1f3f5"/>
        <circle cx="${L - 5}" cy="${H / 2}" r="${H * 0.17}" fill="#0b0d0f" stroke="#c9ced4" stroke-width="1.600"/>${mark}`)}
        <text x="${tx}" y="${H * 0.42}" fill="#14181d" font-size="${fs}" font-weight="800">${escapeHtml(name)}</text>
        <text x="${tx}" y="${H * 0.68}" fill="#4a5460" font-size="${(H * 0.15).toFixed(1)}">${escapeHtml(size)}</text>`;
}

export function ramModule(L: number, H: number, mod: Dimm, connectorTop = false): string {
    const speed = mod.configured_mt || mod.speed_mt;

    return `<rect width="${L}" height="${H}" rx="3" fill="#1f6a43" stroke="#2f9a63" stroke-width="1.200"/>
        ${goldFingers(1, H * (connectorTop ? 0.02 : 0.86), L - 2, H * 0.12, 64, 26)}
        <circle cx="0" cy="${H * 0.42}" r="${H * 0.1}" fill="#0b0d0f"/><circle cx="${L}" cy="${H * 0.42}" r="${H * 0.1}" fill="#0b0d0f"/>
        ${[0, 1, 2, 3].map(i => `<rect x="${L * 0.06 + i * L * 0.225}" y="${H * 0.12}" width="${L * 0.17}" height="${H * 0.46}" rx="1.500" fill="#14171a" stroke="#2b3036" stroke-width=".8"/>`).join('')}
        <rect x="${L * 0.2}" y="${H * 0.3}" width="${L * 0.6}" height="${H * 0.3}" rx="2" fill="#f1f3f5"/>
        <text x="${L * 0.22}" y="${H * 0.43}" fill="#14181d" font-size="${Math.max(8, H * 0.15).toFixed(1)}" font-weight="800">${escapeHtml(`${fmtRam(mod.size_mb)} ${mod.type}${speed ? ` · ${speed}` : ''}`)}</text>
        <text x="${L * 0.22}" y="${H * 0.55}" fill="#4a5460" font-size="${Math.max(6, H * 0.11).toFixed(1)}">${escapeHtml(mod.manufacturer || '')}</text>`;
}

export const place = (x: number, y: number, L: number, upright: boolean, inner: string): string =>
    upright ? `<g transform="translate(${x} ${y + L}) rotate(-90)">${inner}</g>` : `<g transform="translate(${x} ${y})">${inner}</g>`;

export const tempBadge6800 = (x: number, y: number, temp: number | null, kind: TempKind = 'nvme'): string =>
    temp == null
        ? ''
        : `<rect class="unc-temperature-chip" x="${x}" y="${y}" width="46" height="16" rx="8" fill="${tempColour(temp, kind)}"/><text class="unc-temperature-value" x="${x + 23}" y="${y + 11.5}" fill="#0b0e12" font-size="10.5" font-weight="800" text-anchor="middle">${degCompact(temp)}</text>`;
export const boardText = (x: number, y: number, text: string): string =>
    `<text x="${x}" y="${y}" style="fill:var(--bd-text)" font-size="11.5">${escapeHtml(text)}</text>`;

const OS_MARKS: Readonly<Record<string, string>> = {
    ugos: 'UGREEN',
    'ugos pro': 'UGREEN',
    unraid: 'UNRAID',
    truenas: 'TRUENAS',
    linuxmint: 'LINUX MINT'
};

export function internalOSMark(os?: HostOS): string {
    const name = typeof os === 'string' ? os.trim().replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '') : '';
    const key = name.toLowerCase();
    const label = Object.hasOwn(OS_MARKS, key) ? OS_MARKS[key]! : name ? name.toUpperCase() : 'UGREEN';
    const chars = Array.from(label);
    const mark = chars.length > 24 ? chars.slice(0, 23).join('') + '…' : label;
    const color = mark === 'UGREEN' ? '--bd-ink' : '--bd-text';
    const size = chars.length <= 9 ? 22 : chars.length <= 15 ? 15 : 11;
    return `<text data-host-os="1" x="845" y="232" style="fill:var(${color})" font-size="${size}" font-weight="900" text-anchor="middle" letter-spacing="${chars.length <= 9 ? 2 : 0}"><title>${escapeHtml(label)}</title>${escapeHtml(mark)}</text>`;
}

export function inside4800gtHtml(hw: Hardware, unknownMemory = false, unknownSSD = false): string {
    const ssd = (slot: string): Nvme | undefined => hw.nvme.find(d => d.slot === slot);
    const memory = hw.memory;
    const ox = 270;
    const oy = 40;
    const ram = (x: number, mod: Dimm | undefined, n: number): string => {
        const filled = Boolean(mod?.size_mb);
        const socket = `<rect x="${x}" y="30" width="86" height="292" rx="5" style="fill:var(--bd-sock);stroke:var(--bd-sockedge)" stroke-width="2"/><rect x="${x + 40}" y="298" width="6" height="16" rx="2" style="fill:var(--bd-sock2)"/><rect x="${x - 8}" y="60" width="8" height="30" rx="2" fill="#aeb6bf"/><rect x="${x + 86}" y="60" width="8" height="30" rx="2" fill="#aeb6bf"/>`;
        const body = mod && filled ? place(x + 2, 34, 286, true, ramModule(286, 82, mod)) : '';
        const sub = mod && filled ? `${fmtRam(mod.size_mb)} ${mod.type || ''}`.trim() : unknownMemory && !mod ? '—' : t('case.empty');

        const badge = filled && mod?.temp != null && Number.isFinite(mod.temp)
            ? `<g data-ram-temp="${n}">${tempBadge6800(x + 13, 7, mod.temp, 'other')}</g>`
            : '';
        return `${socket}${body}${badge}${boardText(x, 342, t('case.ram_slot', { n }))}<text x="${x}" y="356" style="fill:var(--bd-text2)" font-size="11">${escapeHtml(sub)}</text>`;
    };
    const m2 = (y: number, drive: Nvme | undefined, n: number): string => {
        const label = t('in.m2', { n });
        const silk = `<text x="160" y="${y - 6}" style="fill:var(--bd-text2)" font-size="10">M.2 NVMe · PCIe Gen3 ×2</text>`;
        const connector = `<rect x="432" y="${y + 14}" width="8" height="38" rx="2" fill="#aeb6bf"/>`;
        if (!drive) {
            return `${silk}${connector}<rect x="160" y="${y}" width="270" height="66" rx="3" fill="none" style="stroke:var(--bd-sockedge)" stroke-width="2" stroke-dasharray="6 5"/>${boardText(24, y + 38, unknownSSD ? label + ' · —' : t('in.slot_empty', { label }))}`;
        }
        const role = drive.boot ? t('nvme.boot') : ssdRoleText(drive.role);
        const roleText = role.length > 21 ? `${role.slice(0, 20)}…` : role;

        const badge = drive.temp == null
            ? `<text x="123" y="${y + 36.5}" style="fill:var(--bd-text2)" font-size="10.5" text-anchor="middle">—</text>`
            : tempBadge6800(100, y + 25, drive.temp);
        return `${silk}${connector}<g transform="translate(160 ${y})">${nvmeModule(270, 66, drive, true)}</g><g data-m2-temp="${n}">${badge}</g>${boardText(24, y + 38, label)}${roleText ? boardText(24, y + 52, roleText) : ''}`;
    };

    return `
        <svg class="unc-board-svg" viewBox="0 0 1000 640" role="img" aria-label="${escapeHtml(t('case.inside'))}">
            <defs>
                <pattern id="unc-ribs" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" style="fill:var(--bd-ribA)"/><rect width="8" height="3.5" style="fill:var(--bd-ribB)"/></pattern>
            </defs>
            <rect x="10" y="10" width="980" height="620" rx="26" style="fill:var(--bd-g2);stroke:var(--bd-edge)" stroke-width="3"/>
            <rect x="60" y="64" width="64" height="20" rx="10" style="fill:var(--bd-sock)"/><rect x="60" y="556" width="64" height="20" rx="10" style="fill:var(--bd-sock)"/>
            <rect x="876" y="64" width="64" height="20" rx="10" style="fill:var(--bd-sock)"/><rect x="876" y="556" width="64" height="20" rx="10" style="fill:var(--bd-sock)"/>
            <text x="30" y="324" style="fill:var(--bd-text2)" font-size="15" font-weight="700" transform="rotate(-90 30 324)" text-anchor="middle">${escapeHtml(t('in.front'))}</text>
            <text x="972" y="324" style="fill:var(--bd-text2)" font-size="15" font-weight="700" transform="rotate(90 972 324)" text-anchor="middle">${escapeHtml(t('case.rear'))}</text>
            <rect x="${ox - 6}" y="${oy - 6}" width="452" height="572" rx="8" style="fill:var(--bd-plate);stroke:var(--bd-edge)" stroke-width="2"/>
            <rect x="${ox}" y="${oy}" width="440" height="560" rx="4" fill="url(#unc-ribs)"/>
            <g transform="translate(${ox} ${oy})">
                <circle cx="418" cy="22" r="8" fill="#b87333"/><circle cx="418" cy="330" r="8" fill="#b87333"/><circle cx="22" cy="14" r="7" style="fill:var(--bd-sock2)"/>
                ${ram(40, memory[0], 1)}
                ${ram(150, memory[1], 2)}
                ${m2(384, ssd('m2-1'), 1)}
                ${m2(476, ssd('m2-2'), 2)}
            </g>
            <rect x="760" y="190" width="170" height="260" rx="8" style="fill:var(--bd-sock);stroke:var(--bd-sockedge)" stroke-width="2"/>
            ${internalOSMark(hw.host_os)}
            <g style="fill:var(--bd-sockedge)"><rect x="780" y="260" width="130" height="6" rx="3"/><rect x="780" y="280" width="110" height="6" rx="3"/><rect x="780" y="300" width="130" height="6" rx="3"/><rect x="800" y="340" width="90" height="90" rx="6"/></g>
        </svg>`;
}

export const REAR_FAN_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" class="ring"/><circle cx="12" cy="12" r="2"/><path d="M12 10c0-4 1-7 4-7 2 0 3 2 2 4l-4 3.5M14 12c4 0 7 1 7 4 0 2-2 3-4 2l-3.5-4M12 14c0 4-1 7-4 7-2 0-3-2-2-4l4-3.5M10 12c-4 0-7-1-7-4 0-2 2-3 4-2l3.5 4"/></svg>';

export const portHtml = (x: number, y: number, kind: SocketKind, label: string, cls = ''): string =>
    `<div class="r-abs r-${cls || kind}" style="left:${x}%;top:${y}%">${SOCKET[kind]}<b>${label}</b></div>`;
export const screwHtml = (x: number, y: number): string => `<i class="r-screw" style="left:${x}%;top:${y}%"></i>`;
export const BRAND_DOTS_SVG =
    '<svg class="r-brand dots" viewBox="0 0 560 130" aria-label="UGREEN"><defs><pattern id="unc-dots" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="2.7"/></pattern></defs><text x="280" y="115" text-anchor="middle" font-family="Helvetica Neue, Arial, sans-serif" font-size="140" font-weight="500" textLength="540" lengthAdjust="spacingAndGlyphs" fill="url(#unc-dots)">UGREEN</text></svg>';

export function rear4800Shell(lanLabels: string[], lan: (n: number, x: number, y: number, label: string) => string, fan: string): string {
    const port = portHtml;
    const screw = screwHtml;

    return `
        <div class="unc-rear6800 unc-rear4800">
            <div class="r-body"></div>
            ${screw(5.1, 5.3)}${screw(94.8, 5.3)}${screw(5.1, 93.3)}${screw(94.8, 93.3)}
            <div class="r-blende">
                <div class="r-fans">${fan}</div>
                <div class="r-mesh"></div>
                ${BRAND_DOTS_SVG}
            </div>
            ${port(16, 87.5, 'hdmi', 'HDMI')}
            ${port(29.1, 87.5, 'usba', 'USB3.2')}
            <div class="r-abs r-usb2" style="left:42.9%;top:83.9%">${SOCKET.usb2}<b>USB2.0</b>${SOCKET.usb2}<b>USB2.0</b></div>
            ${lanLabels.length > 1 ? lan(1, 56.8, 84.6, lanLabels[1] ?? '') : ''}${lan(0, 70.7, 84.6, lanLabels[0] ?? '')}
            ${port(79, 86.5, 'reset', 'RESET')}
            ${port(86.5, 87.1, 'dc', t('case.dc'))}
        </div>`;
}

export const jackHtml = (link: boolean, speed: number, nic = '', activity = 0): string => `
        <svg viewBox="0 0 56 52" class="rj ${link ? 'up' : ''}${activity ? ` act-${activity}` : ''}"${nic ? ` data-nic="${escapeHtml(nic)}"` : ''}>
            <rect x="2" y="2" width="52" height="48" rx="3" class="shell"/>
            <rect x="9" y="14" width="38" height="28" rx="2" class="tongue"/>
            <path d="M14 14v8M20 14v8M26 14v8M32 14v8M38 14v8M44 14v8" class="pins"/>
            <rect x="6" y="5" width="10" height="5" rx="1" class="led link"/>
            <rect x="40" y="5" width="10" height="5" rx="1" class="led act ${speed >= 10000 ? 'fast' : ''}"/>
        </svg>`;
