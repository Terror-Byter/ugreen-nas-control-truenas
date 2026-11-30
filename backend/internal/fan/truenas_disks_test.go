//go:build truenas

package fan

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestTrueNASDiskCache(t *testing.T) {
	dir := t.TempDir()
	block := filepath.Join(dir, "sda")
	if err := os.Mkdir(block, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(block, "diskseq"), []byte("14"), 0600); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "disks.json")
	rows := `[{"device":"sda","diskseq":14,"observed":955,"celsius":58},
		{"device":"sda","diskseq":13,"observed":955,"celsius":88},
		{"device":"sda","diskseq":14,"observed":399,"celsius":99},
		{"device":"sda","diskseq":14,"observed":1001,"celsius":111}]`
	if err := os.WriteFile(path, []byte(rows), 0600); err != nil {
		t.Fatal(err)
	}
	cpu := 50
	s := Sensors{CPU: &cpu, Disks: cachedTrueNASDisks(path, dir, 1000)}
	if len(s.Disks) != 1 || *s.Disks[0].Temp != 58 {
		t.Fatalf("disks: %+v", s.Disks)
	}
	d := Decide(defaultConfig(), s)
	if d.Failsafe != "disk_hot" || d.Case != 100 || d.CPU != 100 {
		t.Fatalf("decision: %+v", d)
	}
}

func TestTrueNASDiskCacheBoundariesAndRecovery(t *testing.T) {
	dir := t.TempDir()
	block := filepath.Join(dir, "sda")
	if err := os.MkdirAll(filepath.Join(block, "queue"), 0o700); err != nil {
		t.Fatal(err)
	}
	write := func(path, value string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(value), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Join(block, "diskseq"), "14")
	write(filepath.Join(block, "queue", "rotational"), "1")
	path := filepath.Join(dir, "disks.json")
	write(path, `[{"device":"sda","diskseq":14,"observed":400,"celsius":58}]`)
	if rows := cachedTrueNASDisks(path, dir, 1000); len(rows) != 1 || !rows[0].HDD {
		t.Fatalf("freshness boundary lost valid HDD: %+v", rows)
	}
	if rows := cachedTrueNASDisks(path, dir, 1001); len(rows) != 0 {
		t.Fatalf("expired observation retained: %+v", rows)
	}
	write(filepath.Join(block, "diskseq"), "15")
	if rows := cachedTrueNASDisks(path, dir, 1000); len(rows) != 0 {
		t.Fatalf("replaced disk inherited previous temperature: %+v", rows)
	}
	write(path, `[{"device":"sda","diskseq":15,"observed":1000,"celsius":60}]`)
	if rows := cachedTrueNASDisks(path, dir, 1000); len(rows) != 1 || *rows[0].Temp != 60 {
		t.Fatalf("fresh replacement did not recover: %+v", rows)
	}
	if err := os.Remove(filepath.Join(block, "diskseq")); err != nil {
		t.Fatal(err)
	}
	if rows := cachedTrueNASDisks(path, dir, 1000); len(rows) != 0 {
		t.Fatalf("unverifiable disk identity accepted: %+v", rows)
	}
}

func TestTrueNASDiskCacheRejectsInvalidSnapshots(t *testing.T) {
	dir := t.TempDir()
	block := filepath.Join(dir, "sda")
	if err := os.Mkdir(block, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(block, "diskseq"), []byte("14"), 0o600); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "disks.json")
	for _, tc := range []struct {
		name, key string
		value     any
	}{
		{"path traversal", "device", "../sda"},
		{"partition", "device", "sda1"},
		{"NVMe", "device", "nvme0n1"},
		{"missing temperature", "celsius", nil},
		{"string temperature", "celsius", "58"},
		{"implausible temperature", "celsius", 126},
		{"zero temperature", "celsius", 0},
		{"future observation", "observed", 1001},
		{"unknown identity", "diskseq", 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			row := map[string]any{"device": "sda", "diskseq": 14, "observed": 1000, "celsius": 58}
			row[tc.key] = tc.value
			data, err := json.Marshal([]map[string]any{row})
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, data, 0o600); err != nil {
				t.Fatal(err)
			}
			if rows := cachedTrueNASDisks(path, dir, 1000); len(rows) != 0 {
				t.Fatalf("invalid disk observation accepted: %+v", rows)
			}
		})
	}
	for _, data := range []string{`[{"device":"sda"`, `{}`, `null`} {
		if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
		if rows := cachedTrueNASDisks(path, dir, 1000); len(rows) != 0 {
			t.Fatalf("invalid snapshot accepted: %s", data)
		}
	}
}

func TestOptionalHDDInputRejectsStaleAndReplacedDrives(t *testing.T) {
	dir := t.TempDir()
	write := func(path, value string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(value), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	path := filepath.Join(dir, "status.json")
	for _, name := range []string{"sda", "sdb", "sdc", "sdd"} {
		write(filepath.Join(dir, name, "diskseq"), "14")
		write(filepath.Join(dir, name, "queue", "rotational"), "1")
	}
	write(filepath.Join(dir, "sdc", "queue", "rotational"), "0")
	write(path, `{"schema":1,"time":995,"sources":{"disks":true},"disks":{
		"sda":{"rotational":true,"temperature":42,"temperature_observed":955,"temperature_diskseq":14},
		"sdb":{"rotational":true,"temperature":90,"temperature_observed":955,"temperature_diskseq":13},
		"sdc":{"rotational":true,"temperature":91,"temperature_observed":955,"temperature_diskseq":14},
		"sdd":{"rotational":true,"temperature":92,"temperature_observed":399,"temperature_diskseq":14},
		"../sda":{"rotational":true,"temperature":93,"temperature_observed":955,"temperature_diskseq":14}
	}}`)
	got := cachedHDDInput(path, dir, 1000)
	if len(got) != 1 || got[0].Name != "sda" || *got[0].Temp != 42 {
		t.Fatalf("only fresh, matching rotational disk allowed: %v", got)
	}
	if got = cachedHDDInput(path, dir, 1026); len(got) != 0 {
		t.Fatalf("stale publisher snapshot was accepted: %v", got)
	}
	for _, sample := range []string{
		`{"schema":2,"time":995,"sources":{"disks":true},"disks":{"sda":{"rotational":true,"temperature":42,"temperature_observed":955,"temperature_diskseq":14}}}`,
		`{"schema":1,"time":995,"sources":{"disks":true},"disks":{"sda":{"rotational":true,"temperature":42,"temperature_observed":998,"temperature_diskseq":14}}}`,
	} {
		write(path, sample)
		if got := cachedHDDInput(path, dir, 1000); len(got) != 0 {
			t.Errorf("inconsistent snapshot was accepted: %v", got)
		}
	}
}
