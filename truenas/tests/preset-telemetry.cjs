const assert = require('node:assert/strict');
const { sourceView, missingSourceView } = require('../preset-telemetry.ts');
const report = {
    options: [
        { spec: 'cpu', label: 'CPU', reading: 60, usable: true },
        { spec: 'gpu', label: 'GPU', reading: 70, usable: true },
        { spec: 'script:temp', label: 'Script', reading: 99, usable: true }
    ],
    disks: [
        { name: 'a', temp: 30, nvme: false },
        { name: 'b', temp: 50, nvme: true }
    ]
};
assert.equal(sourceView('max:cpu|gpu', 'cpu', {}, report).value, 70);
assert.equal(sourceView('max:cpu|disk_avg:a+b', 'case', {}, report).value, 60);
assert.equal(sourceView('disk_avg:a+b', 'case', {}, report).value, 40);
assert.equal(sourceView('nvme', 'case', {}, report).value, 50);
assert.equal(sourceView('disk_max', 'case', {}, report).value, 30, 'unqualified disk input excludes NVMe');
assert.equal(sourceView('disk_avg', 'case', {}, report).value, 30);
const sleeping = { ...report, disks: [...report.disks, { name: 'c', temp: 95, standby: true, nvme: false }] };
assert.equal(sourceView('disk_max:c', 'case', {}, sleeping).value, null, 'a cached standby temperature is not a current sample');
assert.equal(sourceView('disk_avg:a+c', 'case', {}, sleeping).value, 30);
assert.equal(sourceView('', 'case', {}, sleeping).value, 35, 'automatic case input excludes standby drives too');
assert.equal(sourceView('', 'case', { ignore_drives: 'a,b' }, sleeping).idle, true);

assert.equal(sourceView('disk_avg:a+b', 'case', { ignore_drives: 'b' }, report).value, 30);
assert.equal(sourceView('script:temp', 'cpu', {}, report).value, null);
assert.equal(sourceView('', 'case', {}, report).value, 35);
assert.equal(sourceView('', 'case', { nvme_offset: '25' }, report).value, 30);
assert.equal(sourceView('', 'case', { ignore_drives: 'a, b' }, report).idle, true);
assert.equal(sourceView('', 'case', { nvme_offset: '41' }, report).value, null);
assert.equal(sourceView('', 'case', {}, null).idle, undefined);
assert.equal(sourceView('', 'cpu', {}, report).value, 60);
assert.equal(sourceView('cpu', 'cpu', {}, null).value, null);
const partial = sourceView('max:cpu|disk_avg:a+missing', 'case', {}, report);
assert.equal(partial.value, 60);
assert.equal(partial.partial, true);
assert.equal(sourceView('max:cpu|script:temp', 'cpu', {}, report).value, 60);
console.log('PASS sampled mixed sources, aggregation, ignored disks, missing inputs and no script execution');

assert.equal(missingSourceView('auto', 'case', 'fan3', {}, report), null);
assert.equal(missingSourceView('script:probe', 'case', 'fan3', {}, report).source.value, 35);
assert.equal(missingSourceView('gpu', 'case', 'fan3', { case_on_missing: 'curve_low' }, report).source.idle, true);
assert.match(missingSourceView('gpu', 'case', 'fan3', { case_on_missing: 'hold' }, report).label, /last target/);
assert.equal(missingSourceView('gpu', 'case', 'fan3', { case_on_missing: 'curve_low', 'fan.fan3.on_missing': 'fallback' }, report).source.value, 35);
assert.equal(missingSourceView('gpu', 'case', 'fan3', {}, null).source.value, null);
