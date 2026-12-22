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

package utils

import (
	"testing"

	"code.vikunja.io/api/pkg/config"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestEncryptForStorage(t *testing.T) {
	config.ResetForTests()
	t.Cleanup(config.ResetForTests)

	t.Run("refuses the generated secret", func(t *testing.T) {
		_, err := EncryptForStorage("test", "token")

		require.ErrorIs(t, err, ErrNoPersistentSecret)
	})

	config.ServiceSecret.Set("configured-secret")

	encrypted, err := EncryptForStorage("test", "token")
	require.NoError(t, err)

	t.Run("round trip", func(t *testing.T) {
		assert.NotContains(t, encrypted, "token")

		decrypted, err := DecryptFromStorage("test", encrypted)
		require.NoError(t, err)
		assert.Equal(t, "token", decrypted)
	})
	t.Run("the same value encrypts differently", func(t *testing.T) {
		again, err := EncryptForStorage("test", "token")
		require.NoError(t, err)

		assert.NotEqual(t, encrypted, again)
	})
	t.Run("another purpose", func(t *testing.T) {
		_, err := DecryptFromStorage("other", encrypted)

		require.ErrorIs(t, err, ErrCannotDecrypt)
	})
	t.Run("changed value", func(t *testing.T) {
		changed := []byte(encrypted)
		changed[len(encryptedValuePrefix)] ^= 1

		_, err := DecryptFromStorage("test", string(changed))
		require.ErrorIs(t, err, ErrCannotDecrypt)
	})
	t.Run("malformed values", func(t *testing.T) {
		for _, stored := range []string{
			"",
			"token",
			"v1:",
			"v1:not base64",
			"v1:dG9vIHNob3J0",
		} {
			_, err := DecryptFromStorage("test", stored)
			require.ErrorIs(t, err, ErrCannotDecrypt, stored)
		}
	})
	t.Run("changed service.secret", func(t *testing.T) {
		config.ServiceSecret.Set("another-secret")

		_, err := DecryptFromStorage("test", encrypted)
		require.ErrorIs(t, err, ErrCannotDecrypt)
	})
}
