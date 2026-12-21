package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestContainerDetailRejectsMalformedEquipmentID(t *testing.T) {
	handler := (&finalityAPI{}).containerDetail("0x"+strings.Repeat("ab", 20), nil)
	for _, id := range []string{"", "not-hex", "0x" + strings.Repeat("ff", 31), "0x" + strings.Repeat("gg", 32)} {
		t.Run(id, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/containers/"+id, nil)
			req.SetPathValue("equipmentId", id)
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)
			if res.Code != http.StatusNotFound {
				t.Fatalf("status: got %d, want 404", res.Code)
			}
		})
	}
}
