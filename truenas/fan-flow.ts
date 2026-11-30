import { calibrationRows } from './calibration';
import { rpmAt } from '../web/src/core/curve';
import { icon, type IconName } from '../web/src/features/nas/ui/components';
import { t } from '../web/src/features/nas/text';
import type { Snapshot } from './monitor';

/** Move existing editors, never remount them when changing workflow steps. */
export function mountFanFlow() {
    const curves = document.getElementById('fan-curves') as HTMLDetailsElement;
    const measure = document.getElementById('fan-calibration') as HTMLDetailsElement;
    const flow = document.createElement('div');
    flow.className = 'unc-flow on';
    flow.id = 'fan-flow';
    curves.before(flow);
    const presets = document.createElement('div');
    presets.className = 'tn-mode-cards';
    presets.setAttribute('role', 'group');
    presets.setAttribute('aria-label', 'Fan mode draft');
    const modes = ['bios', 'quiet', 'standard', 'performance', 'full', 'custom'] as const;
    const glyphs: IconName[] = ['bios', 'leaf', 'gauge', 'flame', 'max', 'pen'];
    const modeButtons = modes.map((mode, i) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.fanMode = mode;
        button.innerHTML = icon(glyphs[i]!);
        const label = document.createElement('span');
        label.textContent = t(`mode.${mode}`);
        button.append(label);
        button.onclick = () => {
            const field = document.querySelector<HTMLSelectElement>('[data-fan-key="mode"]');
            if (!field) return;
            field.value = mode;
            field.dispatchEvent(new Event('change', { bubbles: true }));
        };
        presets.append(button);
        return button;
    });
    flow.before(presets);
    const legacy = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Advanced preset import';
    legacy.append(summary);
    const presetField = document.getElementById('profile-preset')!.closest('label')!;
    presetField.before(legacy);
    legacy.append(presetField, document.getElementById('profile-load')!);
    const modeNote = document.createElement('p');
    presets.after(modeNote);
    const tabs = document.createElement('div');
    tabs.className = 'unc-stepper';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Custom fan curve workflow');
    flow.append(tabs);
    const minimum = document.createElement('section');
    minimum.className = 'unc-card';
    minimum.innerHTML =
        '<div id="fan-minimum-field"></div><p>Choose the lowest duty your curves may request. Measured RPM is an estimate; firmware limits, per-fan settings and safety rules still apply.</p><ul class="unc-min-fans" id="fan-minimum-guidance"></ul>';
    const steps = [measure, minimum, curves];
    const labels = [t('flow.measure'), t('flow.min'), t('flow.curves')];
    const panels = steps.map((editor, i) => {
        const panel = document.createElement('div');
        panel.id = `fan-step-${i}`;
        panel.className = 'unc-step-panel';
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', `fan-tab-${i}`);
        panel.append(editor);
        flow.append(panel);
        if (editor instanceof HTMLDetailsElement) editor.open = true;
        return panel;
    });
    let selected = 0;
    let chosen = false;
    let snapshot: Snapshot | null = null;
    let running = false;
    let failed = false;
    const buttons = labels.map((label, i) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.id = `fan-tab-${i}`;
        button.className = 'unc-stepper-tab';
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-controls', panels[i]!.id);
        button.innerHTML = `<span class="unc-stepper-head"><span class="unc-step-no"><span class="unc-step-num">${i + 1}</span><span class="unc-ico">${icon('check')}</span></span></span><span class="unc-step-title"></span><span class="unc-step-sum"></span>`;
        button.querySelector('.unc-step-title')!.textContent = label;
        button.onclick = () => select(i, true);
        button.onkeydown = event => {
            const available = buttons.map((button, index) => (button.hidden ? -1 : index)).filter(index => index >= 0);
            const position = available.indexOf(i);
            const next =
                event.key === 'Home'
                    ? available[0]!
                    : event.key === 'End'
                      ? available.at(-1)!
                      : event.key === 'ArrowRight'
                        ? available[(position + 1) % available.length]!
                        : event.key === 'ArrowLeft'
                          ? available[(position + available.length - 1) % available.length]!
                          : null;
            if (next === null) return;
            event.preventDefault();
            select(next, true);
            buttons[next]!.focus();
        };
        tabs.append(button);
        return button;
    });
    function select(index: number, user = false) {
        selected = index;
        chosen ||= user;
        buttons.forEach((button, i) => {
            button.setAttribute('aria-selected', String(i === selected));
            button.tabIndex = i === selected ? 0 : -1;
            panels[i]!.classList.toggle('sel', i === selected);
            panels[i]!.hidden = i !== selected;
        });
    }
    const guidance = minimum.querySelector('#fan-minimum-guidance')!;
    function refresh(dirty = false, preview = false) {
        const mode = document.querySelector<HTMLSelectElement>('[data-fan-key="mode"]')?.value;
        modeButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.fanMode === mode)));
        buttons[2]!.hidden = mode !== 'custom';
        if (mode !== 'custom' && selected === 2) select(1);
        tabs.setAttribute('aria-label', mode === 'custom' ? 'Custom fan curve workflow' : 'Fan measurement and minimum speed');
        modeNote.textContent =
            mode === 'bios'
                ? 'BIOS draft: firmware controls the fans. Preview and apply to save.'
                : mode === 'full'
                  ? 'Full speed draft: requests 100% duty. Preview and apply to save.'
                  : mode === 'custom'
                    ? 'Custom curve draft: edit your curves below, then preview and apply.'
                    : 'Preset draft: uses the selected built-in curves. Your custom curve edits are retained. Preview and apply to save.';
        const field = document.querySelector<HTMLElement>('#fan-form-fields [data-fan-key="min_pct"]')?.closest('label');
        if (field) minimum.querySelector('#fan-minimum-field')!.replaceChildren(field);
        const input = minimum.querySelector<HTMLInputElement>('[data-fan-key="min_pct"]');
        const value = input?.value ?? '';
        const pct = /^\d+$/.test(value) && Number(value) >= 10 && Number(value) <= 60 ? Number(value) : null;
        let profile: Record<string, unknown> = {};
        try {
            profile = JSON.parse((document.getElementById('profile-json') as HTMLInputElement).value).fan || {};
        } catch {
            /* No loaded profile. */
        }
        const setting = (key: string): string | undefined => {
            const field = Array.from(document.querySelectorAll<HTMLInputElement>('[data-fan-key]')).find(field => field.dataset.fanKey === key);
            if (!field || (!(key in profile) && field.dataset.edited !== 'true')) return undefined;
            return field.type === 'checkbox' ? (field.checked ? '1' : '0') : field.value;
        };
        let measured = 0,
            warning = pct === null;
        const lines = ['fan1', 'fan3'].map((id, i) => {
            const rows = calibrationRows(snapshot, id);
            const name = i === 0 ? 'CPU fan' : 'Case fan';
            if (!rows) return `${name}: measure first to see RPM estimates and the first recorded rotation.`;
            measured++;
            const prefix = i === 0 ? 'cpu_' : 'case_';
            const configured = setting(`fan.${id}.min_run`) ?? setting(prefix + 'min_run');
            const valid = configured === undefined || (/^\d+$/.test(configured) && Number(configured) >= 10 && Number(configured) <= 100);
            const effective = pct === null || !valid ? null : Math.max(pct, Number(configured ?? pct));
            const allowOff = (setting(`fan.${id}.allow_off`) ?? setting(prefix + 'allow_off')) === '1';
            const first = rows.find(row => row[1] > 0)?.[0];
            const estimate = effective === null ? null : rpmAt(rows, effective);
            warning ||= effective === null || first === undefined || (effective !== null && effective < first);
            return `${name}: ${effective === null ? 'check the global and per-fan minimum values' : estimate === null ? `RPM not measured at ${effective}%` : `≈ ${estimate} rpm at ${effective}% running minimum`} · ${first === undefined ? 'no rotation recorded' : `first measured rotation at ${first}%`}${effective !== null && first !== undefined && effective < first ? ' · below first measured rotation' : ''}${allowOff ? ' · fan stop allowed only when the curve requests zero; safety may override' : ' · fan stop disabled'}.`;
        });
        guidance.replaceChildren(
            ...lines.map(text => {
                const li = document.createElement('li');
                li.textContent = text;
                return li;
            })
        );
        buttons[0]!.querySelector('.unc-step-sum')!.textContent = running ? 'Measuring fans' : failed ? 'Measurement stopped' : `${measured}/2 fans measured`;
        buttons[1]!.querySelector('.unc-step-sum')!.textContent = pct === null ? 'Choose a minimum' : `${pct}%${warning ? ' · review measured limits' : ''}`;
        buttons[2]!.querySelector('.unc-step-sum')!.textContent = preview ? 'Preview ready to apply' : dirty ? 'Unsaved changes' : 'No pending edits';
        buttons[0]!.classList.toggle('done', measured === 2 && !running && !failed);
        buttons[0]!.classList.toggle('warn', failed);
        buttons[1]!.classList.toggle('warn', warning);
        buttons[1]!.classList.toggle('done', measured === 2 && !warning);
        buttons[2]!.classList.toggle('warn', dirty);
        document.getElementById('fan-draft-state')!.textContent = preview
            ? 'Preview ready · review changes before applying'
            : dirty
              ? 'Unsaved fan changes'
              : 'No pending fan edits';
    }
    select(0);
    return {
        refresh,
        show(target: HTMLElement) {
            const index = steps.findIndex(step => step === target || step.contains(target));
            if (index >= 0 && !buttons[index]!.hidden) select(index, true);
        },
        live(value: Snapshot | null) {
            snapshot = value;
            if (!chosen && !running && calibrationRows(value, 'fan1')) select(2);
        },
        progress(active: boolean, state?: string) {
            failed = state === 'aborted' || state === 'interrupted';
            if (active && !running) select(0);
            running = active;
        }
    };
}
