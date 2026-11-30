import { expect, test } from 'bun:test';
import { dashboardConnection } from './dashboard-connection';

test('background tab pauses and never accumulates a red connection warning', () => {
    const c = dashboardConnection();
    c.success(1000);
    expect(c.state(2000, true, true)).toBe('online');
    expect(c.state(310_000, false, false)).toBe('paused');
    for (let i = 0; i < 8; i++) c.failure('unreachable', false);
    expect(c.state(312_000, true, true)).toBe('reconnecting');
    c.success(313_000);
    expect(c.state(314_000, true, true)).toBe('online');
});

test('missing readings, sign-in and confirmed foreground failure are separate', () => {
    const c = dashboardConnection();
    c.success(1000);
    expect(c.state(28_000, true, true)).toBe('reconnecting');
    c.failure('reachable', true);
    expect(c.state(29_000, true, true)).toBe('delayed');
    c.failure('auth', true);
    expect(c.state(30_000, true, true)).toBe('auth');
    for (let i = 0; i < 2; i++) c.failure('unreachable', true);
    expect(c.state(31_000, true, true)).toBe('reconnecting');
    c.failure('unreachable', true);
    expect(c.state(32_000, true, true)).toBe('offline');
    c.resetForegroundFailures();
    expect(c.state(33_000, true, true)).toBe('reconnecting');
});
