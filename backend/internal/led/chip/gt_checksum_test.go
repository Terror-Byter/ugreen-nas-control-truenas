package chip

import (
	"errors"
	"testing"
)

// The MCU can acknowledge an ignored packet, so an ACK alone must never select
// a checksum format or report that the requested state was applied.
type gtChecksumBus struct {
	*blinkResetBus
	fallbackCalls  int
	fallbackError  error
	ignoreFallback bool
}

func (b *gtChecksumBus) changeGTBigEndian(id, command byte, params [4]byte) error {
	b.fallbackCalls++
	if b.fallbackError != nil {
		return b.fallbackError
	}
	if b.ignoreFallback {
		return nil
	}
	b.dropWrites = 0
	return b.change(id, command, params)
}

func TestGTChecksumFallback(t *testing.T) {
	old := getLayout()
	t.Cleanup(func() { SetLayout(old) })
	for _, tc := range []struct {
		name           string
		layout         string
		dropped        int
		readError      bool
		writeError     byte
		fallbackError  error
		ignoreFallback bool
		wantFallback   bool
		wantError      bool
	}{
		{name: "ignored GT packet", layout: "gt", dropped: retries, wantFallback: true},
		{name: "working GT packet", layout: "gt"},
		{name: "other model", layout: "idx", dropped: retries},
		{name: "read failure", layout: "gt", readError: true, wantError: true},
		{name: "write failure", layout: "gt", writeError: cmdBrightness, wantError: true},
		{name: "fallback transport failure", layout: "gt", dropped: retries, fallbackError: errors.New("bus failure"), wantFallback: true, wantError: true},
		{name: "both formats ignored", layout: "gt", dropped: retries, ignoreFallback: true, wantFallback: true, wantError: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			SetLayout(tc.layout)
			b := &gtChecksumBus{blinkResetBus: &blinkResetBus{brightness: map[byte]int{0: 180, 2: 42}, dropWrites: tc.dropped, failRead: tc.readError, failWrite: tc.writeError}, fallbackError: tc.fallbackError, ignoreFallback: tc.ignoreFallback}
			err := changeVerified(b, "power", 0, cmdBrightness, [4]byte{90})
			if (err != nil) != tc.wantError {
				t.Fatalf("error = %v", err)
			}
			if (b.fallbackCalls > 0) != tc.wantFallback {
				t.Fatalf("fallback calls = %d", b.fallbackCalls)
			}
			if !tc.wantError && tc.layout == "gt" && b.brightness[0] != 90 {
				t.Fatalf("brightness = %d", b.brightness[0])
			}
			if b.brightness[2] != 42 {
				t.Fatal("unrelated channel changed")
			}
			if tc.ignoreFallback && !errors.Is(err, errStateMismatch) {
				t.Fatalf("lost mismatch error: %v", err)
			}
		})
	}
}

func TestGTEffectOnlyCachesVerifiedColors(t *testing.T) {
	old := getLayout()
	t.Cleanup(func() { SetLayout(old) })
	SetLayout("gt")
	for _, ignored := range []bool{false, true} {
		b := &gtChecksumBus{blinkResetBus: &blinkResetBus{brightness: map[byte]int{0: 180}, dropWrites: retries}, ignoreFallback: ignored}
		last, written := make([]rgb, 1), make([]bool, 1)
		color := rgb{20, 40, 60}
		writeColorsTo(b, effectOptions{leds: []string{"power"}}, []rgb{color}, last, written)
		if written[0] == ignored {
			t.Fatalf("ignored=%v: cached unverified frame or lost verified frame", ignored)
		}
		if !ignored && (last[0] != color || b.color[0] != "20 40 60") {
			t.Fatalf("color not applied: %v", b.color)
		}
	}
}
