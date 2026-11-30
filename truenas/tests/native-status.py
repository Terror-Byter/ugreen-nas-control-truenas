"""Native storage/alert normalization, with no live middleware or devices."""
import errno
from pathlib import Path
import tempfile
import runpy
import unittest
from unittest.mock import patch
module=runpy.run_path(str(Path(__file__).resolve().parents[1]/'native/native-status.py'))


class NativeStatusTests(unittest.TestCase):
    def test_membership_errors_alerts_and_missing_sources(self):
        disks=[{'name':'sda','type':'HDD'},{'name':'sdb','type':'SSD'},{'name':'../../etc/passwd'}]
        pools=[{'scan':{'state':'SCANNING','function':'RESILVER','percentage':25},'topology':{'data':[{'type':'MIRROR','children':[{'type':'DISK','disk':'sda','status':'DEGRADED','stats':{'read_errors':2,'checksum_errors':3}}]}]}}]
        alerts=[{'klass':'SMARTFailedSelfTest','level':'WARNING','args':{'name':'sda','serial':'private'}}, {'level':'CRITICAL','dismissed':False}, {'level':'CRITICAL','dismissed':True}]
        result=module['normalize'](disks,pools,alerts,100)
        self.assertEqual(result['disks']['sda']['errors'],5)
        self.assertTrue(result['disks']['sda']['smart'])
        self.assertTrue(result['disks']['sda']['scanning'])
        self.assertFalse(result['disks']['sdb']['scanning'])
        self.assertEqual(result['scans'],[{'action':'RESILVER','percent':25}])
        self.assertEqual((result['warnings'],result['critical']),(1,1))
        self.assertNotIn('private',str(result))
        self.assertNotIn('../../etc/passwd',result['disks'])
        missing=module['normalize'](None,None,None,100)
        self.assertFalse(any(missing['sources'].values()))
        self.assertEqual(missing['disks'],{})

    def test_partial_pool_topology_keeps_valid_disk_state(self):
        disks = [{'name': 'sda', 'type': 'HDD'}]
        pools = [
            None,
            {'scan': [None], 'topology': 'unavailable'},
            {'topology': {'data': [
                {'type': 'DISK', 'disk': ['sda'], 'children': None},
                {'type': 'DISK', 'disk': 'sda', 'status': 'DEGRADED', 'stats': [None], 'children': None},
            ]}},
        ]
        result = module['normalize'](disks, pools, [], 100)
        self.assertEqual(result['disks']['sda']['state'], 'DEGRADED')
        self.assertEqual(result['disks']['sda']['errors'], 0)
        self.assertEqual(result['scans'], [])

    def test_malformed_rows_do_not_stop_storage_status_publication(self):
        disks = [None, 'temporarily unavailable', {'name': 'sdb', 'type': 'HDD'}]
        alerts = [None, 34, {'klass': 'SMARTFailedSelfTest', 'level': 'CRITICAL', 'args': {'device': '/dev/sdb'}}]
        result = module['normalize'](disks, [], alerts, 100)
        self.assertEqual(list(result['disks']), ['sdb'])
        self.assertTrue(result['disks']['sdb']['smart'])
        self.assertEqual(result['critical'], 1)
        with self.subTest('top-level malformed responses remain unavailable'):
            missing = module['normalize']('unavailable', 3, {'level': 'WARNING'}, 100)
            self.assertFalse(any(missing['sources'].values()))
            self.assertEqual(missing['disks'], {})
            self.assertEqual(missing['warnings'], 0)

    def test_identity_changes_on_replacement(self):
        normalize=module['normalize']
        a=normalize([{'name':'sda','identifier':'private-drive-A'}],[],[],100)
        b=normalize([{'name':'sda','identifier':'private-drive-B'}],[],[],100)
        self.assertNotEqual(a['disks']['sda']['identity'],b['disks']['sda']['identity'])
        self.assertNotIn('private-drive',str(a))
        self.assertEqual(len(a['disks']['sda']['identity']),64)

    def test_one_removed_sata_controller_entry_does_not_hide_other_disks(self):
        scan = module['temperature_helpers']['sata_devices']
        with tempfile.TemporaryDirectory() as directory:
            block = Path(directory) / 'ata1'
            block.mkdir()
            for name, seq in [('sda', '5'), ('sdb', '6'), ('sdb1', '7')]:
                device = block / name
                device.mkdir()
                (device / 'diskseq').write_text(seq)
            read_text = Path.read_text
            def read(path, *args, **kwargs):
                if path.parent.name == 'sda':
                    raise OSError(errno.ENODEV, 'fixture device removed during enumeration')
                return read_text(path, *args, **kwargs)
            with patch.dict(scan.__globals__, {'BLOCK': block}), patch.object(Path, 'read_text', read):
                self.assertEqual(scan(), {'sdb': 6})

    def test_reporting_zero_bucket_does_not_discard_fresh_temperature(self):
        def graph(rows):
            return {'legend':['time','temperature_value'], 'data':rows}

        latest=module['temperature_helpers']['latest']
        self.assertEqual(latest(graph([[490,42],[800,0],[950,None],[1100,55]]),1000),
                         {'observed':490,'celsius':42})
        self.assertIsNone(latest(graph([[399,42],[800,0]]),1000))
        self.assertIsNone(latest(graph([[800,0]]),1000))

    def test_passive_temperature_requests_wider_history_without_using_stale_readings(self):
        method=module['passive_temperatures']
        graph={'identifier':'sda | test','legend':['time','temperature_value'],'data':[[1490,38],[1800,0]]}
        with patch.dict(module['temperature_helpers'], {'sata_devices':lambda:{'sda':5}}), \
             patch.dict(method.__globals__, {'query':lambda *args: self._temperature_graph(args,graph)}):
            self.assertEqual(method(2000), {'sda': {'diskseq':5,'observed':1490,'celsius':38}})

    def test_reporting_ignores_malformed_series_and_uses_newest_timestamp(self):
        method = module['passive_temperatures']
        graphs = [None, {'identifier': 'sda | test', 'legend': None},
                  {'identifier': 'sda | test', 'legend': ['time', 'temperature_value'], 'data': None},
                  {'identifier': 42},
                  {'identifier': 'sda | test', 'legend': ['time', 'temperature_value'],
                   'data': [[1980, 43], [2001, 90], [1900, 39]]},
                  {'identifier': 'sda | test', 'legend': ['time', 'temperature_value'], 'data': [[1950, 40]]}]
        with patch.dict(module['temperature_helpers'], {'sata_devices': lambda: {'sda': 5}}), \
             patch.dict(method.__globals__, {'query': lambda *args: graphs}):
            self.assertEqual(method(2000), {'sda': {'diskseq': 5, 'observed': 1980, 'celsius': 43}})

    def _temperature_graph(self,args,graph):
        self.assertEqual(args, ('reporting.netdata_graph','disktemp',{'start':200,'end':2000}))
        return [graph]

    def test_refresh_retains_only_fresh_generation_bound_temperatures(self):
        previous = {
            'sda': {'diskseq': 10, 'observed': 900, 'celsius': 43},
            'sdb': {'diskseq': 11, 'observed': 900, 'celsius': 44},
            'sdc': {'diskseq': 12, 'observed': 399, 'celsius': 45},
            'sdd': {'diskseq': 13, 'observed': 1001, 'celsius': 46},
        }
        fresh = {
            'sda': {'diskseq': 10, 'observed': 800, 'celsius': 41},
            'sde': {'diskseq': 15, 'observed': 950, 'celsius': 42},
        }
        current = {'sda': 10, 'sdb': 14, 'sdc': 12, 'sdd': 13, 'sde': 15}
        retained = module['merge_temperatures'](previous, fresh, current, 1000)
        self.assertEqual(retained, {'sda': previous['sda'], 'sde': fresh['sde']})
        self.assertEqual(module['merge_temperatures'](retained, {}, current, 1001), retained)
        self.assertEqual(module['merge_temperatures'](retained, {}, current, 1551), {})

    def test_passive_temperature_generation_and_expiry(self):
        readings={'sda':{'diskseq':10,'observed':100,'celsius':35}}
        for seq,now,expected in ((10,110,35),(11,110,None),(10,701,None),(10,99,None)):
            value={'time':now,'disks':{'sda':{}}}
            with patch.dict(module['temperature_helpers'], {'sata_devices':lambda:{'sda':seq}}):
                module['add_temperatures'](value,readings)
            self.assertEqual(value['disks']['sda'].get('temperature'),expected)


if __name__=='__main__':unittest.main()
