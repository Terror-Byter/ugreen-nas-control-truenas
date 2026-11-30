package fan

import (
	"os"
	"path/filepath"
	"testing"
)

func TestGTTachometers(t *testing.T) {
	old := acpiDevicesDir
	acpiDevicesDir = t.TempDir()
	t.Cleanup(func() { acpiDevicesDir = old })
	ports := newFakeEC()
	got, err := GTTachometers("DXP4800 GT", ports)
	if err != nil || got["fan1"] != 977 || got["fan3"] != 731 || len(got) != 2 || len(ports.writes) != 0 {
		t.Fatalf("sample %v, writes %v, error %v", got, ports.writes, err)
	}
	sample, err := GTTelemetry("DXP4800 GT", ports)
	if err != nil || sample.Control == nil || len(sample.Control.DutyPercent) != 0 || *sample.Board != 41 || *sample.ChipCPU != 57 || len(ports.writes) != 0 {
		t.Fatalf("unexpected sample %#v or writes %v: %v", sample, ports.writes, err)
	}
	ports.regs[0xb0], ports.regs[0x5f] = 1, 0xff
	sample, err = GTTelemetry("DXP4800 GT", ports)
	if err != nil || sample.Board != nil || sample.Control.DutyPercent["fan1"] != dutyToPercent(38, ecMaxDuty) || len(ports.writes) != 0 {
		t.Fatalf("manual channel or missing sensor: %#v, %v", sample, err)
	}
	state, err := ReadGTControlState("DXP4800 GT", ports)
	if err != nil || len(state.Automatic) != 2 || len(ports.writes) != 0 {
		t.Fatalf("read-only control state %v, writes %v, error %v", state, ports.writes, err)
	}
	if _, err := GTTachometers("DXP2800 GT", nil); err == nil {
		t.Fatal("accepted another model")
	}
	dir := filepath.Join(acpiDevicesDir, "PNP0C09:00")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("/driver", filepath.Join(dir, "driver")); err != nil {
		t.Fatal(err)
	}
	if _, err := GTTachometers("DXP4800 GT", nil); err == nil {
		t.Fatal("accepted bound ACPI controller")
	}
}
