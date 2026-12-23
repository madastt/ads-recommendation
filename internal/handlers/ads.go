package handlers

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"paw/internal/models"
	"paw/internal/pb"

	"github.com/go-chi/chi/v5"
)

type AdHandler struct {
	DB        *sql.DB
	MabClient pb.MabEngineClient
}

// CreateAd obsługuje POST /api/v1/ads
// @Summary      Dodaj reklamę z banerem
// @Description  Wgrywa plik graficzny i przypisuje go do kampanii. Zwraca URL obrazka. Wymaga autoryzacji JWT.
// @Tags         ads
// @Accept       multipart/form-data
// @Produce      json
// @Param        campaign_id formData string true "UUID przypisanej kampanii"
// @Param        context_features formData string true "Cechy kontekstowe JSON (np. celowana grupa wiekowa, urządzenia)"
// @Param        image formData file true "Plik graficzny banera (.png, .jpg)"
// @Success      201  {object}  models.Ad "Utworzona reklama ze ścieżką do pliku"
// @Failure      400  {string}  string "Brakujące pola lub plik jest zbyt duży"
// @Failure      500  {string}  string "Błąd zapisu na dysku lub w bazie"
// @Security     BearerAuth
// @Router       /ads [post]
func (h *AdHandler) CreateAd(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 10<<20)
	err := r.ParseMultipartForm(10 << 20)
	if err != nil {
		log.Printf("Błąd parsowania formularza r.ParseMultipartForm: %v", err)
		http.Error(w, "Plik jest zbyt duży", http.StatusBadRequest)
		return
	}
	campaignID := r.FormValue("campaign_id")
	contextFeatures := r.FormValue("context_features")

	if campaignID == "" {
		http.Error(w, "Brakujące id kampanii (campaign_id)", http.StatusBadRequest)
		return
	}

	file, handler, err := r.FormFile("image")
	if err != nil {
		http.Error(w, "Błąd odczytu pliku z żądania. Upewnij się, że wysyłasz pole 'image'", http.StatusBadRequest)
		return
	}
	defer func(file multipart.File) {
		err := file.Close()
		if err != nil {
		}
	}(file)

	headerBuf := make([]byte, 512)
	n, readErr := file.Read(headerBuf)
	if readErr != nil && !errors.Is(readErr, io.EOF) {
		http.Error(w, "Błąd odczytu zawartości pliku", http.StatusBadRequest)
		return
	}
	contentType := http.DetectContentType(headerBuf[:n])
	allowedTypes := map[string]bool{
		"image/png":  true,
		"image/jpeg": true,
		"image/webp": true,
	}
	if !allowedTypes[contentType] {
		http.Error(w, "Nieobsługiwany format pliku (dozwolone: PNG, JPG, WEBP)", http.StatusBadRequest)
		return
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		http.Error(w, "Błąd przetwarzania pliku graficznego", http.StatusInternalServerError)
		return
	}

	err = os.MkdirAll("uploads", os.ModePerm)
	if err != nil {
		http.Error(w, "Błąd krytyczny serwera przy tworzeniu folderu", http.StatusInternalServerError)
		return
	}

	fileName := fmt.Sprintf("%d_%s", time.Now().UnixNano(), filepath.Base(handler.Filename))
	filePath := filepath.Join("uploads", fileName)

	dst, err := os.Create(filePath)
	if err != nil {
		http.Error(w, "Błąd przy zapisywaniu pliku na dysku", http.StatusInternalServerError)
		return
	}
	defer func(dst *os.File) {
		err := dst.Close()
		if err != nil {
		}
	}(dst)
	if _, err = io.Copy(dst, file); err != nil {
		http.Error(w, "Błąd podczas zapisu zawartości pliku na dysk", http.StatusInternalServerError)
		return
	}

	imageURL := fmt.Sprintf("/uploads/%s", fileName)

	query := `
		INSERT INTO ads (campaign_id, image_url, context_features) 
		VALUES ($1, $2, $3) 
		RETURNING id, created_at`

	var ad models.Ad
	err = h.DB.QueryRow(query, campaignID, imageURL, contextFeatures).Scan(&ad.ID, &ad.CreatedAt)
	if err != nil {
		http.Error(w, "Błąd podczas zapisu do bazy: "+err.Error(), http.StatusInternalServerError)
		return
	}

	ad.CampaignID = campaignID
	ad.ImageURL = imageURL
	ad.ContextFeatures = contextFeatures

	Broadcast <- map[string]interface{}{
		"type":    "ad_created",
		"payload": ad,
	}

	if h.MabClient != nil {
		go func(adID, ctxFeatures string) {
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			_, err := h.MabClient.SyncState(ctx, &pb.SyncRequest{
				AdContexts: map[string]string{adID: ctxFeatures},
			})
			if err != nil {
				log.Printf("Nie udało się przesłać warm-startu dla reklamy %s: %v", adID, err)
			}
		}(ad.ID, ad.ContextFeatures)
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	err = json.NewEncoder(w).Encode(ad)
	if err != nil {
		return
	}
}

// GetAdsByCampaign obsługuje GET /api/v1/campaigns/{id}/ads
// @Summary      Pobierz reklamy dla kampanii
// @Description  Zwraca wszystkie banery przypisane do konkretnego UUID kampanii. Wymaga autoryzacji JWT.
// @Tags         ads
// @Produce      json
// @Param        id path string true "UUID Kampanii"
// @Success      200  {array}   models.Ad "Lista reklam"
// @Failure      400  {string}  string "Brakujące ID kampanii"
// @Failure      500  {string}  string "Błąd pobierania danych z bazy"
// @Security     BearerAuth
// @Router       /campaigns/{id}/ads [get]
func (h *AdHandler) GetAdsByCampaign(w http.ResponseWriter, r *http.Request) {
	campaignID := chi.URLParam(r, "id")
	if campaignID == "" {
		http.Error(w, "Brakujące ID kampanii", http.StatusBadRequest)
		return
	}

	query := `SELECT id, campaign_id, image_url, context_features, created_at FROM ads WHERE campaign_id = $1`
	rows, err := h.DB.Query(query, campaignID)
	if err != nil {
		http.Error(w, "Błąd podczas pobierania reklam z bazy", http.StatusInternalServerError)
		return
	}
	defer func(rows *sql.Rows) {
		err := rows.Close()
		if err != nil {
		}
	}(rows)

	var ads []models.Ad
	for rows.Next() {
		var ad models.Ad
		err := rows.Scan(&ad.ID, &ad.CampaignID, &ad.ImageURL, &ad.ContextFeatures, &ad.CreatedAt)
		if err != nil {
			http.Error(w, "Błąd mapowania danych", http.StatusInternalServerError)
			return
		}
		ads = append(ads, ad)
	}

	if ads == nil {
		ads = []models.Ad{}
	}

	w.Header().Set("Content-Type", "application/json")
	err = json.NewEncoder(w).Encode(ads)
	if err != nil {
		return
	}
}

// DeleteAd obsługuje DELETE /api/v1/ads/{id}
// @Summary      Usuń reklamę i jej statystyki
// @Description  Usuwa powiązane zdarzenia, rekord z bazy oraz fizyczny plik z dysku. Wymaga autoryzacji JWT.
// @Tags         ads
// @Param        id path string true "UUID Reklamy"
// @Success      204  "Pomyślnie usunięto"
// @Failure      400  {string}  string "Brakujące ID reklamy"
// @Failure      404  {string}  string "Reklama nie istnieje"
// @Failure      500  {string}  string "Błąd serwera"
// @Security     BearerAuth
// @Router       /ads/{id} [delete]
func (h *AdHandler) DeleteAd(w http.ResponseWriter, r *http.Request) {
	adID := chi.URLParam(r, "id")
	if adID == "" {
		http.Error(w, "Brakujące ID reklamy", http.StatusBadRequest)
		return
	}

	var imageURL string
	err := h.DB.QueryRow("SELECT image_url FROM ads WHERE id = $1", adID).Scan(&imageURL)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "Reklama nie istnieje", http.StatusNotFound)
			return
		}
		http.Error(w, "Błąd podczas odczytu z bazy danych", http.StatusInternalServerError)
		return
	}

	_, err = h.DB.Exec("DELETE FROM events WHERE ad_id = $1", adID)
	if err != nil {
		http.Error(w, "Błąd podczas czyszczenia powiązanych statystyk", http.StatusInternalServerError)
		return
	}

	_, err = h.DB.Exec("DELETE FROM ads WHERE id = $1", adID)
	if err != nil {
		http.Error(w, "Błąd podczas usuwania reklamy z bazy", http.StatusInternalServerError)
		return
	}

	parts := strings.Split(imageURL, "/")
	fileName := parts[len(parts)-1]

	if fileName != "" {
		filePath := filepath.Join("uploads", fileName)

		_ = os.Remove(filePath)
	}

	Broadcast <- map[string]interface{}{
		"type":    "ad_deleted",
		"payload": map[string]string{"ad_id": adID},
	}

	w.WriteHeader(http.StatusNoContent)
}

// GetPublicAdDecision obsługuje GET /api/v1/public/campaigns/{id}/ads
// @Summary      Pobierz decyzję reklamową (silnik MAB)
// @Description  Wybiera najlepszą kreację dla aktywnej kampanii na podstawie kontekstu użytkownika. Z parametrem debug=true zwraca pełną punktację kandydatów i wektor cech.
// @Tags         public
// @Produce      json
// @Param        id         path      string   true   "UUID kampanii"
// @Param        age_group  query     string   false  "Grupa wiekowa użytkownika (np. 18-25)"
// @Param        device     query     string   false  "Typ urządzenia (desktop, mobile, tablet)"
// @Param        interests  query     []string false  "Lista zainteresowań ze słownika cech"
// @Param        debug      query     bool     false  "Zwróć rozszerzone dane diagnostyczne Inspektora MAB"
// @Success      200        {array}   models.Ad "Wybrana reklama (lub obiekt debug dla debug=true)"
// @Failure      400        {string}  string "Niepoprawne parametry kontekstu"
// @Failure      500        {string}  string "Błąd serwera lub przekroczenie czasu odpowiedzi silnika MAB"
// @Router       /public/campaigns/{id}/ads [get]
func (h *AdHandler) GetPublicAdDecision(w http.ResponseWriter, r *http.Request) {
	campaignID := chi.URLParam(r, "id")
	if campaignID == "" {
		http.Error(w, "Brakujące ID kampanii", http.StatusBadRequest)
		return
	}
	params := r.URL.Query()

	device := params.Get("device")
	ageGroup := params.Get("age_group")
	interests := params["interests"]
	debugMode := strings.EqualFold(params.Get("debug"), "true") || params.Get("debug") == "1"

	if device == "" {
		device = "desktop"
	}

	if ageGroup == "" {
		ageGroup = "18-25"
	}

	validAgeGroups, validDevices, validInterests, err := LoadActiveFeatureMaps(h.DB)
	if err != nil {
		log.Printf("Ostrzeżenie: błąd odczytu słownika cech, używam wartości domyślnych: %v", err)
		validDevices = map[string]bool{"desktop": true, "mobile": true, "tablet": true}
		validAgeGroups = map[string]bool{"18-25": true, "26-35": true, "36-50": true, "50+": true}
		validInterests = map[string]bool{"electronics": true, "gaming": true, "fashion": true, "books": true, "sport": true}
	}

	if !validDevices[device] || !validAgeGroups[ageGroup] {
		http.Error(w, "Niepoprawny kontekst użytkownika", http.StatusBadRequest)
		return
	}

	for _, interest := range interests {
		if !validInterests[interest] {
			http.Error(w, "Niepoprawna kategoria zainteresowań", http.StatusBadRequest)
			return
		}
	}

	userContext := map[string]interface{}{
		"source":    "store",
		"age_group": ageGroup,
		"interests": interests,
		"device":    device,
	}

	contextJSON, err := json.Marshal(userContext)
	if err != nil {
		http.Error(w, "Błąd tworzenia kontekstu użytkownika", http.StatusInternalServerError)
		return
	}

	query := `
		SELECT
			a.id,
			a.campaign_id,
			a.image_url,
			a.context_features,
			a.created_at
		FROM ads a
		JOIN campaigns c ON c.id = a.campaign_id
		WHERE a.campaign_id = $1
		  AND c.status = 'active'
		  AND c.start_date <= CURRENT_TIMESTAMP
		  AND c.end_date > CURRENT_TIMESTAMP
	`

	rows, err := h.DB.Query(query, campaignID)
	if err != nil {
		http.Error(w, "Błąd podczas pobierania reklam", http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	var ads []models.Ad
	var adIDs []string

	for rows.Next() {
		var ad models.Ad

		err := rows.Scan(
			&ad.ID,
			&ad.CampaignID,
			&ad.ImageURL,
			&ad.ContextFeatures,
			&ad.CreatedAt,
		)
		if err != nil {
			http.Error(w, "Błąd mapowania reklam", http.StatusInternalServerError)
			return
		}

		ads = append(ads, ad)
		adIDs = append(adIDs, ad.ID)
	}

	if err := rows.Err(); err != nil {
		http.Error(w, "Błąd odczytu reklam", http.StatusInternalServerError)
		return
	}

	if len(ads) == 0 {
		w.Header().Set("Content-Type", "application/json")
		if debugMode {
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"decision_id": "",
				"ad":          nil,
				"debug":       nil,
			})
			return
		}
		_ = json.NewEncoder(w).Encode([]models.Ad{})
		return
	}

	req := &pb.DecisionRequest{
		CampaignId:     campaignID,
		UserContext:    string(contextJSON),
		AvailableAdIds: adIDs,
	}

	decisionStart := time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
	defer cancel()

	resp, err := h.MabClient.GetNextAd(ctx, req)
	if err != nil {
		log.Printf("Silnik MAB nie odpowiedział: %v", err)
		http.Error(w, "Silnik analityczny nie odpowiedział na czas", http.StatusInternalServerError)
		return
	}
	totalLatencyMs := float64(time.Since(decisionStart).Microseconds()) / 1000.0
	recordedLatencyMs := totalLatencyMs
	if resp.ComputeTimeMs > 0 {
		recordedLatencyMs = resp.ComputeTimeMs
	}

	adByID := make(map[string]models.Ad, len(ads))
	var chosenAd models.Ad
	for _, a := range ads {
		adByID[a.ID] = a
		if a.ID == resp.SelectedAdId {
			chosenAd = a
		}
	}

	if chosenAd.ID == "" {
		http.Error(w, "Silnik MAB zwrócił niepoprawną reklamę", http.StatusInternalServerError)
		return
	}

	algorithmName := resp.Algorithm
	if algorithmName == "" {
		algorithmName = "linucb"
	}
	decisionMode := resp.DecisionMode
	if decisionMode == "" {
		decisionMode = "exploration"
	}

	var decisionID string
	err = h.DB.QueryRowContext(
		r.Context(),
		`INSERT INTO ad_decisions (campaign_id, ad_id, algorithm, decision_mode, latency_ms, user_context)
		 VALUES ($1, $2, $3, $4, $5, $6)
		 RETURNING id::text`,
		campaignID,
		chosenAd.ID,
		algorithmName,
		decisionMode,
		recordedLatencyMs,
		string(contextJSON),
	).Scan(&decisionID)
	if err != nil {
		log.Printf("Ostrzeżenie: nie udało się zapisać historii decyzji: %v", err)
	} else {
		chosenAd.DecisionID = decisionID
	}

	w.Header().Set("Content-Type", "application/json")
	if debugMode {
		contextVec := make([]FeatureEntryJSON, 0, len(resp.ContextVector))
		for _, f := range resp.ContextVector {
			contextVec = append(contextVec, FeatureEntryJSON{Name: f.Name, Value: f.Value})
		}

		candidates := make([]EnrichedAdState, 0, len(resp.CandidateScores))
		for _, s := range resp.CandidateScores {
			meta := adByID[s.AdId]
			candidates = append(candidates, EnrichedAdState{
				AdID:            s.AdId,
				ImageURL:        meta.ImageURL,
				ContextFeatures: meta.ContextFeatures,
				ExpectedReward:  s.ExpectedReward,
				Uncertainty:     s.Uncertainty,
				TotalScore:      s.TotalScore,
				Impressions:     s.Impressions,
				Clicks:          s.Clicks,
				EmpiricalCTR:    s.EmpiricalCtr,
				AlphaParam:      s.AlphaParam,
				BetaParam:       s.BetaParam,
				Selected:        s.Selected,
			})
		}

		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"decision_id": decisionID,
			"ad":          chosenAd,
			"debug": map[string]interface{}{
				"algorithm":        algorithmName,
				"decision_mode":    decisionMode,
				"compute_time_ms":  resp.ComputeTimeMs,
				"total_latency_ms": totalLatencyMs,
				"user_context":     userContext,
				"context_vector":   contextVec,
				"candidates":       candidates,
			},
		})
		return
	}

	_ = json.NewEncoder(w).Encode([]models.Ad{chosenAd})
}
