const assert = require('node:assert/strict');
const fs = require('node:fs');
const { fanPresets, fanLimits, pointDuty, runningOverlay } = require('../fan-policy.ts');
const native = fs.readFileSync('backend/internal/fan/config.go', 'utf8');
for (const [mode, curves] of Object.entries(fanPresets)) {
    const match = native.match(new RegExp('"' + mode + '":\\s*\\{"([^"]+)", "([^"]+)"\\}'));
    assert.deepEqual(curves, match.slice(1));
}
const limits = fanLimits({ min_pct: '25', cpu_min_run: '40', 'fan.fan1.min_run': '55' }, 'fan1');
assert.equal(pointDuty(15, limits), 55);
assert.equal(pointDuty(0, limits), 55);
const stopped = fanLimits({ min_pct: '25', case_allow_off: '1' }, 'fan3');
assert.equal(pointDuty(0, stopped), 0);
assert.equal(pointDuty(1, stopped), 25);
const overlay = runningOverlay(
    [
        { temp: 20, pct: 0 },
        { temp: 40, pct: 50 }
    ],
    stopped
);
assert.deepEqual(overlay.slice(0, 3), [
    { temp: 0, pct: 0 },
    { temp: 20, pct: 0 },
    { temp: 20, pct: 25 }
]);
assert.equal(pointDuty(20, fanLimits({ min_pct: '' }, 'fan1')), null);
console.log('PASS native preset parity, channel minima, stop discontinuity and invalid limits');
