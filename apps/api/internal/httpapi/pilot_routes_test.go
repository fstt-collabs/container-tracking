package httpapi

import (
	"net/http/httptest"
	"testing"
)

func TestPilotRoutesAreOptIn(t *testing.T) {
	router := NewRouter(nil, "", nil, nil, "", nil, nil, nil)
	for _, route := range []struct{ method, path string }{
		{"GET", "/api/containers/abc/movements"},
		{"POST", "/api/movements"},
		{"POST", "/api/movements/1/reports"},
		{"POST", "/api/reports/1/corrections"},
	} {
		req := httptest.NewRequest(route.method, route.path, nil)
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != 404 {
			t.Errorf("%s returned %d", route.path, res.Code)
		}
	}
	// The literal search path must fall back to the existing detail pattern.
	_, pattern := router.Handler(httptest.NewRequest("GET", "/api/containers/search", nil))
	if pattern != "GET /api/containers/{equipmentId}" {
		t.Fatal(pattern)
	}
}
