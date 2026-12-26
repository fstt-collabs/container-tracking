package movement

import (
	"strings"
	"unicode"
)

// A missing receipt or work order is valid. Keep references on one line
// and reject control characters before passing the value to PostgreSQL.
func normalizeReference(ref **string) error {
	if *ref == nil {
		return nil
	}
	value := strings.TrimSpace(**ref)
	if value == "" {
		*ref = nil
		return nil
	}
	if strings.IndexFunc(value, unicode.IsControl) >= 0 {
		return ErrInvalid
	}
	*ref = &value
	return nil
}
