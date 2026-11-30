import { frontHtml } from '../web/src/features/nas/components/front';
import { paint } from '../web/src/core/ledfx/fx';

/** The upstream renderer only paints DOM nodes; it never polls or writes hardware. */
export function mountLEDPreview(): (settings: Record<string, string> | null) => void {
    const host = document.getElementById('led-preview');
    if (!host) return () => {};
    host.innerHTML = frontHtml({
        ok: true,
        model: 'DXP4800 GT',
        memory: [],
        nvme: [],
        net: [],
        bays: Array.from({ length: 4 }, (_, i) => ({ bay: i + 1, present: false, hdd: false, standby: false, temp: null }))
    });
    const power = host.querySelector<HTMLElement>('.unc-pled.power');
    if (power) power.dataset.led = 'power';
    const network = host.querySelector<HTMLElement>('.unc-pled.lan');
    if (network) network.dataset.led = 'netdev';
    host.querySelectorAll<HTMLElement>('.unc-nbay .bar').forEach((bar, i) => {
        bar.dataset.led = 'disk' + (i + 1);
    });
    for (const label of host.querySelectorAll('.info')) label.textContent = 'Preview';
    const navigation = document.createElement('div');
    navigation.className = 'tn-led-channel-links';
    for (const [key, name] of [['power', 'Power'], ['netdev', 'Network'], ...Array.from({ length: 4 }, (_, i) => ['disk' + (i + 1), 'Drive ' + (i + 1)])]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = name!;
        button.onclick = () => {
            const detail = document.getElementById('led-channel-' + key) as HTMLDetailsElement | null;
            if (!detail || detail.hidden) return;
            detail.open = true;
            detail.querySelector<HTMLInputElement>('input,select')?.focus();
            detail.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        };
        navigation.append(button);
    }
    host.after(navigation);

    return settings => {
        for (const led of host.querySelectorAll<HTMLElement>('[data-led]')) {
            const key = led.dataset.led!;
            paint(
                led,
                settings
                    ? {
                          color: settings[key + '_color'] ?? '255 255 255',
                          brightness: settings[key + '_brightness'] ?? '180',
                          effect: settings[key + '_effect'] ?? 'none',
                          on_ms: settings[key + '_on'] ?? '450',
                          off_ms: settings[key + '_off'] ?? '450'
                      }
                    : null,
                key,
                settings
                    ? {
                          fx: settings.fx_name ?? '',
                          fx_leds: settings.fx_leds ?? 'power',
                          fx_speed: Number(settings.fx_speed ?? 2),
                          fx_reverse: settings.fx_reverse === '1'
                      }
                    : null
            );
        }
    };
}
