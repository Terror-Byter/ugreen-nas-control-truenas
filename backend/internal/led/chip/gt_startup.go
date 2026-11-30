package chip

import (
	"errors"
	"fmt"
)

// GT firmware can keep its autonomous startup chase across acknowledged writes.
// Only the exact startup power state, after both formats failed readback, permits
// a handoff. Reads and already working controls never initialize the controller.
func recoverGTStartup(b ledBus, name string, id, command byte, params [4]byte) error {
	initializer, ok := b.(interface{ initializeGT() (bool, error) })
	if !ok || getLayout() != "gt" {
		return errStateMismatch
	}
	before, err := b.status("power")
	if err != nil {
		return err
	}
	if before.Mode != "on" || before.Brightness != 180 || before.Color != "255 255 255" || before.OnMs != 0 || before.OffMs != 0 {
		return errStateMismatch
	}
	started, initErr := initializer.initializeGT()
	if !started {
		return errors.Join(errStateMismatch, initErr)
	}
	// Initialization ends the controller-wide startup chase. Preserve the power
	// setting before applying the requested command; native status policy owns the
	// other indicators after handoff. A failed/partial initialization also restores.
	restoreErr := restoreGTStartupPower(b, before)
	if initErr != nil || restoreErr != nil {
		return fmt.Errorf("GT startup handoff: %w", errors.Join(initErr, restoreErr))
	}
	return changeAndVerify(b, b.change, name, id, command, params)
}

func restoreGTStartupPower(b ledBus, before ledStatus) error {
	var failures []error
	for _, step := range []struct {
		command byte
		params  [4]byte
	}{
		{cmdColor, [4]byte{255, 255, 255, 0}},
		{cmdOnOff, [4]byte{1, 0, 0, 0}},
		{cmdBrightness, [4]byte{180, 0, 0, 0}},
	} {
		if err := changeAndVerify(b, b.change, "power", 0, step.command, step.params); err != nil {
			failures = append(failures, err)
		}
	}
	after, err := b.status("power")
	if err != nil {
		failures = append(failures, err)
	} else if after != before {
		failures = append(failures, errors.New("startup power state was not restored"))
	}
	return errors.Join(failures...)
}
