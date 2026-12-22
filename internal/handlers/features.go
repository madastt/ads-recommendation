package handlers

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"regexp"
	"strings"

	"paw/internal/models"
	"paw/internal/pb"

	"github.com/go-chi/chi/v5"
)

type FeatureHandler struct {
	DB        *sql.DB
	MabClient pb.MabEngineClient
}

var validFeatureTypes = map[string]bool{
	"age_group": true,
	"device":    true,
	"interest":  true,
}

var featureKeyRegex = regexp.MustCompile(`^[a-zA-Z0-9_\-\+]{1,64}$`)

type CreateFeatureRequest struct {
	FeatureType string `json:"feature_type"`
	FeatureKey  string `json:"feature_key"`
	Label       string `json:"label"`
	SortOrder   int    `json:"sort_order"`
}

type UpdateFeatureRequest struct {
	Label     *string `json:"label"`
	IsActive  *bool   `json:"is_active"`
	SortOrder *int    `json:"sort_order"`
}

// GetPublicFeatures obsługuje GET /api/v1/public/context-features
// @Summary      Pobierz aktywny słownik cech kontekstowych
// @Description  Zwraca aktywne grupy wiekowe, urządzenia i zainteresowania wraz z etykietami wyświetlanymi w interfejsie.
// @Tags         public
// @Produce      json
// @Success      200  {object}  map[string]interface{} "Słownik aktywnych cech kontekstowych"
// @Router       /public/context-features [get]
func (h *FeatureHandler) GetPublicFeatures(w http.ResponseWriter, r *http.Request) {
	rows, err := h.DB.QueryContext(r.Context(), `
		SELECT id::text, feature_type, feature_key, label, is_active, sort_order, created_at
		FROM context_features
		WHERE is_active = TRUE
		ORDER BY feature_type ASC, sort_order ASC, label ASC
	`)
	if err != nil {
		http.Error(w, "Błąd pobierania słownika cech", http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	ageGroups := []models.ContextFeature{}
	devices := []models.ContextFeature{}
	interests := []models.ContextFeature{}
	items := []models.ContextFeature{}

	for rows.Next() {
		var f models.ContextFeature
		if err := rows.Scan(&f.ID, &f.FeatureType, &f.FeatureKey, &f.Label, &f.IsActive, &f.SortOrder, &f.CreatedAt); err != nil {
			http.Error(w, "Błąd odczytu cechy kontekstowej", http.StatusInternalServerError)
			return
		}
		items = append(items, f)
		switch f.FeatureType {
		case "age_group":
			ageGroups = append(ageGroups, f)
		case "device":
			devices = append(devices, f)
		case "interest":
			interests = append(interests, f)
		}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"age_groups": ageGroups,
		"devices":    devices,
		"interests":  interests,
		"items":      items,
	})
}

// GetAllFeatures obsługuje GET /api/v1/admin/context-features
// @Summary      Lista wszystkich cech kontekstowych
// @Description  Zwraca pełny słownik cech (aktywnych i wyłączonych) do zarządzania w panelu administratora.
// @Tags         features
// @Produce      json
// @Security     BearerAuth
// @Success      200  {array}   models.ContextFeature "Lista cech kontekstowych"
// @Failure      401  {string}  string "Brak autoryzacji JWT"
// @Router       /admin/context-features [get]
func (h *FeatureHandler) GetAllFeatures(w http.ResponseWriter, r *http.Request) {
	rows, err := h.DB.QueryContext(r.Context(), `
		SELECT id::text, feature_type, feature_key, label, is_active, sort_order, created_at
		FROM context_features
		ORDER BY feature_type ASC, sort_order ASC, created_at ASC
	`)
	if err != nil {
		http.Error(w, "Błąd pobierania cech kontekstowych", http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	items := []models.ContextFeature{}
	for rows.Next() {
		var f models.ContextFeature
		if err := rows.Scan(&f.ID, &f.FeatureType, &f.FeatureKey, &f.Label, &f.IsActive, &f.SortOrder, &f.CreatedAt); err != nil {
			http.Error(w, "Błąd odczytu cechy kontekstowej", http.StatusInternalServerError)
			return
		}
		items = append(items, f)
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(items)
}

// CreateFeature obsługuje POST /api/v1/admin/context-features
// @Summary      Dodaj nową cechę kontekstową
// @Description  Tworzy nową cechę w słowniku i uruchamia rehydrację wymiaru wektora cech w silniku MAB.
// @Tags         features
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        request body      handlers.CreateFeatureRequest true "Dane nowej cechy kontekstowej"
// @Success      201     {object}  models.ContextFeature "Utworzona cecha"
// @Failure      400     {string}  string "Niepoprawne dane wejściowe"
// @Failure      401     {string}  string "Brak autoryzacji JWT"
// @Router       /admin/context-features [post]
func (h *FeatureHandler) CreateFeature(w http.ResponseWriter, r *http.Request) {
	var req CreateFeatureRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		http.Error(w, "Niepoprawny format JSON", http.StatusBadRequest)
		return
	}

	req.FeatureType = strings.ToLower(strings.TrimSpace(req.FeatureType))
	req.FeatureKey = strings.ToLower(strings.TrimSpace(req.FeatureKey))
	req.Label = strings.TrimSpace(req.Label)

	if !validFeatureTypes[req.FeatureType] {
		http.Error(w, "Niepoprawny typ cechy. Dozwolone: age_group, device, interest", http.StatusBadRequest)
		return
	}
	if !featureKeyRegex.MatchString(req.FeatureKey) {
		http.Error(w, "Klucz cechy może zawierać tylko litery, cyfry oraz znaki _ - +", http.StatusBadRequest)
		return
	}
	if req.Label == "" {
		req.Label = req.FeatureKey
	}

	var created models.ContextFeature
	err := h.DB.QueryRowContext(
		r.Context(),
		`INSERT INTO context_features (feature_type, feature_key, label, is_active, sort_order)
		 VALUES ($1, $2, $3, TRUE, $4)
		 RETURNING id::text, feature_type, feature_key, label, is_active, sort_order, created_at`,
		req.FeatureType, req.FeatureKey, req.Label, req.SortOrder,
	).Scan(
		&created.ID, &created.FeatureType, &created.FeatureKey,
		&created.Label, &created.IsActive, &created.SortOrder, &created.CreatedAt,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			http.Error(w, "Cecha o takim typie i kluczu już istnieje", http.StatusConflict)
			return
		}
		http.Error(w, "Błąd zapisu cechy kontekstowej: "+err.Error(), http.StatusInternalServerError)
		return
	}

	if err := HydrateMABState(h.DB, h.MabClient); err != nil {
		log.Printf("Ostrzeżenie: nie udało się zrehydrować silnika MAB po dodaniu cechy: %v", err)
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(created)
}

// UpdateFeature obsługuje PUT /api/v1/admin/context-features/{id}
// @Summary      Edytuj cechę kontekstową
// @Description  Aktualizuje etykietę, status aktywności lub kolejność cechy i synchronizuje schemat z silnikiem MAB.
// @Tags         features
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        id      path      string                        true "UUID cechy"
// @Param        request body      handlers.UpdateFeatureRequest true "Pola do aktualizacji"
// @Success      200     {object}  models.ContextFeature "Zaktualizowana cecha"
// @Failure      400     {string}  string "Niepoprawne dane"
// @Failure      401     {string}  string "Brak autoryzacji JWT"
// @Router       /admin/context-features/{id} [put]
func (h *FeatureHandler) UpdateFeature(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if id == "" {
		http.Error(w, "Brakujące ID cechy", http.StatusBadRequest)
		return
	}

	var req UpdateFeatureRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		http.Error(w, "Niepoprawny format JSON", http.StatusBadRequest)
		return
	}

	var current models.ContextFeature
	err := h.DB.QueryRowContext(r.Context(), `
		SELECT id::text, feature_type, feature_key, label, is_active, sort_order, created_at
		FROM context_features
		WHERE id = $1
	`, id).Scan(
		&current.ID, &current.FeatureType, &current.FeatureKey,
		&current.Label, &current.IsActive, &current.SortOrder, &current.CreatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "Cecha nie istnieje", http.StatusNotFound)
			return
		}
		http.Error(w, "Błąd odczytu cechy", http.StatusInternalServerError)
		return
	}

	if req.Label != nil && strings.TrimSpace(*req.Label) != "" {
		current.Label = strings.TrimSpace(*req.Label)
	}
	if req.IsActive != nil {
		current.IsActive = *req.IsActive
	}
	if req.SortOrder != nil {
		current.SortOrder = *req.SortOrder
	}

	_, err = h.DB.ExecContext(r.Context(), `
		UPDATE context_features
		SET label = $1, is_active = $2, sort_order = $3
		WHERE id = $4
	`, current.Label, current.IsActive, current.SortOrder, id)
	if err != nil {
		http.Error(w, "Błąd aktualizacji cechy", http.StatusInternalServerError)
		return
	}

	if err := HydrateMABState(h.DB, h.MabClient); err != nil {
		log.Printf("Ostrzeżenie: nie udało się zrehydrować silnika MAB po aktualizacji cechy: %v", err)
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(current)
}

// DeleteFeature obsługuje DELETE /api/v1/admin/context-features/{id}
// @Summary      Usuń cechę kontekstową
// @Description  Usuwa cechę ze słownika i ponownie synchronizuje wektor cech w silniku MAB.
// @Tags         features
// @Security     BearerAuth
// @Param        id   path      string true "UUID cechy"
// @Success      204  "Cecha usunięta"
// @Failure      401  {string}  string "Brak autoryzacji JWT"
// @Failure      404  {string}  string "Nie znaleziono cechy"
// @Router       /admin/context-features/{id} [delete]
func (h *FeatureHandler) DeleteFeature(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if id == "" {
		http.Error(w, "Brakujące ID cechy", http.StatusBadRequest)
		return
	}

	res, err := h.DB.ExecContext(r.Context(), `DELETE FROM context_features WHERE id = $1`, id)
	if err != nil {
		http.Error(w, "Błąd usuwania cechy", http.StatusInternalServerError)
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		http.Error(w, "Cecha nie istnieje", http.StatusNotFound)
		return
	}

	if err := HydrateMABState(h.DB, h.MabClient); err != nil {
		log.Printf("Ostrzeżenie: nie udało się zrehydrować silnika MAB po usunięciu cechy: %v", err)
	}

	w.WriteHeader(http.StatusNoContent)
}
