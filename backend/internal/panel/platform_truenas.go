//go:build truenas

package panel

const platformOS = "TrueNAS"
const platformShutdownNote = "TrueNAS middleware coordinates a clean system shutdown."
const notifyScript = "/usr/bin/logger"

func platformShutdownCommand() []string {
	return []string{"/bin/midclt", "call", "system.shutdown", "UGREEN front power button held"}
}
func platformNotifyArgs(subject, text string) []string {
	return []string{"-p", "daemon.warning", "-t", "ugreen-nas-control", "--", subject + ": " + text}
}
