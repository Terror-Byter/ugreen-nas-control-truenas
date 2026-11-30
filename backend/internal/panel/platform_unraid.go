//go:build !truenas

package panel

const platformOS = "Unraid"
const platformShutdownNote = "Unraid stops the array and shuts down."
const notifyScript = "/usr/local/emhttp/webGui/scripts/notify"

func platformShutdownCommand() []string { return []string{"/sbin/poweroff", "-n"} }
func platformNotifyArgs(subject, text string) []string {
	return []string{"-e", "UGREEN NAS Control", "-s", subject, "-d", text, "-i", "warning"}
}
