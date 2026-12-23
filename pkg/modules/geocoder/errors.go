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
	"net/http"

	"code.vikunja.io/api/pkg/web"
)

// ErrGeocoderUnavailable is returned when the geocoder could not answer a search.
type ErrGeocoderUnavailable struct {
	Err error
}

func (err *ErrGeocoderUnavailable) Error() string {
	return "the geocoder is not available: " + err.Err.Error()
}

func (err *ErrGeocoderUnavailable) Unwrap() error {
	return err.Err
}

// ErrCodeGeocoderUnavailable holds the unique world-error code of this error
const ErrCodeGeocoderUnavailable = 21004

// HTTPError holds the http error description
func (*ErrGeocoderUnavailable) HTTPError() web.HTTPError {
	return web.HTTPError{
		HTTPCode: http.StatusBadGateway,
		Code:     ErrCodeGeocoderUnavailable,
		Message:  "The address search is currently not available. Please try again later.",
	}
}

// ErrGeocoderRateLimited is returned when there are more searches than the geocoder allows.
type ErrGeocoderRateLimited struct{}

func (*ErrGeocoderRateLimited) Error() string {
	return "too many requests to the geocoder"
}

// ErrCodeGeocoderRateLimited holds the unique world-error code of this error
const ErrCodeGeocoderRateLimited = 21005

// HTTPError holds the http error description
func (*ErrGeocoderRateLimited) HTTPError() web.HTTPError {
	return web.HTTPError{
		HTTPCode: http.StatusTooManyRequests,
		Code:     ErrCodeGeocoderRateLimited,
		Message:  "Too many address searches at the moment. Please try again in a few seconds.",
	}
}
