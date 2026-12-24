package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"container-tracking/api/internal/registration"
)

func (a *finalityAPI) containerDetail(registry string, index *registration.Index) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		if registry == "" || !isHexWord(registry, 20) {
			finalityError(w, http.StatusServiceUnavailable, errors.New("container registry is not configured or invalid"))
			return
		}
		equipmentID := strings.ToLower(r.PathValue("equipmentId"))
		if !isHexWord(equipmentID, 32) {
			finalityError(w, http.StatusNotFound, errors.New("container not found"))
			return
		}

		a.mu.Lock()
		defer a.mu.Unlock()
		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		if _, _, err := a.refreshRegistrations(ctx, registry, index); err != nil {
			finalityError(w, http.StatusServiceUnavailable, err)
			return
		}
		detail, found, err := index.Get(ctx, registry, equipmentID)
		if err != nil {
			finalityError(w, http.StatusServiceUnavailable, errors.New("container index unavailable"))
			return
		}
		if !found {
			finalityError(w, http.StatusNotFound, errors.New("container not found"))
			return
		}
		_ = json.NewEncoder(w).Encode(detail)
	}
}
