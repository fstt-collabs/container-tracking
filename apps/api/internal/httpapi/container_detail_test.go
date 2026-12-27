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

func TestContainerDetailRejectsInvalidRegistry(t *testing.T) {
	for _, registry := range []string{"", "not-an-address", "0x" + strings.Repeat("ab", 19)} {
		t.Run(registry, func(t *testing.T) {
			handler := (&finalityAPI{}).containerDetail(registry, nil)
			req := httptest.NewRequest(http.MethodGet, "/api/containers/0x"+strings.Repeat("cd", 32), nil)
			req.SetPathValue("equipmentId", "0x"+strings.Repeat("cd", 32))
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)
			if res.Code != http.StatusServiceUnavailable {
				t.Fatalf("status: got %d, want 503", res.Code)
			}
		})
	}
}

func TestContainerDetailRouteOnlyAcceptsGET(t *testing.T) {
	registry := "0x" + strings.Repeat("ab", 20)
	router := NewRouter(nil, "", nil, nil, registry, nil, nil, nil)
	req := httptest.NewRequest(http.MethodPost, "/api/containers/0x"+strings.Repeat("cd", 32), nil)
	res := httptest.NewRecorder()
	router.ServeHTTP(res, req)
	if res.Code != http.StatusMethodNotAllowed {
		t.Fatalf("status: got %d, want 405", res.Code)
	}
}
