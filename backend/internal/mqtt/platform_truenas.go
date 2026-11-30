//go:build truenas

package mqtt

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"time"

	"github.com/ugreen-nas-control/ugreen-nas-control/internal/fan"
)

// Existing MQTT opt-ins also govern the corresponding native TrueNAS operations.
func platformConfig(c Config) Config { return c }

func platformCollector(c *collector) {
	c.live = func() fan.Live {
		live := fan.Live{Sensors: fan.ReadSensors(), Info: fan.ReadInfo()}
		now := time.Now()
		if state := fan.ReadDaemonState(now); state != nil && state.Time <= now.Unix() {
			live.FanControl = state.Mode != "bios"
		}
		data, err := os.ReadFile("/run/ugreen-nas-monitor/tach.json")
		if err == nil {
			live.Fans = nativeFans(data, time.Now().Unix())
		}
		return live
	}
}

func nativeFans(data []byte, now int64) []fan.FanStatus {
	var sample struct {
		Model   string         `json:"model"`
		Time    int64          `json:"sample_time"`
		RPM     map[string]int `json:"rpm"`
		Control struct {
			Firmware map[string]bool `json:"firmware_curve"`
		} `json:"control"`
	}
	if json.Unmarshal(data, &sample) != nil || sample.Model != "DXP4800 GT" || sample.Time > now || sample.Time < now-15 {
		return nil
	}
	var out []fan.FanStatus
	for _, channel := range []struct{ id, role string }{{"fan1", "cpu"}, {"fan3", "case"}} {
		rpm, found := sample.RPM[channel.id]
		auto, controlKnown := sample.Control.Firmware[channel.id]
		if !found || !controlKnown || rpm < 0 || rpm > 30000 {
			return nil
		}
		out = append(out, fan.FanStatus{ID: channel.id, Role: channel.role, RPM: rpm, Auto: auto})
	}
	return out
}

func platformState(s PubState) PubState {
	s.Platform = "truenas"
	s.Unavailable = []string{"parity"}
	s.Unraid, s.Parity = "", nil
	s.Storage, s.PoolActivity = nativeStorage(time.Now())
	if s.Storage == nil {
		s.Unavailable = append(s.Unavailable, "storage")
	}
	return s
}

// Query through the local middleware socket; no stored API credentials or shell.
func nativeQuery(method string, result any) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	data, err := exec.CommandContext(ctx, "/bin/midclt", "call", method).Output()
	if err != nil {
		return err
	}
	return json.Unmarshal(data, result)
}

type nativeApp struct {
	Name    string `json:"name"`
	Custom  bool   `json:"custom_app"`
	Upgrade bool   `json:"upgrade_available"`
	Images  bool   `json:"image_updates_available"`
	Version string `json:"version"`
	Latest  string `json:"latest_version"`
}

func nativeAppUpdates(apps []nativeApp) []Update {
	out := []Update{}
	for _, app := range apps {
		if !containerNameRe.MatchString(app.Name) {
			continue
		}
		if app.Custom && app.Images {
			out = append(out, Update{Kind: "container", Name: app.Name, From: app.Version})
		} else if !app.Custom && app.Upgrade {
			out = append(out, Update{Kind: "plugin", Name: app.Name, From: app.Version, To: app.Latest})
		}
	}
	return out
}

func platformUpdates() []Update {
	var apps []nativeApp
	if err := nativeQuery("app.query", &apps); err != nil {
		logf("TrueNAS app updates unavailable: %v", err)
		return nil
	}
	out := nativeAppUpdates(apps)
	var status struct {
		Code   string `json:"code"`
		Status struct {
			New *struct {
				Version string `json:"version"`
			} `json:"new_version"`
		} `json:"status"`
	}
	if err := nativeQuery("update.status", &status); err != nil {
		logf("TrueNAS OS update status unavailable: %v", err)
	} else if status.Code == "NORMAL" && status.Status.New != nil && status.Status.New.Version != "" {
		out = append(out, Update{Kind: "system", Name: "TrueNAS", To: status.Status.New.Version})
	}
	return out
}

type nativeAlert struct {
	Level     string `json:"level"`
	Formatted string `json:"formatted"`
	Dismissed bool   `json:"dismissed"`
	Class     string `json:"klass"`
}

func nativeAlerts(alerts []nativeAlert) []Notification {
	out := []Notification{}
	for _, alert := range alerts {
		if alert.Dismissed {
			continue
		}
		level := "normal"
		switch alert.Level {
		case "WARNING":
			level = "warning"
		case "ERROR", "CRITICAL", "ALERT", "EMERGENCY":
			level = "alert"
		}
		out = append(out, Notification{Level: level, Title: alert.Class, Text: alert.Formatted})
		if len(out) == 20 {
			break
		}
	}
	return out
}

func platformNotifications(_ time.Time) []Notification {
	var alerts []nativeAlert
	if err := nativeQuery("alert.list", &alerts); err != nil {
		logf("TrueNAS alerts unavailable: %v", err)
		return nil
	}
	return nativeAlerts(alerts)
}

func platformCommander(c *commander) { c.plan = c.nativeJobs }

func (c *commander) nativeJobs(cmd command) ([]job, string) {
	switch cmd.Cmd {
	case "reboot", "shutdown":
		if !c.cfg.Control {
			return nil, "remote control is switched off"
		}
		return []job{{cmd.Cmd, []string{"/bin/midclt", "call", "system." + cmd.Cmd, "UGREEN NAS Control MQTT request"}}}, ""
	case "update":
		if cmd.Target != "plugin" && cmd.Target != "container" && cmd.Target != "containers" && cmd.Target != "app" {
			return nil, "only app and container updates can be installed this way"
		}
		var jobs []job
		for _, update := range c.updates() {
			if cmd.Target != "containers" && update.Name != cmd.Name {
				continue
			}
			if !containerNameRe.MatchString(update.Name) {
				continue
			}
			switch update.Kind {
			case "plugin":
				if cmd.Target != "plugin" && cmd.Target != "app" {
					continue
				}
				if !c.cfg.ControlUpdates {
					return nil, "updates from the display are switched off"
				}
				jobs = append(jobs, job{update.Name, []string{"/bin/midclt", "call", "--job", "app.upgrade", update.Name}})
			case "container":
				if cmd.Target != "container" && cmd.Target != "containers" && cmd.Target != "app" {
					continue
				}
				if !c.cfg.ControlContainers {
					return nil, "container updates from the display are switched off"
				}
				jobs = append(jobs, job{update.Name, []string{"/bin/midclt", "call", "--job", "app.pull_images", update.Name}})
			}
		}
		if len(jobs) == 0 {
			return nil, "no such update"
		}
		return jobs, ""
	default:
		return nil, fmt.Sprintf("unknown command: %s", cmd.Cmd)
	}
}
