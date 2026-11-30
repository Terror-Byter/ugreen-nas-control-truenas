package fan

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// Callers hold the shared hardware lock.
// Each EC transaction also takes the upstream cooperative EC lock.
func guardedGTController(model string, ports Ports) (*EC, error) {
	if model != "DXP4800 GT" {
		return nil, fmt.Errorf("unsupported model %q", model)
	}
	devices, err := os.ReadDir(acpiDevicesDir)
	if err != nil {
		return nil, err
	}
	for _, device := range devices {
		if strings.HasPrefix(device.Name(), "PNP0C09:") {
			_, err := os.Lstat(filepath.Join(acpiDevicesDir, device.Name(), "driver"))
			if err == nil {
				return nil, errors.New("kernel driver owns the ACPI embedded controller")
			}
			if !errors.Is(err, os.ErrNotExist) {
				return nil, err
			}
		}
	}
	return DetectEC(ports)
}

func GTTachometers(model string, ports Ports) (map[string]int, error) {
	ec, err := guardedGTController(model, ports)
	if err != nil {
		return nil, err
	}
	return gtSpeeds(ec)
}

func gtSpeeds(ec *EC) (map[string]int, error) {
	speeds := make(map[string]int, 2)
	for _, ch := range ec.Outputs() {
		speed, err := ec.RPM(ch)
		if err != nil {
			return nil, err
		}
		if speed > 30000 {
			return nil, fmt.Errorf("implausible %s tachometer count %d", ch.ID, speed)
		}
		speeds[ch.ID] = speed
	}
	return speeds, nil
}

// GTControlState reports the controller flags without taking control or feeding the watchdog.
type GTControlState struct {
	Automatic     map[string]bool `json:"firmware_curve"`
	DutyPercent   map[string]int  `json:"duty_percent,omitempty"`
	WatchdogArmed bool            `json:"watchdog_armed"`
}

func ReadGTControlState(model string, ports Ports) (GTControlState, error) {
	ec, err := guardedGTController(model, ports)
	if err != nil {
		return GTControlState{}, err
	}
	return gtControlState(ec)
}

type GTSample struct {
	RPM     map[string]int  `json:"rpm"`
	Control *GTControlState `json:"control,omitempty"`
	Board   *int            `json:"board_celsius,omitempty"`
	ChipCPU *int            `json:"chip_cpu_celsius,omitempty"`
}

// GTTelemetry detects the GT once and samples its independent read-only channels.
func GTTelemetry(model string, ports Ports) (GTSample, error) {
	ec, err := guardedGTController(model, ports)
	if err != nil {
		return GTSample{}, err
	}
	speeds, err := gtSpeeds(ec)
	if err != nil {
		return GTSample{}, err
	}
	sample := GTSample{RPM: speeds, Board: ec.BoardTemp(), ChipCPU: ec.temp(ecRegCPUTemp)}
	if state, err := gtControlState(ec); err == nil {
		sample.Control = &state
	}
	return sample, nil
}

func gtControlState(ec *EC) (GTControlState, error) {
	armed, err := ec.WatchdogArmed()
	if err != nil {
		return GTControlState{}, err
	}
	state := GTControlState{Automatic: make(map[string]bool), WatchdogArmed: armed, DutyPercent: make(map[string]int)}
	for _, ch := range ec.Outputs() {
		duty, auto, err := ec.PWM(ch)
		if err != nil {
			return GTControlState{}, err
		}
		state.Automatic[ch.ID] = auto
		if !auto || ec.AutoDutyKnown() {
			state.DutyPercent[ch.ID] = dutyToPercent(duty, ec.MaxDuty())
		}
	}
	return state, nil
}
