package chip

import (
	"bytes"
	"errors"
	"testing"
)

type gtStartupBus struct {
	*blinkResetBus
	initialized     bool
	initializations int
	writeCalls      int
	refuse          bool
	initError       error
	restoreError    bool
	ignoreTarget    bool
}

func (b *gtStartupBus) change(id, command byte, params [4]byte) error {
	b.writeCalls++
	if !b.initialized || b.ignoreTarget && command == cmdBrightness && params[0] == 20 {
		return nil
	}
	return b.blinkResetBus.change(id, command, params)
}
func (b *gtStartupBus) changeGTBigEndian(id, command byte, params [4]byte) error {
	return b.change(id, command, params)
}
func (b *gtStartupBus) initializeGT() (bool, error) {
	b.initializations++
	if b.refuse {
		return false, b.initError
	}
	b.initialized = true
	b.brightness[0] = 255
	if b.restoreError {
		b.failWrite = cmdBrightness
	}
	return true, b.initError
}
func startupBus() *gtStartupBus {
	return &gtStartupBus{blinkResetBus: &blinkResetBus{
		brightness: map[byte]int{0: 180, 2: 42},
		color:      map[byte]string{0: "255 255 255", 2: "255 255 255"},
		mode:       map[byte]string{0: "on", 2: "on"},
	}}
}

func TestGTStartupRecovery(t *testing.T) {
	old := getLayout()
	t.Cleanup(func() { SetLayout(old) })
	SetLayout("gt")
	initFailure := errors.New("partial startup failure")
	for _, tc := range []struct {
		name           string
		alter          func(*gtStartupBus)
		wantInit       int
		wantBrightness int
		wantError      bool
	}{
		{name: "cold controller", wantInit: 1, wantBrightness: 20},
		{name: "already initialized", alter: func(b *gtStartupBus) { b.initialized = true }, wantBrightness: 20},
		{name: "custom brightness", alter: func(b *gtStartupBus) { b.brightness[0] = 90 }, wantBrightness: 90, wantError: true},
		{name: "custom color", alter: func(b *gtStartupBus) { b.color[0] = "0 0 255" }, wantBrightness: 180, wantError: true},
		{name: "read failure", alter: func(b *gtStartupBus) { b.failRead = true }, wantBrightness: 180, wantError: true},
		{name: "identity refused", alter: func(b *gtStartupBus) { b.refuse = true; b.initError = initFailure }, wantInit: 1, wantBrightness: 180, wantError: true},
		{name: "partial initialization restores power", alter: func(b *gtStartupBus) { b.initError = initFailure }, wantInit: 1, wantBrightness: 180, wantError: true},
		{name: "restoration failure reported", alter: func(b *gtStartupBus) { b.restoreError = true }, wantInit: 1, wantBrightness: 255, wantError: true},
		{name: "retry remains bounded", alter: func(b *gtStartupBus) { b.ignoreTarget = true }, wantInit: 1, wantBrightness: 180, wantError: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b := startupBus()
			if tc.alter != nil {
				tc.alter(b)
			}
			err := changeVerified(b, "power", 0, cmdBrightness, [4]byte{20})
			if (err != nil) != tc.wantError {
				t.Fatalf("error=%v", err)
			}
			if b.initializations != tc.wantInit || b.brightness[0] != tc.wantBrightness {
				t.Fatalf("initializations=%d brightness=%d", b.initializations, b.brightness[0])
			}
			if b.initError != nil && !errors.Is(err, initFailure) {
				t.Fatalf("lost initialization error: %v", err)
			}
			if b.brightness[2] != 42 {
				t.Fatal("unrelated saved setting changed")
			}
		})
	}
}

func TestGTStartupRecoveryForDiskPreservesPower(t *testing.T) {
	old := getLayout()
	t.Cleanup(func() { SetLayout(old) })
	SetLayout("gt")
	b := startupBus()
	if err := changeVerified(b, "disk1", 2, cmdColor, [4]byte{0, 0, 255}); err != nil {
		t.Fatal(err)
	}
	if b.initializations != 1 || b.brightness[0] != 180 || b.color[2] != "0 0 255" {
		t.Fatalf("recovery state=%+v", b)
	}
}

func TestGTReadsNeverInitialize(t *testing.T) {
	oldBus, oldLayout := openLedBus, getLayout()
	t.Cleanup(func() { openLedBus = oldBus; SetLayout(oldLayout) })
	SetLayout("gt")
	b := startupBus()
	openLedBus = func(string, bool) (ledBus, error) { return b, nil }
	var out, errw bytes.Buffer
	if code := Run([]string{"get", "power"}, &out, &errw); code != 0 {
		t.Fatalf("exit=%d: %s", code, errw.String())
	}
	if b.initializations != 0 || b.writeCalls != 0 {
		t.Fatal("read initialized controller")
	}
}
