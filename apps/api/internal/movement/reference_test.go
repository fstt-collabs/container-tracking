package movement

import "testing"

func TestOptionalReference(t *testing.T) {
	var ref *string
	if err := normalizeReference(&ref); err != nil || ref != nil {
		t.Fatal(err)
	}
	for _, raw := range []string{"", "  ", " DSP 21 ", "RÉF-21", "bad\x00id", "two\nlines"} {
		ref = &raw
		err := normalizeReference(&ref)
		switch raw {
		case "", "  ":
			if err != nil || ref != nil {
				t.Errorf("expected no reference for %q", raw)
			}
		case "bad\x00id", "two\nlines":
			if err != ErrInvalid {
				t.Errorf("accepted %q", raw)
			}
		default:
			if err != nil || ref == nil || (*ref != "DSP 21" && *ref != "RÉF-21") {
				t.Errorf("lost %q", raw)
			}
		}
	}
}
