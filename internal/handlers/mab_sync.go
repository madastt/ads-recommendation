package handlers

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"time"

	"paw/internal/models"
	"paw/internal/pb"
)

func LoadMabConfig(db *sql.DB) (*models.MabConfig, error) {
	var cfg models.MabConfig
	var resetAt sql.NullTime

	err := db.QueryRow(`
		SELECT algorithm, alpha, epsilon, ucb_c, warm_start_weight, use_warm_start, model_reset_at, updated_at
		FROM mab_config
		WHERE id = 1
	`).Scan(
		&cfg.Algorithm,
		&cfg.Alpha,
		&cfg.Epsilon,
		&cfg.UcbC,
		&cfg.WarmStartWeight,
		&cfg.UseWarmStart,
		&resetAt,
		&cfg.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}

	if resetAt.Valid {
		t := resetAt.Time
		cfg.ModelResetAt = &t
	}

	return &cfg, nil
}

func LoadActiveFeatureSchema(db *sql.DB) (*pb.FeatureSchema, error) {
	rows, err := db.Query(`
		SELECT feature_type, feature_key
		FROM context_features
		WHERE is_active = TRUE
		ORDER BY sort_order ASC, created_at ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	schema := &pb.FeatureSchema{}
	for rows.Next() {
		var fType, fKey string
		if err := rows.Scan(&fType, &fKey); err != nil {
			return nil, err
		}
		switch fType {
		case "age_group":
			schema.AgeGroups = append(schema.AgeGroups, fKey)
		case "device":
			schema.Devices = append(schema.Devices, fKey)
		case "interest":
			schema.Interests = append(schema.Interests, fKey)
		}
	}

	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Bezpieczne wartości domyślne, gdyby wszystkie pozycje danego typu zostały wyłączone
	if len(schema.AgeGroups) == 0 {
		schema.AgeGroups = []string{"18-25", "26-35", "36-50", "50+"}
	}
	if len(schema.Devices) == 0 {
		schema.Devices = []string{"desktop", "mobile", "tablet"}
	}
	if len(schema.Interests) == 0 {
		schema.Interests = []string{"electronics", "gaming", "fashion", "books", "sport"}
	}

	return schema, nil
}

func LoadActiveFeatureMaps(db *sql.DB) (map[string]bool, map[string]bool, map[string]bool, error) {
	schema, err := LoadActiveFeatureSchema(db)
	if err != nil {
		return nil, nil, nil, err
	}

	ages := make(map[string]bool, len(schema.AgeGroups))
	for _, k := range schema.AgeGroups {
		ages[k] = true
	}

	devices := make(map[string]bool, len(schema.Devices))
	for _, k := range schema.Devices {
		devices[k] = true
	}

	interests := make(map[string]bool, len(schema.Interests))
	for _, k := range schema.Interests {
		interests[k] = true
	}

	return ages, devices, interests, nil
}

func HydrateMABState(db *sql.DB, client pb.MabEngineClient) error {
	if client == nil {
		return nil
	}

	log.Println("Rozpoczynanie synchronizacji konfiguracji, cech i stanu z silnikiem MAB...")

	// 1. Odtworzenie zapisanej konfiguracji silnika MAB
	cfg, err := LoadMabConfig(db)
	if err != nil {
		return fmt.Errorf("błąd odczytu konfiguracji mab_config: %w", err)
	}

	cfgCtx, cfgCancel := context.WithTimeout(context.Background(), 10*time.Second)
	_, err = client.UpdateConfig(cfgCtx, &pb.EngineConfig{
		Algorithm:       cfg.Algorithm,
		Alpha:           cfg.Alpha,
		Epsilon:         cfg.Epsilon,
		UcbC:            cfg.UcbC,
		WarmStartWeight: cfg.WarmStartWeight,
		UseWarmStart:    cfg.UseWarmStart,
	})
	cfgCancel()
	if err != nil {
		return fmt.Errorf("błąd synchronizacji konfiguracji MAB: %w", err)
	}

	// 2. Pobranie aktywnego schematu cech kontekstowych
	featureSchema, err := LoadActiveFeatureSchema(db)
	if err != nil {
		return fmt.Errorf("błąd pobierania schematu cech kontekstowych: %w", err)
	}

	// 3. Pobranie kontekstów wszystkich reklam
	adContexts := make(map[string]string)
	adRows, err := db.Query(`
		SELECT id, COALESCE(context_features::text, '{}')
		FROM ads
	`)
	if err != nil {
		return fmt.Errorf("błąd pobierania kontekstów reklam: %w", err)
	}
	defer adRows.Close()

	for adRows.Next() {
		var adID, contextFeatures string
		if err := adRows.Scan(&adID, &contextFeatures); err != nil {
			return fmt.Errorf("błąd odczytu kontekstu reklamy: %w", err)
		}
		adContexts[adID] = contextFeatures
	}
	if err := adRows.Err(); err != nil {
		return fmt.Errorf("błąd iterowania po reklamach: %w", err)
	}

	// 4. Wyczyszczenie modeli, ustawienie wymiaru cech i inicjalizacja reklam
	if err := syncMABState(client, &pb.SyncRequest{
		AdContexts:    adContexts,
		ReplaceAll:    true,
		FeatureSchema: featureSchema,
	}); err != nil {
		return fmt.Errorf("błąd inicjalizacji modelu: %w", err)
	}

	// 5. Pobranie historii zdarzeń (z uwzględnieniem ewentualnego model_reset_at)
	var eventRows *sql.Rows
	if cfg.ModelResetAt != nil {
		eventRows, err = db.Query(`
			SELECT ad_id, event_type, COALESCE(user_context::text, '{}')
			FROM events
			WHERE created_at > $1
			ORDER BY created_at ASC, id ASC
		`, *cfg.ModelResetAt)
	} else {
		eventRows, err = db.Query(`
			SELECT ad_id, event_type, COALESCE(user_context::text, '{}')
			FROM events
			ORDER BY created_at ASC, id ASC
		`)
	}
	if err != nil {
		return fmt.Errorf("błąd pobierania historii zdarzeń: %w", err)
	}
	defer eventRows.Close()

	const batchSize = 500
	batch := make([]*pb.EventRequest, 0, batchSize)
	restoredEvents := 0

	flushBatch := func() error {
		if len(batch) == 0 {
			return nil
		}
		if err := syncMABState(client, &pb.SyncRequest{History: batch}); err != nil {
			return err
		}
		restoredEvents += len(batch)
		batch = make([]*pb.EventRequest, 0, batchSize)
		return nil
	}

	for eventRows.Next() {
		var adID, eventType, userContext string
		if err := eventRows.Scan(&adID, &eventType, &userContext); err != nil {
			return fmt.Errorf("błąd odczytu zdarzenia: %w", err)
		}
		batch = append(batch, &pb.EventRequest{
			AdId:        adID,
			EventType:   eventType,
			UserContext: userContext,
		})
		if len(batch) >= batchSize {
			if err := flushBatch(); err != nil {
				return fmt.Errorf("błąd synchronizacji partii zdarzeń: %w", err)
			}
		}
	}
	if err := eventRows.Err(); err != nil {
		return fmt.Errorf("błąd iterowania po historii zdarzeń: %w", err)
	}
	if err := flushBatch(); err != nil {
		return fmt.Errorf("błąd synchronizacji ostatniej partii: %w", err)
	}

	log.Printf(
		"Zsynchronizowano silnik MAB (%s): %d reklam, %d zdarzeń, cechy=(%d/%d/%d)",
		cfg.Algorithm,
		len(adContexts),
		restoredEvents,
		len(featureSchema.AgeGroups),
		len(featureSchema.Devices),
		len(featureSchema.Interests),
	)

	return nil
}

func syncMABState(client pb.MabEngineClient, request *pb.SyncRequest) error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	response, err := client.SyncState(ctx, request)
	if err != nil {
		return err
	}
	if !response.GetSuccess() {
		return fmt.Errorf("silnik MAB odrzucił synchronizację: %s", response.GetMessage())
	}
	return nil
}
