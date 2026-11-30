//go:build truenas

package mqtt

import (
	"sync"
	"time"
)

type nativePool struct {
	Name      string `json:"name"`
	Size      int64  `json:"size"`
	Allocated int64  `json:"allocated"`
	Free      int64  `json:"free"`
	Scan      struct {
		Function string  `json:"function"`
		State    string  `json:"state"`
		Percent  float64 `json:"percentage"`
		ETA      *int64  `json:"total_secs_left"`
	} `json:"scan"`
}

func nativePoolState(pools []nativePool) (*PubStorage, []PoolActivity) {
	storage := &PubStorage{Pools: []PubSpace{}}
	activities := []PoolActivity{}
	for _, pool := range pools {
		if pool.Name == "" || pool.Size < 0 || pool.Allocated < 0 || pool.Free < 0 || pool.Allocated > pool.Size || pool.Free > pool.Size {
			continue
		}
		storage.Pools = append(storage.Pools, PubSpace{Name: pool.Name, FS: "zfs", Size: pool.Size, Used: pool.Allocated, Free: pool.Free})
		if pool.Scan.State == "SCANNING" && (pool.Scan.Function == "SCRUB" || pool.Scan.Function == "RESILVER") && pool.Scan.Percent >= 0 && pool.Scan.Percent <= 100 {
			activities = append(activities, PoolActivity{Pool: pool.Name, Action: pool.Scan.Function, Percent: pool.Scan.Percent, ETA: pool.Scan.ETA})
		}
	}
	return storage, activities
}

// Pool queries are relatively expensive; share a short cache across publishes.
// A failed refresh clears previous data rather than reporting it indefinitely.
var poolCache struct {
	sync.Mutex
	at         time.Time
	storage    *PubStorage
	activities []PoolActivity
}

func nativeStorage(now time.Time) (*PubStorage, []PoolActivity) {
	poolCache.Lock()
	defer poolCache.Unlock()
	if age := now.Sub(poolCache.at); !poolCache.at.IsZero() && age >= 0 && age < 30*time.Second {
		return poolCache.storage, poolCache.activities
	}
	poolCache.at = now
	poolCache.storage, poolCache.activities = nil, nil
	var pools []nativePool
	if err := nativeQuery("pool.query", &pools); err != nil {
		logf("TrueNAS storage unavailable: %v", err)
		return nil, nil
	}
	poolCache.storage, poolCache.activities = nativePoolState(pools)
	return poolCache.storage, poolCache.activities
}
