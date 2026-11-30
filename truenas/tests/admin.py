"""Administration actions never accept arbitrary host commands or paths."""
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

module = runpy.run_path(str(Path(__file__).resolve().parents[1] / "native/admin.py"))


class AdminTests(unittest.TestCase):
    def setUp(self):
        self.active = patch.dict(module["calibration"], {"active": lambda: False})
        self.active.start()
        self.addCleanup(self.active.stop)

    def test_identify_requires_observation_active_service_and_led_revision(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); (root/'fan.cfg').write_text('fan_control="0"\n'); (root/'leds.cfg').write_text('mode="status"\n')
            admin=object.__new__(module['Admin']);admin.settings=root;admin.release=root;admin.digest='0'*64;calls=[]
            body={'action':'led.identify','bay':'disk2','expected':module['helpers']['sha']((root/'leds.cfg').read_bytes()),'confirm':True}
            with patch.dict(module['support'],{'command':lambda *a:[]}),patch.dict(module['helpers'],{'identify_action':lambda *a:calls.append(a) or {'running':a[-1]}}),patch.object(module['Admin'],'unit_state',return_value='active'):
                for change in ({'confirm':False},{'expected':'stale'}):
                    with self.assertRaises(ValueError): admin.handle({**body,**change})
                with patch.object(module['Admin'],'unit_state',return_value='inactive'):
                    with self.assertRaisesRegex(ValueError,'start the LED'): admin.handle(body)
                admin.handle(body)
                with patch.dict(module['calibration'],{'active':lambda:True}):
                    with self.assertRaisesRegex(ValueError,'calibration'): admin.handle(body)
                    admin.handle({'action':'led.identify.stop','bay':'disk2'})
                self.assertEqual([a[-1] for a in calls],[True,False])

    def test_profile_import_is_bounded_readonly_and_temporary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); (root/'fan.cfg').write_text('fan_control="0"\n')
            admin=object.__new__(module['Admin']); admin.settings=root; admin.release=root; admin.digest='0'*64; paths=[]
            def preview(release,settings,digest,path,action):
                paths.append(path)
                self.assertEqual(action,'preview')
                self.assertEqual(path.read_text(),'MODE=custom')
                self.assertEqual(path.stat().st_mode & 0o777,0o600)
                return {'ok':True,'profile':{'mode':'custom'}}
            with patch.dict(module['support'],{'command':lambda *a:[]}), patch.dict(module['helpers'],{'profile_command':preview}), patch.dict(module['calibration'],{'active':lambda:True}):
                self.assertEqual(admin.handle({'action':'profile.import','content':'MODE=custom'})['profile'],{'mode':'custom'})
                for content in ('','x'*32769,'é'*16385,'a\x00b',[]):
                    with self.assertRaises(ValueError): admin.handle({'action':'profile.import','content':content})
            self.assertFalse(paths[0].exists())
            self.assertEqual((root/'fan.cfg').read_text(),'fan_control="0"\n')

    def test_mqtt_test_keeps_credentials_bound_to_saved_endpoint(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); original='mqtt_host="broker.local"\nmqtt_port="1883"\nmqtt_user="nas"\nmqtt_tls="0"\nmqtt_pass="fixture-secret"\n'; (root/'fan.cfg').write_text(original)
            admin=object.__new__(module['Admin']); admin.settings=root; admin.release=root; admin.digest='0'*64; calls=[]
            draft={'mqtt_host':'broker.local','mqtt_port':'1883','mqtt_user':'nas','mqtt_tls':'0','mqtt_pass':''}
            with patch.dict(module['support'],{'command':lambda *a:[]}), patch.dict(module['helpers'],{'mqtt_test':lambda *a:calls.append(a[-1]) or {'connected':True}}):
                admin.handle({'action':'mqtt.test','values':draft})
                self.assertEqual(calls[-1]['pass'],'fixture-secret')
                for change in ({'mqtt_host':'other.local'},{'mqtt_port':'1884'},{'mqtt_user':'other'},{'mqtt_tls':'1'}):
                    admin.handle({'action':'mqtt.test','values':{**draft,**change}})
                    self.assertEqual(calls[-1]['pass'],'')
                admin.handle({'action':'mqtt.test','values':{**draft,'mqtt_pass':'typed'},'clear_password':True})
                self.assertEqual(calls[-1]['pass'],'')
                for bad in ({'command':'id'},{'mqtt_port':'0'},{'mqtt_host':'bad host'},{'mqtt_tls':'true'}):
                    with self.assertRaises(ValueError): admin.handle({'action':'mqtt.test','values':{**draft,**bad}})
                self.assertEqual((root/'fan.cfg').read_text(),original)
                self.assertFalse(list(root.glob('fan.cfg.backup-*')))

    def test_smart_ack_is_bound_to_identity_counts_freshness_and_led_revision(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); (root/'fan.cfg').write_text('fan_control="0"\n'); (root/'leds.cfg').write_text('mode="manual"\n')
            admin=object.__new__(module['Admin']); admin.settings=root; admin.release=root; admin.digest='0'*64
            identity='a'*64; snapshot={'native_status':{'state':'fresh','sources':{'disks':True,'pools':True,'alerts':True},'disks':{'sda':{'identity':identity,'errors':3,'smart':True}}}}
            request={'action':'smart.ack','device':'sda','identity':identity,'errors':3,'smart':True,'expected':module['helpers']['sha']((root/'leds.cfg').read_bytes())}
            with patch.dict(module['support'],{'command':lambda *a:[]}), patch.object(module['Admin'],'status',return_value=snapshot):
                for change in ({'identity':'b'*64},{'errors':4},{'smart':False},{'expected':'stale'},{'device':[]},{'device':'../sda'}):
                    with self.assertRaises(ValueError): admin.handle({**request,**change})
                snapshot['native_status']['sources']['alerts']=False
                with self.assertRaisesRegex(ValueError,'fresh'): admin.handle(request)
                snapshot['native_status']['sources']['alerts']=True
                with patch.dict(module['calibration'],{'active':lambda:True}):
                    with self.assertRaisesRegex(ValueError,'calibration'): admin.handle(request)
                self.assertEqual((root/'leds.cfg').read_text(),'mode="manual"\n')
                admin.handle(request)
                saved=module['values']((root/'leds.cfg').read_bytes())
                self.assertEqual(saved['smart_ack_'+identity],'failed=1 errors=3')
                self.assertEqual(saved['mode'],'manual')
                self.assertEqual(len(list(root.glob('leds.cfg.backup-*'))),1)

    def test_power_setting_requires_confirmation_revision_and_idle_calibration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); (root/'fan.cfg').write_text('fan_control="0"\n')
            admin=object.__new__(module['Admin']); admin.settings=root; admin.release=root; admin.digest='0'*64
            expected=module['helpers']['sha']((root/'fan.cfg').read_bytes()); calls=[]
            with patch.dict(module['support'],{'command':lambda *a:[]}), patch.dict(module['helpers'],{'hardware_action':lambda *a:calls.append(a) or {'ok':True}}):
                for body in [{'action':'power.set','mode':'on','expected':expected}, {'action':'power.set','mode':'on','expected':'stale','confirm':True}, {'action':'panel.read','command':'anything'}]:
                    with self.assertRaises(ValueError): admin.handle(body)
                self.assertEqual(calls,[])
                with patch.dict(module['calibration'],{'active':lambda:True}):
                    admin.handle({'action':'panel.read'})
                    admin.handle({'action':'power.read'})
                    with self.assertRaisesRegex(ValueError,'calibration'): admin.handle({'action':'power.set','mode':'on','expected':expected,'confirm':True})
                admin.handle({'action':'power.set','mode':'off','expected':expected,'confirm':True})
                self.assertEqual([c[3] for c in calls],['panel.read','power.read','power.set'])

    def test_script_dispatch_requires_inactive_fan_and_loaded_revision(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); (root / "fan.cfg").write_text('fan_control="0"\n')
            admin = object.__new__(module["Admin"])
            admin.settings = root; admin.release = root; admin.digest = "0" * 64
            calls = []
            with patch.dict(module["support"], {"command": lambda *args: []}), patch.dict(module["helpers"], {"script_file": lambda *args: calls.append(args) or {"ok":True}}), patch.object(module["Admin"], "unit_state", return_value="inactive"):
                admin.handle({"action":"scripts.read", "name":"probe"})
                admin.handle({"action":"scripts.save", "name":"probe", "content":"#!/bin/sh\necho 42", "expected":None})
                self.assertEqual(len(calls), 2)
                for body in ({"action":"scripts.save","name":"probe","content":None,"expected":None}, {"action":"scripts.save","name":"probe","content":"x"}, {"action":"scripts.read","name":"probe","path":"/etc/shadow"}):
                    with self.assertRaises(ValueError): admin.handle(body)
                with patch.object(module["Admin"], "unit_state", return_value="active"):
                    with self.assertRaisesRegex(ValueError,"stop the fan"):
                        admin.handle({"action":"scripts.save","name":"probe","content":"x","expected":None})
                with patch.dict(module["calibration"], {"active":lambda:True}):
                    with self.assertRaisesRegex(ValueError,"calibration"):
                        admin.handle({"action":"scripts.save","name":"probe","content":"x","expected":None})
                self.assertEqual(len(calls), 2)

    def test_script_recovery_actions_are_bounded(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); (root / "fan.cfg").write_text('fan_control="0"\n')
            admin = object.__new__(module["Admin"]); admin.settings=root; admin.release=root; admin.digest="0"*64
            calls=[]
            with patch.dict(module["support"], {"command":lambda *args:[]}), patch.dict(module["helpers"], {"script_change":lambda *args: calls.append(args) or {}}), patch.object(module["Admin"], "unit_state", return_value="inactive"):
                for action in ("scripts.restore", "scripts.delete"):
                    with self.assertRaises(ValueError): admin.handle({"action":action,"name":"probe"})
                    with self.assertRaises(ValueError): admin.handle({"action":action,"name":"probe","expected":None,"path":"/tmp"})
                    with patch.object(module["Admin"], "unit_state", return_value="active"):
                        with self.assertRaisesRegex(ValueError,"stop the fan"): admin.handle({"action":action,"name":"probe","expected":None})
                    admin.handle({"action":action,"name":"probe","expected":None})
                self.assertEqual(len(calls),2)

    def test_backup_preview_is_read_only_during_calibration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); (root / "fan.cfg").write_text('fan_control="1"\n')
            admin = object.__new__(module["Admin"]); admin.settings=root; admin.release=root; admin.digest="0"*64
            calls=[]
            with patch.dict(module["support"], {"command":lambda *args:[]}), patch.dict(module["helpers"], {"script_backup":lambda *args: calls.append(args) or {"content":"text"}}), patch.dict(module["calibration"], {"active":lambda:True}):
                result=admin.handle({"action":"scripts.backup","name":"probe","backup":"saved","backup_expected":"hash"})
                self.assertEqual(result["content"],"text")
                self.assertEqual(calls,[(root,"probe","saved","hash")])
                with self.assertRaises(ValueError): admin.handle({"action":"scripts.backup","name":"probe","path":"/etc/passwd"})

    def test_retention_apply_requires_review_token_and_confirmation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); (root/"fan.cfg").write_text('fan_control="0"\n')
            admin=object.__new__(module["Admin"]); admin.settings=root; admin.release=root; admin.digest="0"*64
            calls=[]
            with patch.dict(module["support"], {"command":lambda *a:[]}), patch.dict(module["helpers"], {"script_retention":lambda *a:calls.append(a) or {}}):
                for body in ({"action":"scripts.retention.apply","name":"probe","keep":1}, {"action":"scripts.retention.apply","name":"probe","keep":1,"token":"x","confirm":False}):
                    with self.assertRaises(ValueError): admin.handle(body)
                with patch.dict(module["calibration"], {"active":lambda:True}):
                    admin.handle({"action":"scripts.retention.preview","name":"probe","keep":1})
                    with self.assertRaisesRegex(ValueError,"calibration"): admin.handle({"action":"scripts.retention.apply","name":"probe","keep":1,"token":"x","confirm":True})
                admin.handle({"action":"scripts.retention.apply","name":"probe","keep":1,"token":"x","confirm":True})
                self.assertEqual(len(calls),2)

    def test_calibration_tokens_and_mutation_exclusion(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); (root / "fan.cfg").write_text('fan_control="1"\n')
            admin = object.__new__(module["Admin"])
            admin.settings = root; admin.release = root; admin.digest = "0" * 64
            calls = []
            with patch.dict(module["support"], {"command": lambda *args: []}), patch.dict(module["calibration"], {
                "start": lambda *a: calls.append("start") or {"running":True},
                "cancel": lambda *a: calls.append("cancel") or {"running":False},
                "status": lambda: {"state":"idle"}
            }):
                with self.assertRaisesRegex(ValueError, "settings changed"):
                    admin.handle({"action":"calibration.start","expected":"stale"})
                self.assertEqual(calls, [])
                digest = module["helpers"]["sha"]((root / "fan.cfg").read_bytes())
                self.assertTrue(admin.handle({"action":"calibration.start","expected":digest})["running"])
                with patch.dict(module["calibration"], {"active":lambda:True}):
                    with self.assertRaisesRegex(ValueError,"calibration is running"):
                        admin.handle({"action":"settings.patch","expected":digest,"values":{"fan_control":"0"}})
                    self.assertFalse(admin.handle({"action":"calibration.cancel"})["running"])
                for body in ({"action":"calibration.start","expected":digest,"command":"anything"},
                             {"action":"calibration.cancel","unit":"sshd"}):
                    with self.assertRaises(ValueError): admin.handle(body)

    def test_action_boundary_and_private_settings(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            config = root / "fan.cfg"
            config.write_text('fan_control="0"\nmqtt_pass="secret"\n')
            admin = object.__new__(module["Admin"])
            admin.settings = root; admin.release = root; admin.digest = "0" * 64
            admin.unit_state = lambda name: "inactive"
            with patch.dict(module["support"], {"command": lambda *args: [], "protected": lambda p, **kwargs: Path(p)}):
                status = admin.handle({"action":"status"})
                self.assertNotIn("mqtt_pass", status["settings"])
                self.assertNotIn("secret", str(status))
                self.assertTrue(status["settings"]["mqtt_password_set"])
                for bad in ({"action":"exec","cmd":"reboot"}, {"action":"service.start","service":"sshd","expected":status["settings_sha256"]},
                            {"action":"settings.rollback","backup":"../../etc/passwd","expected":status["settings_sha256"]},
                            {"action":"status","path":"/etc/shadow"}, {"action":"settings.patch","values":{"fan_control":"1"},"expected":"stale"}):
                    with self.assertRaises(ValueError): admin.handle(bad)
                result = admin.handle({"action":"settings.patch","values":{"mqtt_host":"localhost","mqtt_control":"1"},"expected":status["settings_sha256"]})
                self.assertEqual(module["values"](config.read_bytes())["mqtt_pass"], "secret")
                self.assertTrue(result["changed"])
                admin.handle({"action":"settings.rollback","backup":result["backup"],"expected":result["settings_sha256"]})
                self.assertEqual(config.read_text(), 'fan_control="0"\nmqtt_pass="secret"\n')
                with self.assertRaisesRegex(ValueError, "enable"):
                    admin.start("fan")

    def test_led_settings_and_rollback(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); (root / "fan.cfg").write_text('fan_control="0"\n')
            admin = object.__new__(module["Admin"])
            admin.settings = root; admin.release = root; admin.digest = "0" * 64
            admin.unit_state = lambda name: "inactive"
            with patch.dict(module["support"], {"command": lambda *args: [], "protected": lambda p, **kwargs: Path(p)}):
                status = admin.status()
                updated = admin.handle({"action":"led.patch","values":{"mode":"manual","power_brightness":"90","night_start":"22:00"},"expected":status["led_sha256"]})
                self.assertEqual(updated["led_settings"]["power_brightness"], "90")
                with self.assertRaises(ValueError):
                    admin.handle({"action":"led.patch","values":{"mode":"status"},"expected":status["led_sha256"]})
                admin.handle({"action":"led.rollback","backup":updated["led_backups"][0],"expected":updated["led_sha256"]})
                self.assertEqual((root / "leds.cfg").read_bytes(), b"")
                for service in ("led", "button"):
                    with self.assertRaisesRegex(ValueError, "enable"): admin.start(service)
        for invalid in ({"command":"reboot"},{"night_start":"25:00"},{"power_brightness":"256"},
                        {"mode":"status","fx_name":"rainbow","fx_leds":"disk1"},
                        {"power_color":"256 0 0"}, {"power_on":"65536"}, {"fx_speed":"5"},
                        {"fx_leds":"power,--bus"}, {"disk_color_mode":"invalid"}):
            with self.assertRaises(ValueError): module["validate_led"](invalid)

    def test_led_upstream_defaults(self):
        values = {"mode":"manual", "power_color":"", "power_effect":"", "power_on":"",
                  "fx_leds":"", "fx_speed":"", "standby_level":"", "disk_color_mode":"temperature"}
        self.assertEqual(module["validate_led"](values), values)
        self.assertEqual(module["validate_led"]({"power_color":"0 128 255", "power_off":"65535"}),
                         {"power_color":"0 128 255", "power_off":"65535"})

    def test_original_ui_reads_remain_available_during_calibration(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/'fan.cfg').write_text('fan_control="1"\n')
            admin=object.__new__(module['Admin']);admin.settings=root;admin.release=root;admin.digest='0'*64
            with patch.dict(module['support'],{'command':lambda *a:[]}), patch.dict(module['calibration'],{'active':lambda:True}), patch.dict(module['helpers'],{'input_choices':lambda *a:{'command':a[-1]},'led_view':lambda *a:{'command':a[-1]}}):
                for action,command in [('ui.config','ui-config'),('ui.led','status-readonly'),('ui.bays','bays')]:
                    self.assertEqual(admin.handle({'action':action}),{'command':command,**({'settings_saved':False} if action=='ui.led' else {})})
                    with self.assertRaises(ValueError):admin.handle({'action':action,'command':'on'})

    def test_input_list_is_fixed_read_only_action(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); (root / "fan.cfg").write_text('fan_control="0"\n')
            admin = object.__new__(module["Admin"])
            admin.settings = root; admin.release = root; admin.digest = "0" * 64
            report = {"ok":True,"options":[],"disks":[],"groups":{}}
            with patch.dict(module["support"], {"command": lambda *args: []}), patch.dict(module["helpers"], {"input_choices": lambda *args: report}):
                self.assertEqual(admin.handle({"action":"inputs.list"}), report)
                with self.assertRaisesRegex(ValueError, "unknown action"):
                    admin.handle({"action":"inputs.list","spec":"script:foo"})
            self.assertEqual((root / "fan.cfg").read_text(), 'fan_control="0"\n')

    def test_input_test_dispatch_and_calibration_guard(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); (root / 'fan.cfg').write_text('fan_control="0"\n')
            admin = object.__new__(module['Admin']); admin.settings=root; admin.release=root; admin.digest='0'*64
            with patch.dict(module['support'], {'command': lambda *args: []}), patch.dict(module['calibration'], {'active':lambda:False}), patch.dict(module['helpers'], {'input_test':lambda *args: {'spec':args[-1],'reading':42}}):
                self.assertEqual(admin.handle({'action':'inputs.test','spec':'script:probe'})['spec'],'script:probe')
                with self.assertRaises(ValueError): admin.handle({'action':'inputs.test','spec':'cpu','command':'id'})
            with patch.dict(module['support'], {'command':lambda *args: []}), patch.dict(module['calibration'], {'active':lambda:True}):
                with self.assertRaisesRegex(ValueError,'calibration is running'): admin.handle({'action':'inputs.test','spec':'cpu'})
            self.assertEqual((root / 'fan.cfg').read_text(),'fan_control="0"\n')

    def test_config_validation(self):
        patch_config = module["patch_config"]
        for values in ({"mqtt_host":'x"\nfan_control="1'}, {"script":"id"}, {"mqtt_port":"0"}, {"mqtt_port":"65536"},
                       {"mqtt_interval":"1"}, {"mqtt_tls":"true"}, {"mqtt_name":"../x"}, {"mqtt_pass":None}, {"panel_power_hold":"nan"}, {"panel_power_hold":"3.1"}, {"native_led_enabled":"true"}):
            with self.assertRaises(ValueError): patch_config(b"", values)
        self.assertEqual(module["values"](patch_config(b'mqtt_pass="old"\n', {"mqtt_pass":""}))["mqtt_pass"], "")


if __name__ == "__main__":
    unittest.main()
