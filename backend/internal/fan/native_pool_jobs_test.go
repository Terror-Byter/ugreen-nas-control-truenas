package fan

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestNativePoolJobExpiryAndRules(t *testing.T) {
	path := filepath.Join(t.TempDir(), "status.json")
	write := func(s string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(s), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	probe := &jobProbe{nativePath: path, pgrep: func() bool { t.Fatal("Unraid mover queried"); return false }}
	now := time.Unix(100, 0)
	for _, action := range []string{"SCRUB", "RESILVER"} {
		write(`{"schema":1,"time":90,"sources":{"pools":true},"scans":[{"action":"` + action + `","percent":10}]}`)
		state := probe.Status(now, true, true)
		if !state.PoolScan || state.Parity || state.Mover {
			t.Fatal(state)
		}
		name, job := ActiveJob(Job{Mode: "boost", Pct: 90}, Job{Mode: "floor", Pct: 60}, state)
		if name != "pool_scan" || ApplyJob(20, job) != 60 || ApplyQuiet(80, 30, 20, job) != 60 {
			t.Fatal(name, job)
		}
		if probe.Status(now, false, false).PoolScan {
			t.Fatal("disabled rule probed")
		}
		if probe.Status(time.Unix(121, 0), true, true).PoolScan {
			t.Fatal("stale activity retained")
		}
	}
	for _, value := range []string{`invalid`, `{"schema":1,"time":100,"sources":{"pools":true},"scans":[]}`, `{"schema":1,"time":100,"sources":{"pools":true},"scans":[{"action":"SCRUB","percent":101}]}`, `{"schema":1,"time":101,"sources":{"pools":true},"scans":[{"action":"SCRUB"}]}`, `{"schema":1,"time":100,"sources":{"pools":false},"scans":[{"action":"SCRUB"}]}`} {
		write(value)
		if probe.Status(now, true, true).PoolScan {
			t.Fatal(value)
		}
	}
	name, boost := ActiveJob(Job{Mode: "off"}, Job{Mode: "boost", Pct: 30}, JobStatus{PoolScan: true})
	if name != "pool_scan" || ApplyJob(90, boost) != 100 || ApplyQuiet(90, 30, 20, boost) != 60 {
		t.Fatal(name, boost)
	}
	if name, _ := ActiveJob(Job{Mode: "off"}, Job{Mode: "off"}, JobStatus{PoolScan: true}); name != "" {
		t.Fatal("disabled scan rule active")
	}
	c := cfgFrom(t, "cfg_version=\"2\"\nmode=\"custom\"\ncpu_curve=\"30:20,90:100\"\ncase_curve=\"30:20,60:100\"\njob_parity=\"floor\"\njob_parity_pct=\"60\"\n")
	p := stepOnce(newController(), c, sens(35, 30), mon3pm, JobStatus{PoolScan: true})
	if p.Job != "pool_scan" || p.Out["fan3"] < 60 || p.Drive["fan3"].Mods&ModPoolScan == 0 {
		t.Fatal(p)
	}
}
