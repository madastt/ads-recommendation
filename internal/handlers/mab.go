package handlers

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"math/rand"
	"net/http"
	"strconv"
	"strings"
	"time"

	"paw/internal/models"
	"paw/internal/pb"
)

type MabHandler struct {
	DB        *sql.DB
	MabClient pb.MabEngineClient
}

var validAlgorithms = map[string]bool{
	"linucb":            true,
	"ucb":               true,
	"thompson_sampling": true,
	"epsilon_greedy":    true,
	"random":            true,
}

type UpdateConfigRequest struct {
	Algorithm       string   `json:"algorithm"`
	Alpha           *float64 `json:"alpha"`
	Epsilon         *float64 `json:"epsilon"`
	UcbC            *float64 `json:"ucb_c"`
	WarmStartWeight *float64 `json:"warm_start_weight"`
	UseWarmStart    *bool    `json:"use_warm_start"`
}

type ResetModelRequestBody struct {
	KeepWarmStart bool `json:"keep_warm_start"`
	ClearEvents   bool `json:"clear_events"`
}

type SimulationProfileBody struct {
	ProfileID     string             `json:"profile_id"`
	Label         string             `json:"label"`
	UserContext   json.RawMessage    `json:"user_context" swaggertype:"object"`
	TrafficWeight float64            `json:"traffic_weight"`
	AdCTRProbs    map[string]float64 `json:"ad_ctr_probs"`
}

type SimulationRequestBody struct {
	CampaignID   string                  `json:"campaign_id"`
	NumRequests  int32                   `json:"num_requests"`
	Algorithms   []string                `json:"algorithms"`
	Profiles     []SimulationProfileBody `json:"profiles"`
	AdIDs        []string                `json:"ad_ids"`
	AdContexts   map[string]string       `json:"ad_contexts"`
	Config       *UpdateConfigRequest    `json:"config"`
	Seed         int32                   `json:"seed"`
	SamplePoints int32                   `json:"sample_points"`
}

type LiveSimulationRequestBody struct {
	CampaignID  string                  `json:"campaign_id"`
	NumRequests int                     `json:"num_requests"`
	Profiles    []SimulationProfileBody `json:"profiles"`
	Seed        int64                   `json:"seed"`
}

type FeatureEntryJSON struct {
	Name  string  `json:"name"`
	Value float64 `json:"value"`
}

type EnrichedAdState struct {
	AdID            string  `json:"ad_id"`
	ImageURL        string  `json:"image_url,omitempty"`
	ContextFeatures string  `json:"context_features,omitempty"`
	ExpectedReward  float64 `json:"expected_reward"`
	Uncertainty     float64 `json:"uncertainty"`
	TotalScore      float64 `json:"total_score"`
	Impressions     int32   `json:"impressions"`
	Clicks          int32   `json:"clicks"`
	EmpiricalCTR    float64 `json:"empirical_ctr"`
	AlphaParam      float64 `json:"alpha_param"`
	BetaParam       float64 `json:"beta_param"`
	Selected        bool    `json:"selected"`
}

// GetConfig obsługuje GET /api/v1/admin/mab/config
// @Summary      Pobierz konfigurację silnika MAB
// @Description  Zwraca aktywną strategię optymalizacji, hiperparametry algorytmów oraz znacznik ostatniego resetu.
// @Tags         mab
// @Produce      json
// @Security     BearerAuth
// @Success      200  {object}  models.MabConfig "Aktualna konfiguracja silnika MAB"
// @Failure      401  {string}  string "Brak autoryzacji JWT"
// @Router       /admin/mab/config [get]
func (h *MabHandler) GetConfig(w http.ResponseWriter, r *http.Request) {
	cfg, err := LoadMabConfig(h.DB)
	if err != nil {
		http.Error(w, "Błąd odczytu konfiguracji silnika MAB", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(cfg)
}

// UpdateConfig obsługuje PUT /api/v1/admin/mab/config
// @Summary      Zaktualizuj strategię i hiperparametry MAB
// @Description  Zapisuje nową konfigurację w bazie danych i aktualizuje działający silnik decyzyjny przez gRPC bez restartu.
// @Tags         mab
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        request body      handlers.UpdateConfigRequest true "Nowe parametry konfiguracji silnika"
// @Success      200     {object}  models.MabConfig "Zapisana konfiguracja"
// @Failure      400     {string}  string "Niepoprawne wartości parametrów"
// @Failure      401     {string}  string "Brak autoryzacji JWT"
// @Router       /admin/mab/config [put]
func (h *MabHandler) UpdateConfig(w http.ResponseWriter, r *http.Request) {
	var req UpdateConfigRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		http.Error(w, "Niepoprawny format JSON", http.StatusBadRequest)
		return
	}

	current, err := LoadMabConfig(h.DB)
	if err != nil {
		http.Error(w, "Błąd odczytu aktualnej konfiguracji MAB", http.StatusInternalServerError)
		return
	}

	if req.Algorithm != "" {
		algo := strings.ToLower(strings.TrimSpace(req.Algorithm))
		if !validAlgorithms[algo] {
			http.Error(w, "Nieobsługiwany algorytm. Dozwolone: linucb, ucb, thompson_sampling, epsilon_greedy, random", http.StatusBadRequest)
			return
		}
		current.Algorithm = algo
	}

	if req.Alpha != nil {
		if *req.Alpha < 0 || *req.Alpha > 10 {
			http.Error(w, "Parametr alpha musi być w przedziale [0, 10]", http.StatusBadRequest)
			return
		}
		current.Alpha = *req.Alpha
	}

	if req.Epsilon != nil {
		if *req.Epsilon < 0 || *req.Epsilon > 1 {
			http.Error(w, "Parametr epsilon musi być w przedziale [0, 1]", http.StatusBadRequest)
			return
		}
		current.Epsilon = *req.Epsilon
	}

	if req.UcbC != nil {
		if *req.UcbC < 0 || *req.UcbC > 10 {
			http.Error(w, "Parametr ucb_c musi być w przedziale [0, 10]", http.StatusBadRequest)
			return
		}
		current.UcbC = *req.UcbC
	}

	if req.WarmStartWeight != nil {
		if *req.WarmStartWeight < 0 || *req.WarmStartWeight > 5 {
			http.Error(w, "Parametr warm_start_weight musi być w przedziale [0, 5]", http.StatusBadRequest)
			return
		}
		current.WarmStartWeight = *req.WarmStartWeight
	}

	if req.UseWarmStart != nil {
		current.UseWarmStart = *req.UseWarmStart
	}

	err = h.DB.QueryRowContext(
		r.Context(),
		`UPDATE mab_config
		 SET algorithm = $1,
		     alpha = $2,
		     epsilon = $3,
		     ucb_c = $4,
		     warm_start_weight = $5,
		     use_warm_start = $6,
		     updated_at = CURRENT_TIMESTAMP
		 WHERE id = 1
		 RETURNING updated_at`,
		current.Algorithm,
		current.Alpha,
		current.Epsilon,
		current.UcbC,
		current.WarmStartWeight,
		current.UseWarmStart,
	).Scan(&current.UpdatedAt)
	if err != nil {
		http.Error(w, "Błąd zapisu konfiguracji w bazie danych", http.StatusInternalServerError)
		return
	}

	if h.MabClient != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		_, err := h.MabClient.UpdateConfig(ctx, &pb.EngineConfig{
			Algorithm:       current.Algorithm,
			Alpha:           current.Alpha,
			Epsilon:         current.Epsilon,
			UcbC:            current.UcbC,
			WarmStartWeight: current.WarmStartWeight,
			UseWarmStart:    current.UseWarmStart,
		})
		if err != nil {
			http.Error(w, "Zapisano w bazie, ale nie udało się zaktualizować silnika MAB: "+err.Error(), http.StatusBadGateway)
			return
		}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(current)
}

// ResetModel obsługuje POST /api/v1/admin/mab/reset
// @Summary      Resetuj stan wiedzy modelu MAB
// @Description  Zeruje wyuczone macierze i liczniki z możliwością zachowania wag warm-start oraz opcjonalnego czyszczenia historii zdarzeń i decyzji.
// @Tags         mab
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        request body      handlers.ResetModelRequestBody true "Opcje resetu stanu modelu"
// @Success      200     {object}  map[string]interface{} "Potwierdzenie resetu modelu"
// @Failure      401     {string}  string "Brak autoryzacji JWT"
// @Router       /admin/mab/reset [post]
func (h *MabHandler) ResetModel(w http.ResponseWriter, r *http.Request) {
	var req ResetModelRequestBody
	if r.Body != nil {
		_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req)
	}

	if req.ClearEvents {
		if _, err := h.DB.ExecContext(r.Context(), `DELETE FROM events`); err != nil {
			http.Error(w, "Błąd czyszczenia tabeli events", http.StatusInternalServerError)
			return
		}
		if _, err := h.DB.ExecContext(r.Context(), `DELETE FROM ad_decisions`); err != nil {
			http.Error(w, "Błąd czyszczenia tabeli ad_decisions", http.StatusInternalServerError)
			return
		}
	}

	var resetAt time.Time
	err := h.DB.QueryRowContext(
		r.Context(),
		`UPDATE mab_config
		 SET model_reset_at = CURRENT_TIMESTAMP,
		     updated_at = CURRENT_TIMESTAMP
		 WHERE id = 1
		 RETURNING model_reset_at`,
	).Scan(&resetAt)
	if err != nil {
		http.Error(w, "Błąd zapisu znacznika resetu modelu", http.StatusInternalServerError)
		return
	}

	adContexts := make(map[string]string)
	if req.KeepWarmStart {
		rows, qErr := h.DB.QueryContext(r.Context(), `SELECT id, COALESCE(context_features::text, '{}') FROM ads`)
		if qErr == nil {
			defer rows.Close()
			for rows.Next() {
				var id, ctxStr string
				if rows.Scan(&id, &ctxStr) == nil {
					adContexts[id] = ctxStr
				}
			}
		}
	}

	message := "Zresetowano wagi modelu MAB"
	if h.MabClient != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		resp, gErr := h.MabClient.ResetModel(ctx, &pb.ResetModelRequest{
			KeepWarmStart: req.KeepWarmStart,
			AdContexts:    adContexts,
		})
		if gErr != nil {
			http.Error(w, "Nie udało się zresetować silnika MAB: "+gErr.Error(), http.StatusBadGateway)
			return
		}
		if resp.GetMessage() != "" {
			message = resp.GetMessage()
		}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"success":         true,
		"message":         message,
		"keep_warm_start": req.KeepWarmStart,
		"cleared_events":  req.ClearEvents,
		"model_reset_at":  resetAt,
	})
}

// GetModelState obsługuje GET /api/v1/admin/mab/state
// @Summary      Inspekcja stanu wewnętrznego modelu MAB
// @Description  Zwraca estymowany CTR, bonus niepewności, wynik końcowy oraz udział eksploracji/eksploatacji dla wybranego kontekstu.
// @Tags         mab
// @Produce      json
// @Security     BearerAuth
// @Param        campaign_id query     string   false "UUID kampanii (domyślnie aktywna)"
// @Param        age_group   query     string   false "Grupa wiekowa kontekstu inspekcji"
// @Param        device      query     string   false "Urządzenie kontekstu inspekcji"
// @Param        interests   query     []string false "Lista zainteresowań kontekstu inspekcji"
// @Success      200         {object}  map[string]interface{} "Parametry decyzyjne kreacji i statystyki silnika"
// @Failure      401         {string}  string "Brak autoryzacji JWT"
// @Router       /admin/mab/state [get]
func (h *MabHandler) GetModelState(w http.ResponseWriter, r *http.Request) {
	if h.MabClient == nil {
		http.Error(w, "Brak połączenia z silnikiem MAB", http.StatusServiceUnavailable)
		return
	}

	params := r.URL.Query()
	campaignID := strings.TrimSpace(params.Get("campaign_id"))

	if campaignID == "" {
		// Domyślnie aktywna kampania, a w razie jej braku najnowsza
		err := h.DB.QueryRowContext(r.Context(), `
			SELECT id FROM campaigns
			ORDER BY (status = 'active') DESC, created_at DESC
			LIMIT 1
		`).Scan(&campaignID)
		if err != nil && err != sql.ErrNoRows {
			http.Error(w, "Błąd wyszukiwania kampanii", http.StatusInternalServerError)
			return
		}
	}

	device := params.Get("device")
	ageGroup := params.Get("age_group")
	interests := params["interests"]

	if device == "" {
		device = "desktop"
	}
	if ageGroup == "" {
		ageGroup = "18-25"
	}
	if interests == nil {
		interests = []string{}
	}

	userContext := map[string]interface{}{
		"source":    "admin_inspector",
		"age_group": ageGroup,
		"device":    device,
		"interests": interests,
	}
	ctxBytes, _ := json.Marshal(userContext)

	adMeta := make(map[string]models.Ad)
	adIDs := []string{}
	if campaignID != "" {
		rows, err := h.DB.QueryContext(r.Context(), `
			SELECT id, campaign_id, image_url, COALESCE(context_features::text, '{}'), created_at
			FROM ads
			WHERE campaign_id = $1
			ORDER BY created_at ASC
		`, campaignID)
		if err != nil {
			http.Error(w, "Błąd pobierania reklam kampanii", http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		for rows.Next() {
			var ad models.Ad
			if err := rows.Scan(&ad.ID, &ad.CampaignID, &ad.ImageURL, &ad.ContextFeatures, &ad.CreatedAt); err != nil {
				http.Error(w, "Błąd odczytu reklamy", http.StatusInternalServerError)
				return
			}
			adMeta[ad.ID] = ad
			adIDs = append(adIDs, ad.ID)
		}
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	resp, err := h.MabClient.GetModelState(ctx, &pb.ModelStateRequest{
		CampaignId:     campaignID,
		UserContext:    string(ctxBytes),
		AvailableAdIds: adIDs,
	})
	if err != nil {
		http.Error(w, "Nie udało się pobrać stanu modelu z silnika MAB: "+err.Error(), http.StatusBadGateway)
		return
	}

	contextVec := make([]FeatureEntryJSON, 0, len(resp.ContextVector))
	for _, f := range resp.ContextVector {
		contextVec = append(contextVec, FeatureEntryJSON{Name: f.Name, Value: f.Value})
	}

	adStates := make([]EnrichedAdState, 0, len(resp.AdStates))
	for _, s := range resp.AdStates {
		meta := adMeta[s.AdId]
		adStates = append(adStates, EnrichedAdState{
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

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"campaign_id":        campaignID,
		"active_algorithm":   resp.ActiveAlgorithm,
		"config":             resp.Config,
		"user_context":       userContext,
		"total_decisions":    resp.TotalDecisions,
		"exploration_count":  resp.ExplorationCount,
		"exploitation_count": resp.ExploitationCount,
		"exploration_ratio":  resp.ExplorationRatio,
		"context_vector":     contextVec,
		"ad_states":          adStates,
	})
}

func normalizeRawContext(raw json.RawMessage) string {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return "{}"
	}
	// Obsługa przypadku, gdy frontend wysłał JSON jako string
	if strings.HasPrefix(trimmed, "\"") {
		var unquoted string
		if err := json.Unmarshal(raw, &unquoted); err == nil {
			return unquoted
		}
	}
	return trimmed
}

// RunSimulation obsługuje POST /api/v1/admin/mab/simulate (izolowane porównanie algorytmów)
// @Summary      Uruchom izolowaną symulację porównawczą MAB
// @Description  Porównuje wybrane strategie na wspólnym strumieniu syntetycznych żądań bez modyfikacji bazy danych i zwraca krzywe skumulowanego żalu R(T) oraz CTR.
// @Tags         mab
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        request body      handlers.SimulationRequestBody true "Parametry symulacji i macierz CTR"
// @Success      200     {object}  map[string]interface{} "Wyniki porównania algorytmów"
// @Failure      400     {string}  string "Błędne parametry symulacji"
// @Failure      401     {string}  string "Brak autoryzacji JWT"
// @Router       /admin/mab/simulate [post]
func (h *MabHandler) RunSimulation(w http.ResponseWriter, r *http.Request) {
	if h.MabClient == nil {
		http.Error(w, "Brak połączenia z silnikiem MAB", http.StatusServiceUnavailable)
		return
	}

	var req SimulationRequestBody
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&req); err != nil {
		http.Error(w, "Niepoprawny format JSON", http.StatusBadRequest)
		return
	}

	if len(req.Profiles) == 0 {
		http.Error(w, "Podaj przynajmniej jeden profil użytkownika do symulacji", http.StatusBadRequest)
		return
	}

	adIDs := req.AdIDs
	adContexts := req.AdContexts
	if adContexts == nil {
		adContexts = make(map[string]string)
	}

	if req.CampaignID != "" && len(adIDs) == 0 {
		rows, err := h.DB.QueryContext(r.Context(), `
			SELECT id, COALESCE(context_features::text, '{}')
			FROM ads
			WHERE campaign_id = $1
			ORDER BY created_at ASC
		`, req.CampaignID)
		if err != nil {
			http.Error(w, "Błąd pobierania reklam kampanii", http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		for rows.Next() {
			var id, ctxStr string
			if err := rows.Scan(&id, &ctxStr); err == nil {
				adIDs = append(adIDs, id)
				adContexts[id] = ctxStr
			}
		}
	}

	if len(adIDs) == 0 {
		http.Error(w, "Brak kreacji reklamowych do symulacji (podaj ad_ids lub campaign_id z reklamami)", http.StatusBadRequest)
		return
	}

	pbProfiles := make([]*pb.SimulationProfile, 0, len(req.Profiles))
	for _, p := range req.Profiles {
		pbProfiles = append(pbProfiles, &pb.SimulationProfile{
			ProfileId:     p.ProfileID,
			Label:         p.Label,
			UserContext:   normalizeRawContext(p.UserContext),
			TrafficWeight: p.TrafficWeight,
			AdCtrProbs:    p.AdCTRProbs,
		})
	}

	currentCfg, err := LoadMabConfig(h.DB)
	if err != nil {
		http.Error(w, "Błąd odczytu konfiguracji MAB", http.StatusInternalServerError)
		return
	}

	simCfg := &pb.EngineConfig{
		Algorithm:       currentCfg.Algorithm,
		Alpha:           currentCfg.Alpha,
		Epsilon:         currentCfg.Epsilon,
		UcbC:            currentCfg.UcbC,
		WarmStartWeight: currentCfg.WarmStartWeight,
		UseWarmStart:    currentCfg.UseWarmStart,
	}
	if req.Config != nil {
		if req.Config.Alpha != nil {
			simCfg.Alpha = *req.Config.Alpha
		}
		if req.Config.Epsilon != nil {
			simCfg.Epsilon = *req.Config.Epsilon
		}
		if req.Config.UcbC != nil {
			simCfg.UcbC = *req.Config.UcbC
		}
		if req.Config.WarmStartWeight != nil {
			simCfg.WarmStartWeight = *req.Config.WarmStartWeight
		}
		if req.Config.UseWarmStart != nil {
			simCfg.UseWarmStart = *req.Config.UseWarmStart
		}
	}

	featureSchema, _ := LoadActiveFeatureSchema(h.DB)

	numRequests := req.NumRequests
	if numRequests <= 0 {
		numRequests = 500
	}
	samplePoints := req.SamplePoints
	if samplePoints <= 0 {
		samplePoints = 60
	}

	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()

	resp, err := h.MabClient.RunSimulation(ctx, &pb.SimulationRequest{
		NumRequests:   numRequests,
		Algorithms:    req.Algorithms,
		Profiles:      pbProfiles,
		AdIds:         adIDs,
		AdContexts:    adContexts,
		Config:        simCfg,
		Seed:          req.Seed,
		SamplePoints:  samplePoints,
		FeatureSchema: featureSchema,
	})
	if err != nil {
		http.Error(w, "Błąd symulacji w silniku MAB: "+err.Error(), http.StatusBadGateway)
		return
	}

	type regretPointJSON struct {
		Step             int32   `json:"step"`
		CumulativeRegret float64 `json:"cumulative_regret"`
		CumulativeCTR    float64 `json:"cumulative_ctr"`
	}
	type algoResultJSON struct {
		Algorithm            string            `json:"algorithm"`
		FinalCumulativeRegret float64          `json:"final_cumulative_regret"`
		TotalClicks          int32             `json:"total_clicks"`
		OverallCTR           float64           `json:"overall_ctr"`
		ExplorationRatio     float64           `json:"exploration_ratio"`
		OptimalSelectionRate float64           `json:"optimal_selection_rate"`
		Curve                []regretPointJSON `json:"curve"`
		AdSelections         map[string]int32  `json:"ad_selections"`
	}

	outResults := make([]algoResultJSON, 0, len(resp.Results))
	for _, rItem := range resp.Results {
		curve := make([]regretPointJSON, 0, len(rItem.Curve))
		for _, pt := range rItem.Curve {
			curve = append(curve, regretPointJSON{
				Step:             pt.Step,
				CumulativeRegret: pt.CumulativeRegret,
				CumulativeCTR:    pt.CumulativeCtr,
			})
		}
		outResults = append(outResults, algoResultJSON{
			Algorithm:             rItem.Algorithm,
			FinalCumulativeRegret: rItem.FinalCumulativeRegret,
			TotalClicks:           rItem.TotalClicks,
			OverallCTR:            rItem.OverallCtr,
			ExplorationRatio:      rItem.ExplorationRatio,
			OptimalSelectionRate:  rItem.OptimalSelectionRate,
			Curve:                 curve,
			AdSelections:          rItem.AdSelections,
		})
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"num_requests": resp.NumRequests,
		"results":      outResults,
	})
}

// RunLiveSimulation obsługuje POST /api/v1/admin/mab/simulate/live (zasilenie wybranej kampanii ruchem syntetycznym)
// @Summary      Zasil kampanię ruchem syntetycznym (Live)
// @Description  Generuje syntetyczne żądania i interakcje dla aktywnego silnika MAB oraz utrwala je w tabelach ad_decisions i events.
// @Tags         mab
// @Accept       json
// @Produce      json
// @Security     BearerAuth
// @Param        request body      handlers.LiveSimulationRequestBody true "Parametry zasilenia kampanii ruchem"
// @Success      200     {object}  map[string]interface{} "Podsumowanie wygenerowanego ruchu"
// @Failure      400     {string}  string "Błędne parametry żądania"
// @Failure      401     {string}  string "Brak autoryzacji JWT"
// @Router       /admin/mab/simulate/live [post]
func (h *MabHandler) RunLiveSimulation(w http.ResponseWriter, r *http.Request) {
	if h.MabClient == nil {
		http.Error(w, "Brak połączenia z silnikiem MAB", http.StatusServiceUnavailable)
		return
	}

	var req LiveSimulationRequestBody
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&req); err != nil {
		http.Error(w, "Niepoprawny format JSON", http.StatusBadRequest)
		return
	}

	if strings.TrimSpace(req.CampaignID) == "" {
		http.Error(w, "Wymagane jest campaign_id", http.StatusBadRequest)
		return
	}
	if len(req.Profiles) == 0 {
		http.Error(w, "Podaj przynajmniej jeden profil użytkownika", http.StatusBadRequest)
		return
	}

	numReq := req.NumRequests
	if numReq < 10 {
		numReq = 10
	}
	if numReq > 2000 {
		numReq = 2000
	}

	rows, err := h.DB.QueryContext(r.Context(), `
		SELECT id FROM ads WHERE campaign_id = $1 ORDER BY created_at ASC
	`, req.CampaignID)
	if err != nil {
		http.Error(w, "Błąd pobierania reklam kampanii", http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	var adIDs []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err == nil {
			adIDs = append(adIDs, id)
		}
	}
	if len(adIDs) == 0 {
		http.Error(w, "Wybrana kampania nie posiada żadnych kreacji reklamowych", http.StatusBadRequest)
		return
	}

	// Normalizacja wag profili
	totalWeight := 0.0
	weights := make([]float64, len(req.Profiles))
	for i, p := range req.Profiles {
		wVal := p.TrafficWeight
		if wVal < 0 {
			wVal = 0
		}
		weights[i] = wVal
		totalWeight += wVal
	}
	if totalWeight <= 0 {
		for i := range weights {
			weights[i] = 1.0
		}
		totalWeight = float64(len(weights))
	}

	seed := req.Seed
	if seed == 0 {
		seed = time.Now().UnixNano()
	}
	rng := rand.New(rand.NewSource(seed))

	pickProfile := func() SimulationProfileBody {
		target := rng.Float64() * totalWeight
		acc := 0.0
		for i, wVal := range weights {
			acc += wVal
			if target <= acc {
				return req.Profiles[i]
			}
		}
		return req.Profiles[len(req.Profiles)-1]
	}

	totalClicks := 0
	explorationCount := 0
	cumulativeRegret := 0.0
	adSelections := make(map[string]int, len(adIDs))
	activeAlgorithm := ""

	for i := 0; i < numReq; i++ {
		profile := pickProfile()
		ctxStr := normalizeRawContext(profile.UserContext)

		start := time.Now()
		callCtx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		decResp, decErr := h.MabClient.GetNextAd(callCtx, &pb.DecisionRequest{
			CampaignId:     req.CampaignID,
			UserContext:    ctxStr,
			AvailableAdIds: adIDs,
		})
		cancel()
		if decErr != nil {
			http.Error(w, fmt.Sprintf("Błąd silnika MAB w kroku %d: %v", i+1, decErr), http.StatusBadGateway)
			return
		}
		latencyMs := float64(time.Since(start).Microseconds()) / 1000.0
		if decResp.ComputeTimeMs > 0 {
			latencyMs = decResp.ComputeTimeMs
		}

		chosenAd := decResp.SelectedAdId
		activeAlgorithm = decResp.Algorithm
		adSelections[chosenAd]++
		if decResp.DecisionMode == "exploration" {
			explorationCount++
		}

		bestProb := 0.0
		for _, adID := range adIDs {
			p := profile.AdCTRProbs[adID]
			if p > bestProb {
				bestProb = p
			}
		}
		chosenProb := math.Max(0, math.Min(1, profile.AdCTRProbs[chosenAd]))
		if bestProb > chosenProb {
			cumulativeRegret += bestProb - chosenProb
		}

		clicked := rng.Float64() < chosenProb

		// Zapis decyzji w ad_decisions
		var clickedAt interface{}
		if clicked {
			clickedAt = time.Now()
		}
		_, err := h.DB.ExecContext(r.Context(), `
			INSERT INTO ad_decisions (campaign_id, ad_id, algorithm, decision_mode, latency_ms, user_context, clicked, clicked_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		`, req.CampaignID, chosenAd, decResp.Algorithm, decResp.DecisionMode, latencyMs, ctxStr, clicked, clickedAt)
		if err != nil {
			log.Printf("Błąd zapisu decyzji symulacji live: %v", err)
		}

		// Zapis zdarzenia impression
		_, _ = h.DB.ExecContext(r.Context(), `
			INSERT INTO events (ad_id, event_type, user_context)
			VALUES ($1, 'impression', $2)
		`, chosenAd, ctxStr)

		evCtx, evCancel := context.WithTimeout(r.Context(), 2*time.Second)
		_, _ = h.MabClient.RecordEvent(evCtx, &pb.EventRequest{
			CampaignId:  req.CampaignID,
			AdId:        chosenAd,
			EventType:   "impression",
			UserContext: ctxStr,
		})
		evCancel()

		if clicked {
			totalClicks++
			_, _ = h.DB.ExecContext(r.Context(), `
				INSERT INTO events (ad_id, event_type, user_context)
				VALUES ($1, 'click', $2)
			`, chosenAd, ctxStr)

			clkCtx, clkCancel := context.WithTimeout(r.Context(), 2*time.Second)
			_, _ = h.MabClient.RecordEvent(clkCtx, &pb.EventRequest{
				CampaignId:  req.CampaignID,
				AdId:        chosenAd,
				EventType:   "click",
				UserContext: ctxStr,
			})
			clkCancel()
		}
	}

	select {
	case Broadcast <- map[string]interface{}{
		"type":    "simulation_completed",
		"payload": map[string]interface{}{"campaign_id": req.CampaignID, "num_requests": numReq},
	}:
	default:
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"campaign_id":       req.CampaignID,
		"algorithm":         activeAlgorithm,
		"num_requests":      numReq,
		"total_clicks":      totalClicks,
		"overall_ctr":       float64(totalClicks) / float64(numReq),
		"cumulative_regret": math.Round(cumulativeRegret*10000) / 10000,
		"exploration_ratio": float64(explorationCount) / float64(numReq),
		"ad_selections":     adSelections,
	})
}

// GetDecisionHistory obsługuje GET /api/v1/admin/decisions
// @Summary      Historia decyzji serwowania reklam
// @Description  Zwraca filtrowalną listę ostatnich decyzji silnika MAB wraz z czasem obliczeń, trybem decyzji, kontekstem i statusem kliknięcia.
// @Tags         analytics
// @Produce      json
// @Security     BearerAuth
// @Param        status      query     string false "Filtr statusu (all, clicked, impression_only)"
// @Param        campaign_id query     string false "Filtr po UUID kampanii"
// @Param        algorithm   query     string false "Filtr po nazwie algorytmu"
// @Param        limit       query     int    false "Limit zwracanych wierszy (domyślnie 50, maks. 200)"
// @Success      200         {object}  map[string]interface{} "Podsumowanie i lista decyzji serwowania"
// @Failure      401         {string}  string "Brak autoryzacji JWT"
// @Router       /admin/decisions [get]
func (h *MabHandler) GetDecisionHistory(w http.ResponseWriter, r *http.Request) {
	params := r.URL.Query()
	statusFilter := strings.ToLower(strings.TrimSpace(params.Get("status")))
	campaignFilter := strings.TrimSpace(params.Get("campaign_id"))
	algoFilter := strings.ToLower(strings.TrimSpace(params.Get("algorithm")))

	limit := 50
	if rawLimit := params.Get("limit"); rawLimit != "" {
		if parsed, err := strconv.Atoi(rawLimit); err == nil && parsed > 0 {
			limit = parsed
		}
	}
	if limit > 200 {
		limit = 200
	}

	conditions := []string{"1 = 1"}
	args := []interface{}{}
	argIdx := 1

	switch statusFilter {
	case "clicked":
		conditions = append(conditions, "d.clicked = TRUE")
	case "impression_only":
		conditions = append(conditions, "d.clicked = FALSE")
	}

	if campaignFilter != "" {
		conditions = append(conditions, fmt.Sprintf("d.campaign_id = $%d", argIdx))
		args = append(args, campaignFilter)
		argIdx++
	}

	if algoFilter != "" {
		conditions = append(conditions, fmt.Sprintf("d.algorithm = $%d", argIdx))
		args = append(args, algoFilter)
		argIdx++
	}

	whereClause := strings.Join(conditions, " AND ")

	// Podsumowanie dla aktualnych filtrów
	var totalCount, clickedCount, impressionOnlyCount int
	var avgLatencyMs float64
	summaryQuery := fmt.Sprintf(`
		SELECT
			COUNT(*),
			COUNT(*) FILTER (WHERE d.clicked = TRUE),
			COUNT(*) FILTER (WHERE d.clicked = FALSE),
			COALESCE(AVG(d.latency_ms), 0)
		FROM ad_decisions d
		WHERE %s
	`, whereClause)
	if err := h.DB.QueryRowContext(r.Context(), summaryQuery, args...).Scan(
		&totalCount, &clickedCount, &impressionOnlyCount, &avgLatencyMs,
	); err != nil {
		http.Error(w, "Błąd obliczania podsumowania historii decyzji", http.StatusInternalServerError)
		return
	}

	listArgs := append(append([]interface{}{}, args...), limit)
	listQuery := fmt.Sprintf(`
		SELECT
			d.id::text,
			d.campaign_id::text,
			c.name,
			d.ad_id::text,
			a.image_url,
			d.algorithm,
			d.decision_mode,
			d.latency_ms,
			COALESCE(d.user_context::text, '{}'),
			d.clicked,
			d.clicked_at,
			d.created_at
		FROM ad_decisions d
		JOIN ads a ON a.id = d.ad_id
		JOIN campaigns c ON c.id = d.campaign_id
		WHERE %s
		ORDER BY d.created_at DESC
		LIMIT $%d
	`, whereClause, argIdx)

	rows, err := h.DB.QueryContext(r.Context(), listQuery, listArgs...)
	if err != nil {
		http.Error(w, "Błąd pobierania historii decyzji serwowania", http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	decisions := make([]models.AdDecisionRecord, 0)
	for rows.Next() {
		var rec models.AdDecisionRecord
		var clickedAt sql.NullTime
		if err := rows.Scan(
			&rec.ID,
			&rec.CampaignID,
			&rec.CampaignName,
			&rec.AdID,
			&rec.ImageURL,
			&rec.Algorithm,
			&rec.DecisionMode,
			&rec.LatencyMs,
			&rec.UserContext,
			&rec.Clicked,
			&clickedAt,
			&rec.CreatedAt,
		); err != nil {
			http.Error(w, "Błąd odczytu rekordu decyzji", http.StatusInternalServerError)
			return
		}
		if clickedAt.Valid {
			t := clickedAt.Time
			rec.ClickedAt = &t
		}
		decisions = append(decisions, rec)
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"summary": map[string]interface{}{
			"total":                 totalCount,
			"clicked_count":         clickedCount,
			"impression_only_count": impressionOnlyCount,
			"avg_latency_ms":        math.Round(avgLatencyMs*100) / 100,
		},
		"decisions": decisions,
	})
}
