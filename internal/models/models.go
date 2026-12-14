package models

import (
	"time"
)

type User struct {
	ID           string    `json:"id"`
	Username     string    `json:"username"`
	PasswordHash string    `json:"-"`
	CreatedAt    time.Time `json:"created_at"`
}

type Campaign struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Status    string    `json:"status"`
	StartDate time.Time `json:"start_date"`
	EndDate   time.Time `json:"end_date"`
	CreatedAt time.Time `json:"created_at"`
}

type Ad struct {
	ID              string    `json:"id"`
	CampaignID      string    `json:"campaign_id"`
	ImageURL        string    `json:"image_url"`
	ContextFeatures string    `json:"context_features"`
	CreatedAt       time.Time `json:"created_at"`
	DecisionID      string    `json:"decision_id,omitempty"`
}

type Event struct {
	ID          string    `json:"id"`
	AdID        string    `json:"ad_id"`
	EventType   string    `json:"event_type"`
	UserContext string    `json:"user_context"`
	DecisionID  string    `json:"decision_id,omitempty"`
	CreatedAt   time.Time `json:"created_at"`
}

type AdStats struct {
	AdID        string  `json:"ad_id"`
	Impressions int     `json:"impressions"`
	Clicks      int     `json:"clicks"`
	CTR         float64 `json:"ctr"`
}

type MabConfig struct {
	Algorithm       string     `json:"algorithm"`
	Alpha           float64    `json:"alpha"`
	Epsilon         float64    `json:"epsilon"`
	UcbC            float64    `json:"ucb_c"`
	WarmStartWeight float64    `json:"warm_start_weight"`
	UseWarmStart    bool       `json:"use_warm_start"`
	ModelResetAt    *time.Time `json:"model_reset_at,omitempty"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

type AdDecisionRecord struct {
	ID           string     `json:"id"`
	CampaignID   string     `json:"campaign_id"`
	CampaignName string     `json:"campaign_name"`
	AdID         string     `json:"ad_id"`
	ImageURL     string     `json:"image_url"`
	Algorithm    string     `json:"algorithm"`
	DecisionMode string     `json:"decision_mode"`
	LatencyMs    float64    `json:"latency_ms"`
	UserContext  string     `json:"user_context"`
	Clicked      bool       `json:"clicked"`
	ClickedAt    *time.Time `json:"clicked_at,omitempty"`
	CreatedAt    time.Time  `json:"created_at"`
}

type ContextFeature struct {
	ID          string    `json:"id"`
	FeatureType string    `json:"feature_type"`
	FeatureKey  string    `json:"feature_key"`
	Label       string    `json:"label"`
	IsActive    bool      `json:"is_active"`
	SortOrder   int       `json:"sort_order"`
	CreatedAt   time.Time `json:"created_at"`
}
