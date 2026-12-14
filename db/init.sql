CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS campaigns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'paused',
    start_date TIMESTAMP NOT NULL,
    end_date TIMESTAMP NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'campaigns_valid_dates'
          AND conrelid = 'campaigns'::regclass
    ) THEN
        ALTER TABLE campaigns
            ADD CONSTRAINT campaigns_valid_dates
                CHECK (end_date > start_date);
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'campaigns_no_overlapping_active_periods'
          AND conrelid = 'campaigns'::regclass
    ) THEN
        ALTER TABLE campaigns
            ADD CONSTRAINT campaigns_no_overlapping_active_periods
                EXCLUDE USING gist (
                tsrange(start_date, end_date, '[)') WITH &&
                )
                WHERE (status = 'active');
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS ads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    image_url VARCHAR(500) NOT NULL,
    context_features JSONB,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ad_id UUID NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
    event_type VARCHAR(20) NOT NULL CHECK (event_type IN ('impression', 'click')),
    user_context JSONB,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS api_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    method VARCHAR(10) NOT NULL,
    path VARCHAR(255) NOT NULL,
    status_code INTEGER NOT NULL,
    latency_ms INTEGER NOT NULL,
    user_agent TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_api_logs_path ON api_logs(path);
CREATE INDEX IF NOT EXISTS idx_api_logs_created_at ON api_logs(created_at);

CREATE TABLE IF NOT EXISTS mab_config (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    algorithm VARCHAR(50) NOT NULL DEFAULT 'linucb',
    alpha DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    epsilon DOUBLE PRECISION NOT NULL DEFAULT 0.1,
    ucb_c DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    warm_start_weight DOUBLE PRECISION NOT NULL DEFAULT 0.2,
    use_warm_start BOOLEAN NOT NULL DEFAULT TRUE,
    model_reset_at TIMESTAMP NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO mab_config (id, algorithm, alpha, epsilon, ucb_c, warm_start_weight, use_warm_start)
VALUES (1, 'linucb', 0.5, 0.1, 1.0, 0.2, TRUE)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS ad_decisions (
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
);

CREATE INDEX IF NOT EXISTS idx_ad_decisions_created_at ON ad_decisions(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_decisions_campaign_id ON ad_decisions(campaign_id);
CREATE INDEX IF NOT EXISTS idx_ad_decisions_clicked ON ad_decisions(clicked);

CREATE TABLE IF NOT EXISTS context_features (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    feature_type VARCHAR(30) NOT NULL CHECK (feature_type IN ('age_group', 'device', 'interest')),
    feature_key VARCHAR(100) NOT NULL,
    label VARCHAR(150) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (feature_type, feature_key)
);

INSERT INTO context_features (feature_type, feature_key, label, is_active, sort_order) VALUES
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
ON CONFLICT (feature_type, feature_key) DO NOTHING;

INSERT INTO users (username, password_hash)
VALUES ('admin', crypt('admin123', gen_salt('bf')))
ON CONFLICT (username) DO NOTHING;
