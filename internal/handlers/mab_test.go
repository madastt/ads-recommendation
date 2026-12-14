package handlers

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCreateFeature_InvalidType(t *testing.T) {
	h := &FeatureHandler{DB: nil}
	body := []byte(`{"feature_type": "unknown", "feature_key": "abc", "label": "ABC"}`)
	req := httptest.NewRequest("POST", "/api/v1/admin/context-features", bytes.NewBuffer(body))
	rr := httptest.NewRecorder()

	h.CreateFeature(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("oczekiwano 400, otrzymano %d: %s", rr.Code, rr.Body.String())
	}
}

func TestCreateFeature_InvalidKey(t *testing.T) {
	h := &FeatureHandler{DB: nil}
	body := []byte(`{"feature_type": "interest", "feature_key": "zły klucz!", "label": "Test"}`)
	req := httptest.NewRequest("POST", "/api/v1/admin/context-features", bytes.NewBuffer(body))
	rr := httptest.NewRecorder()

	h.CreateFeature(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("oczekiwano 400, otrzymano %d: %s", rr.Code, rr.Body.String())
	}
}

func TestRunSimulation_NoMabClient(t *testing.T) {
	h := &MabHandler{DB: nil, MabClient: nil}
	req := httptest.NewRequest("POST", "/api/v1/admin/mab/simulate", bytes.NewBufferString(`{}`))
	rr := httptest.NewRecorder()

	h.RunSimulation(rr, req)
	if rr.Code != http.StatusServiceUnavailable {
		t.Fatalf("oczekiwano 503, otrzymano %d", rr.Code)
	}
}

func TestNormalizeRawContext(t *testing.T) {
	if got := normalizeRawContext([]byte(`{"device":"mobile"}`)); got != `{"device":"mobile"}` {
		t.Fatalf("niepoprawna normalizacja obiektu: %s", got)
	}
	if got := normalizeRawContext([]byte(`"{\"device\":\"mobile\"}"`)); got != `{"device":"mobile"}` {
		t.Fatalf("niepoprawna normalizacja stringa JSON: %s", got)
	}
	if got := normalizeRawContext(nil); got != `{}` {
		t.Fatalf("oczekiwano pustego obiektu JSON, otrzymano: %s", got)
	}
}
