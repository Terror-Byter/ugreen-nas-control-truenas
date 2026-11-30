// A failed telemetry request does not establish that the dashboard is unreachable.
export type DashboardProbe = 'reachable' | 'auth' | 'unreachable';
export type DashboardState = 'connecting' | 'online' | 'paused' | 'reconnecting' | 'delayed' | 'offline' | 'auth';
export const DASHBOARD_STALE_MS = 25_000;

export function dashboardConnection() {
    let lastSuccess = 0;
    let failures = 0;
    let problem: DashboardProbe | undefined;
    return {
        success(now: number): void {
            lastSuccess = now;
            failures = 0;
            problem = undefined;
        },
        failure(result: DashboardProbe, foreground: boolean): void {
            problem = result;
            failures = result === 'unreachable' && foreground ? failures + 1 : 0;
        },
        resetForegroundFailures(): void {
            failures = 0;
        },
        state(now: number, awake: boolean, foreground: boolean): DashboardState {
            if (!awake && lastSuccess) return 'paused';
            if (problem === 'auth') return 'auth';
            if (problem === 'reachable') return 'delayed';
            if (problem === 'unreachable') return foreground && failures >= 3 ? 'offline' : 'reconnecting';
            if (!lastSuccess) return 'connecting';
            return now - lastSuccess > DASHBOARD_STALE_MS ? 'reconnecting' : 'online';
        }
    };
}
