// gt-tach collects a single DXP4800 GT tachometer sample on the host.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/ugreen-nas-control/ugreen-nas-control/internal/fan"
	"github.com/ugreen-nas-control/ugreen-nas-control/internal/fsx"
	"github.com/ugreen-nas-control/ugreen-nas-control/internal/hw"
)

func run(args []string) error {
	publish := len(args) == 1 && args[0] == "--publish"
	inspect := len(args) == 1 && args[0] == "--inspect"
	if len(args) != 0 && !publish && !inspect {
		return errors.New("usage: gt-tach [--publish | --inspect]")
	}
	model := hw.ProductName(hw.DMIDir)
	if model != "DXP4800 GT" {
		return fmt.Errorf("unsupported model %q", model)
	}
	return hw.WithLock(func() error {
		ports, err := hw.OpenPorts()
		if err != nil {
			return err
		}
		defer func() { _ = ports.Close() }()
		if inspect {
			state, err := fan.ReadGTControlState(model, ports)
			if err != nil {
				return err
			}
			return json.NewEncoder(os.Stdout).Encode(state)
		}
		readings, err := fan.GTTelemetry(model, ports)
		if err != nil {
			return err
		}
		sample := struct {
			Model string `json:"model"`
			Time  int64  `json:"sample_time"`
			fan.GTSample
		}{model, time.Now().Unix(), readings}
		data, err := json.Marshal(sample)
		if err != nil {
			return err
		}
		data = append(data, '\n')
		if publish {
			return fsx.WriteFile("/run/ugreen-nas-monitor/tach.json", data, 0o644)
		}
		_, err = os.Stdout.Write(data)
		return err
	})
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
