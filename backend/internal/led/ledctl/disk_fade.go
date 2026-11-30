package ledctl

import (
	"fmt"
	"math"
	"strings"
	"time"
)

const diskColorFadeDuration = 1500 * time.Millisecond

type diskColorFade struct {
	start    time.Time
	from, to [3]int
	target   string
}

func newDiskColorFade(current, target string, now time.Time) (diskColorFade, bool) {
	kind, color, brightness := parseWanted(current)
	nextKind, nextColor, nextBrightness := parseWanted(target)
	if (kind != "steady" && kind != "pulse") || kind != nextKind || brightness != nextBrightness || color == nextColor {
		return diskColorFade{}, false
	}
	fade := diskColorFade{start: now, target: target}
	for i, value := range []string{color, nextColor} {
		dst := &fade.from
		if i == 1 {
			dst = &fade.to
		}
		if n, err := fmt.Sscan(value, &dst[0], &dst[1], &dst[2]); n != 3 || err != nil {
			return diskColorFade{}, false
		}
	}
	return fade, true
}

func (f diskColorFade) frame(now time.Time) (string, bool) {
	fraction := min(1, max(0, float64(now.Sub(f.start))/float64(diskColorFadeDuration)))
	fraction = fraction * fraction * (3 - 2*fraction)
	c := [3]int{}
	for i := range c {
		c[i] = int(math.Round(float64(f.from[i]) + float64(f.to[i]-f.from[i])*fraction))
	}
	return fmt.Sprintf("%d %d %d", c[0], c[1], c[2]), fraction >= 1
}

func (c *Ctl) updateDiskFade(led string, applied *string, fade *diskColorFade, now time.Time) {
	if fade.target == "" {
		return
	}
	kind, previous, brightness := parseWanted(*applied)
	color, done := fade.frame(now)
	if previous != color {
		// RGB only, so an ongoing activity blink or standby pulse is not reset.
		rc := 1
		c.quiet(func() { rc = c.tool(append([]string{"set", led, "color"}, strings.Fields(color)...)...) })
		if rc != 0 {
			return
		}
		*applied = kind + "|" + color + "|" + brightness
	}
	if done {
		*fade = diskColorFade{}
	}
}
