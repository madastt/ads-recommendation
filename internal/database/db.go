package database

import (
	"database/sql"
	"fmt"
	"log"

	_ "github.com/lib/pq"
)

func InitDB() *sql.DB {
	host := "db"
	port := 5432
	user := "admin"
	password := "secretpassword"
	dbname := "adtech_db"

	psqlInfo := fmt.Sprintf("host=%s port=%d user=%s password=%s dbname=%s sslmode=disable",
		host, port, user, password, dbname)

	db, err := sql.Open("postgres", psqlInfo)
	if err != nil {
		log.Fatalf("Błąd krytyczny podczas otwierania połączenia z bazą: %v", err)
	}

	err = db.Ping()
	if err != nil {
		log.Fatalf("Nie można połączyć się z bazą danych (Ping failed): %v", err)
	}

	if err := EnsureExtendedSchema(db); err != nil {
		log.Fatalf("Błąd migracji schematu bazy danych: %v", err)
	}

	fmt.Println("Pomyślnie połączono z bazą PostgreSQL!")

	return db
}

// EnsureExtendedSchema tworzy brakujące tabele rozszerzające system (mab_config, ad_decisions, context_features)
// oraz zasila domyślne rekordy konfiguracyjne, dzięki czemu migracja działa także na istniejącym wolumenie bazy.
func EnsureExtendedSchema(db *sql.DB) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS mab_config (
			id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
			algorithm VARCHAR(50) NOT NULL DEFAULT 'linucb',
			alpha DOUBLE PRECISION NOT NULL DEFAULT 0.5,
			epsilon DOUBLE PRECISION NOT NULL DEFAULT 0.1,
			ucb_c DOUBLE PRECISION NOT NULL DEFAULT 1.0,
			warm_start_weight DOUBLE PRECISION NOT NULL DEFAULT 0.2,
			use_warm_start BOOLEAN NOT NULL DEFAULT TRUE,
			model_reset_at TIMESTAMP NULL,
			updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO mab_config (id, algorithm, alpha, epsilon, ucb_c, warm_start_weight, use_warm_start)
		 VALUES (1, 'linucb', 0.5, 0.1, 1.0, 0.2, TRUE)
		 ON CONFLICT (id) DO NOTHING`,
		`CREATE TABLE IF NOT EXISTS ad_decisions (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
			ad_id UUID NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
			algorithm VARCHAR(50) NOT NULL,
			decision_mode VARCHAR(20) NOT NULL DEFAULT 'exploration',
			latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
			user_context JSONB,
			clicked BOOLEAN NOT NULL DEFAULT FALSE,
			clicked_at TIMESTAMP NULL,
			created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE INDEX IF NOT EXISTS idx_ad_decisions_created_at ON ad_decisions(created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_ad_decisions_campaign_id ON ad_decisions(campaign_id)`,
		`CREATE INDEX IF NOT EXISTS idx_ad_decisions_clicked ON ad_decisions(clicked)`,
		`CREATE TABLE IF NOT EXISTS context_features (
			id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
			feature_type VARCHAR(30) NOT NULL CHECK (feature_type IN ('age_group', 'device', 'interest')),
			feature_key VARCHAR(100) NOT NULL,
			label VARCHAR(150) NOT NULL,
			is_active BOOLEAN NOT NULL DEFAULT TRUE,
			sort_order INTEGER NOT NULL DEFAULT 0,
			created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
			UNIQUE (feature_type, feature_key)
		)`,
		`INSERT INTO context_features (feature_type, feature_key, label, is_active, sort_order) VALUES
			('age_group', '18-25', '18-25 lat', TRUE, 1),
			('age_group', '26-35', '26-35 lat', TRUE, 2),
			('age_group', '36-50', '36-50 lat', TRUE, 3),
			('age_group', '50+', '50+ lat', TRUE, 4),
			('device', 'desktop', 'Komputer (Desktop)', TRUE, 1),
			('device', 'mobile', 'Telefon (Mobile)', TRUE, 2),
			('device', 'tablet', 'Tablet', TRUE, 3),
			('interest', 'electronics', 'Elektronika', TRUE, 1),
			('interest', 'gaming', 'Gry i hobby', TRUE, 2),
			('interest', 'fashion', 'Moda', TRUE, 3),
			('interest', 'books', 'Książki', TRUE, 4),
			('interest', 'sport', 'Sport', TRUE, 5)
		 ON CONFLICT (feature_type, feature_key) DO NOTHING`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return fmt.Errorf("błąd wykonywania migracji SQL: %w", err)
		}
	}

	return nil
}
