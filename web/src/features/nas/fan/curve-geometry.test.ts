import { expect, test } from 'bun:test';
import { curveGeometry, curveGrid } from './curve-geometry';

test('compact curve axes retain endpoints and space temperature labels', () => {
    for (const width of [200, 223, 280, 423, 440, 800]) {
        for (const rpm of [false, true]) {
            const geometry = curveGeometry(0, 120, width, rpm);
            const grid = curveGrid(geometry, 20);
            const ticks = [...grid.matchAll(/<text class="axis" x="([\d.]+)" y="192" text-anchor="(\w+)">(\d+)°<\/text>/g)];
            expect(ticks[0]?.[3]).toBe('0');
            expect(ticks.at(-1)?.[3]).toBe('120');
            expect(ticks[0]?.[2]).toBe('start');
            expect(ticks.at(-1)?.[2]).toBe('end');
            for (let i = 1; i < ticks.length; i++) expect(Number(ticks[i]![1]) - Number(ticks[i - 1]![1])).toBeGreaterThanOrEqual(35.9);
            expect(grid.match(/%<\/text>/g)).toHaveLength(5);
        }
    }
});
