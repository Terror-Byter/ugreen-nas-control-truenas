/** Shared plot coordinates/grid from the upstream fan page. */
export function curveGeometry(min: number, max: number, width: number, rpmAxis = false) {
    const W = Math.round(width) || 320,
        H = 200,
        L = 34,
        R = rpmAxis ? 44 : 10,
        T = 24,
        B = 26;
    const x = (temp: number): number => L + ((Math.max(min, Math.min(max, temp)) - min) / (max - min)) * (W - L - R);
    const y = (pct: number): number => T + (1 - pct / 100) * (H - T - B);
    return { W, H, L, R, T, B, x, y, min, max };
}
export function curveGrid(g: ReturnType<typeof curveGeometry>, step: number): string {
    const { W, H, L, R, x, y, min, max } = g;
    let grid = '';
    for (let pct = 0; pct <= 100; pct += 25) {
        grid += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(pct)}" y2="${y(pct)}"/>`;
        grid += `<text class="axis" x="${L - 6}" y="${y(pct) + 4}" text-anchor="end">${pct}%</text>`;
    }
    // Keep labels legible at native CSS size instead of squeezing every tick in.
    const stride = step * Math.max(1, Math.ceil((36 * (max - min)) / (step * Math.max(1, W - L - R))));
    for (let temp = min; temp <= max; temp += stride) {
        if (temp !== min && temp !== max && x(max) - x(temp) < 36) continue;
        grid += `<text class="axis" x="${x(temp)}" y="${H - 8}" text-anchor="${temp === min ? 'start' : temp === max ? 'end' : 'middle'}">${temp}°</text>`;
    }
    if ((max - min) % stride !== 0) grid += `<text class="axis" x="${x(max)}" y="${H - 8}" text-anchor="end">${max}°</text>`;
    return grid;
}
