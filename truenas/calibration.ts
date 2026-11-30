import type { CalibRows } from '../web/src/core/contract';
import { rpmTicks } from '../web/src/core/curve';
import type { Snapshot } from './monitor';

/** Reject a damaged table as a whole rather than interpolating silently omitted samples. */
export function calibrationRows(snapshot: Snapshot | null, channel: string | undefined): CalibRows | undefined {
    if (!channel || snapshot?.sources?.inventory?.state !== 'fresh') return;
    const rows = snapshot.inventory?.calibration?.[channel];
    if (!Array.isArray(rows) || rows.length < 2 || rows.length > 101) return;
    if (
        !rows.every(
            (row, i) =>
                Array.isArray(row) &&
                row.length === 2 &&
                row.every(Number.isInteger) &&
                row[0] >= 0 &&
                row[0] <= 100 &&
                row[1] >= 0 &&
                row[1] <= 30000 &&
                (!i || row[0] > rows[i - 1]![0])
        )
    )
        return;
    return rows;
}
export function calibrationTicks(rows: CalibRows | undefined): { rpm: number; pct: number }[] {
    // A falling RPM segment has no unique inverse duty axis. Keep the measurements visible.
    if (!rows?.every((row, i) => !i || row[1] >= rows[i - 1]![1])) return [];
    return rpmTicks(rows);
}
export function renderCalibration(host: HTMLElement, rows: CalibRows | undefined, minimum: number, name = 'Fan'): void {
    host.replaceChildren();
    const note = document.createElement('p');
    if (!rows) {
        note.textContent =
            'No valid calibration available for this fan. RPM estimates and the RPM axis require saved measurements. Live RPM remains available.';
        host.append(note);
        return;
    }
    const firstSpinning = rows.find(row => row[1] > 0)?.[0];
    note.textContent =
        firstSpinning === undefined
            ? 'No rotation was recorded in these samples.'
            : `First measured rotation: ${firstSpinning}% duty. Saved calibration estimates are not live readings.`;
    if (firstSpinning !== undefined && minimum < firstSpinning)
        note.textContent += ` The configured ${minimum}% minimum is below the first measured spinning speed.`;
    if (!calibrationTicks(rows).length) note.textContent += ' No unambiguous RPM axis is available for this table.';
    const range = document.createElement('p');
    const speeds = rows.map(row => row[1]);
    range.textContent = `${name} · ${Math.min(...speeds)}–${Math.max(...speeds)} rpm measured · ${rows.length} samples`;
    const table = document.createElement('table');
    table.className = 'tn-calibration-table';
    const caption = table.createCaption();
    caption.textContent = `${name} · Saved measurements`;
    const head = table.createTHead().insertRow();
    for (const name of ['Duty', 'Measured RPM']) {
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.textContent = name;
        head.append(cell);
    }
    const body = table.createTBody();
    for (const [pct, rpm] of rows) {
        const row = body.insertRow();
        row.insertCell().textContent = pct + '%';
        row.insertCell().textContent = String(rpm);
    }
    const width = Math.max(160, host.clientWidth || 320),
        height = 160;
    const left = 42,
        right = width - 12,
        top = 18,
        bottom = 132;
    const ceiling = Math.max(500, Math.ceil(Math.max(...speeds) / 500) * 500);
    const x = (pct: number) => left + (pct / 100) * (right - left);
    const y = (rpm: number) => bottom - (rpm / ceiling) * (bottom - top);
    const plot = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    plot.classList.add('unc-chart', 'tn-calibration-plot');
    plot.setAttribute('viewBox', `0 0 ${width} ${height}`);
    plot.setAttribute('role', 'img');
    plot.setAttribute('aria-label', `${name}: saved measured RPM by duty; exact values in table below`);
    let markup = '';
    for (const rpm of [0, ceiling / 2, ceiling])
        markup += `<line class="grid" x1="${left}" x2="${right}" y1="${y(rpm)}" y2="${y(rpm)}"/><text class="axis" x="${left - 5}" y="${y(rpm) + 4}" text-anchor="end">${rpm}</text>`;
    for (const pct of [0, 50, 100])
        markup += `<text class="axis" x="${x(pct)}" y="151" text-anchor="${pct === 0 ? 'start' : pct === 100 ? 'end' : 'middle'}">${pct}%</text>`;
    markup += `<polyline class="curve" points="${rows.map(([pct, rpm]) => `${x(pct)},${y(rpm)}`).join(' ')}"/>`;
    for (const [pct, rpm] of rows)
        markup += `<circle class="point" cx="${x(pct)}" cy="${y(rpm)}" r="3"><title>${pct}% duty: ${rpm} rpm measured</title></circle>`;
    plot.innerHTML = markup;
    host.append(range, note, plot, table);
}
