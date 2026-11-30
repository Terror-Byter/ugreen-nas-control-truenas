package fan

import (
	"encoding/json"
	"os"
	"time"
)

// The existing parity floor/boost setting is the compatible pool-maintenance
// rule on TrueNAS. No middleware process runs on the control tick.
func nativePoolScanning(path string, now time.Time) bool {
	data, err := os.ReadFile(path)
	if err != nil || len(data) > 1<<20 {
		return false
	}
	var snapshot struct {
		Schema  int             `json:"schema"`
		Time    int64           `json:"time"`
		Sources map[string]bool `json:"sources"`
		Scans   []struct {
			Action  string  `json:"action"`
			Percent float64 `json:"percent"`
		} `json:"scans"`
	}
	if json.Unmarshal(data, &snapshot) != nil || snapshot.Schema != 1 || !snapshot.Sources["pools"] {
		return false
	}
	age := now.Unix() - snapshot.Time
	if age < 0 || age > 30 {
		return false
	}
	for _, scan := range snapshot.Scans {
		if (scan.Action == "SCRUB" || scan.Action == "RESILVER") && scan.Percent >= 0 && scan.Percent <= 100 {
			return true
		}
	}
	return false
}
