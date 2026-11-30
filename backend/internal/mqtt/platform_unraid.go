//go:build !truenas

package mqtt

import "time"

func platformConfig(c Config) Config    { return c }
func platformCollector(_ *collector)    {}
func platformState(s PubState) PubState { return s }
func platformUpdates() []Update {
	return readUpdates(pluginsBoot, pluginsFresh, dockerStatus, unraidCheck)
}
func platformNotifications(now time.Time) []Notification { return readNotifications(notifyDir, now) }

func platformCommander(_ *commander) {}
