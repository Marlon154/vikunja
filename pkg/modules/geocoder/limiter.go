// Vikunja is a to-do list application to facilitate your life.
// Copyright 2018-present Vikunja and contributors. All rights reserved.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

package geocoder

import (
	"context"
	"time"

	"code.vikunja.io/api/pkg/modules/keyvalue"
)

const slotKey = "geocoder_slot"

// limiter spaces out requests by at least the interval. The slot lives in the keyvalue store, so that
// multiple Vikunja processes sharing one redis also share the limit.
type limiter struct {
	interval time.Duration
	maxWait  time.Duration
	// Lets only one search per process poll for the slot, in the order they came in.
	turn chan struct{}
}

func newLimiter(interval time.Duration, maxWait time.Duration) *limiter {
	return &limiter{
		interval: interval,
		maxWait:  maxWait,
		turn:     make(chan struct{}, 1),
	}
}

// wait returns once the caller has a slot, or without taking one as soon as unneeded reports true.
func (l *limiter) wait(ctx context.Context, unneeded func() bool) error {
	ctx, cancel := context.WithTimeoutCause(ctx, l.maxWait, &ErrGeocoderRateLimited{})
	defer cancel()

	select {
	case l.turn <- struct{}{}:
		defer func() { <-l.turn }()
	case <-ctx.Done():
		return context.Cause(ctx)
	}

	ticker := time.NewTicker(l.interval / 10)
	defer ticker.Stop()
	for {
		if unneeded() {
			return nil
		}

		// The key expires one interval after the first increment, whoever creates it has the slot.
		count, err := keyvalue.IncrByWithTTL(slotKey, 1, l.interval)
		if err != nil {
			return err
		}
		if count == 1 {
			return nil
		}

		select {
		case <-ticker.C:
		case <-ctx.Done():
			return context.Cause(ctx)
		}
	}
}
