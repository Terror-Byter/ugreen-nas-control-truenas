/** Editors expose validated patches without changing their shared source. */
export interface DraftEditor {
    patch(): Record<string, string>;
    load(): void;
    dirty(): boolean;
}

/** Accessible multi-selection that keeps the exact imported expression available. */
export function choiceChips(control: HTMLInputElement, choices: [string, string][], title: string): HTMLElement {
    const host = document.createElement('div');
    host.className = 'tn-choice-chips';
    const group = document.createElement('div');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', title);
    const selected = () =>
        new Set(
            control.value
                .split(',')
                .map(v => v.trim())
                .filter(Boolean)
        );
    const sync = () => {
        const values = selected();
        for (const button of group.querySelectorAll<HTMLButtonElement>('button'))
            button.setAttribute('aria-pressed', String(values.has(button.dataset.value!)));
    };
    for (const [value, text] of choices) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.dataset.value = value;
        button.onclick = () => {
            const values = selected();
            if (values.has(value)) values.delete(value);
            else values.add(value);
            control.value = [...values].join(',');
            control.dispatchEvent(new Event('input', { bubbles: true }));
            sync();
        };
        group.append(button);
    }
    const advanced = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Edit list as text';
    control.setAttribute('aria-label', title + ' list');
    advanced.append(summary, control);
    control.addEventListener('input', sync);
    host.append(group, advanced);
    sync();
    return host;
}
