import { expect, test } from 'bun:test';
import { internalOSMark } from './gt-case';

test('the boot module marks the host platform without claiming an unknown OS', () => {
    expect(internalOSMark('ugos')).toContain('</title>UGREEN<');
    expect(internalOSMark('unraid')).toContain('>UNRAID<');
    expect(internalOSMark('truenas')).toContain('>TRUENAS<');
    expect(internalOSMark()).toContain('</title>UGREEN<');
    expect(internalOSMark('Ubuntu')).toContain('</title>UBUNTU<');
    expect(internalOSMark('linuxmint')).toContain('</title>LINUX MINT<');
    expect(internalOSMark('Windows')).toContain('</title>WINDOWS<');
    expect(internalOSMark('<path />')).not.toContain('<PATH');
    expect(internalOSMark('<path />')).toContain('&lt;PATH');
});
