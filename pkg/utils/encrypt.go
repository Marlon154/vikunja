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
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"

	"code.vikunja.io/api/pkg/config"
)

// ErrNoPersistentSecret is returned when service.secret is not configured, because values encrypted
// with the generated fallback are lost on the next restart.
var ErrNoPersistentSecret = errors.New("service.secret is not configured")

// ErrCannotDecrypt is returned when a stored value was changed or encrypted with another service.secret.
var ErrCannotDecrypt = errors.New("could not decrypt the stored value")

// Names the format, so another cipher or key source can be added without breaking stored values.
const encryptedValuePrefix = "v1:"

// EncryptForStorage encrypts a secret which must be readable again later, like the token of an external service.
// purpose separates the keys of different features: a value only decrypts with the purpose it was encrypted for.
// Never use it for secrets which only need to be compared, hash those.
func EncryptForStorage(purpose, plaintext string) (string, error) {
	if !config.ServiceSecretIsPersistent() {
		return "", ErrNoPersistentSecret
	}

	aead, err := storageCipher(purpose)
	if err != nil {
		return "", err
	}

	sealed := aead.Seal(nil, nil, []byte(plaintext), nil) // #nosec G407 -- NewGCMWithRandomNonce generates and prepends the nonce
	return encryptedValuePrefix + base64.StdEncoding.EncodeToString(sealed), nil
}

// DecryptFromStorage reverses EncryptForStorage.
func DecryptFromStorage(purpose, stored string) (string, error) {
	encoded, found := strings.CutPrefix(stored, encryptedValuePrefix)
	if !found {
		return "", fmt.Errorf("%w: unknown format", ErrCannotDecrypt)
	}
	sealed, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", fmt.Errorf("%w: invalid encoding", ErrCannotDecrypt)
	}

	aead, err := storageCipher(purpose)
	if err != nil {
		return "", err
	}

	plaintext, err := aead.Open(nil, nil, sealed, nil)
	if err != nil {
		return "", ErrCannotDecrypt
	}
	return string(plaintext), nil
}

func storageCipher(purpose string) (cipher.AEAD, error) {
	key, err := hkdf.Key(sha256.New, []byte(config.ServiceSecret.GetString()), nil, "vikunja storage encryption: "+purpose, 32)
	if err != nil {
		return nil, fmt.Errorf("could not derive the encryption key: %w", err)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("could not create the cipher: %w", err)
	}
	return cipher.NewGCMWithRandomNonce(block)
}
