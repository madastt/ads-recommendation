package main

import (
	"database/sql"
	"fmt"
	"log"
	"net/http"
	"time"

	"paw/docs"
	"paw/internal/database"
	"paw/internal/handlers"
	localmw "paw/internal/middleware"
	"paw/internal/pb"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	httpSwagger "github.com/swaggo/http-swagger"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

// @title           AdTech MAB Optimization API
// @version         1.0
// @description     REST API serwera dla systemu optymalizacji reklam w oparciu o algorytmy Multi-Armed Bandit.
// @termsOfService  http://swagger.io/terms/

// @host      localhost:8080
// @BasePath  /api/v1

// @securityDefinitions.apiKey  BearerAuth
// @in                          header
// @name                        Authorization
// @description                 Wpisz token w formacie: Bearer <token_jwt>
//
// UWAGA: API udostępnia również publiczny kanał WebSocket pod adresem ws://localhost:8080/api/v1/ws
func main() {
	docs.SwaggerInfo.Host = "localhost:8443"
	docs.SwaggerInfo.Schemes = []string{"https"}
	db := database.InitDB()

	defer func(db *sql.DB) {
		err := db.Close()
		if err != nil {
			log.Printf("Błąd podczas zamykania połączenia z bazą danych: %v\n", err)
		}
	}(db)

	mabConn, err := grpc.NewClient("mab-engine:50051", grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		log.Fatalf("Krytyczny błąd: nie udało się zainicjalizować klienta gRPC: %v", err)
	}
	defer func(conn *grpc.ClientConn) {
		err := conn.Close()
		if err != nil {
			log.Printf("Błąd podczas zamykania połączenia gRPC: %v\n", err)
		}
	}(mabConn)

	mabClient := pb.NewMabEngineClient(mabConn)

	const maxSyncAttempts = 10
	var syncErr error

	for attempt := 1; attempt <= maxSyncAttempts; attempt++ {
		syncErr = handlers.HydrateMABState(db, mabClient)
		if syncErr == nil {
			break
		}

		log.Printf(
			"Synchronizacja MAB nie powiodła się (próba %d/%d): %v",
			attempt,
			maxSyncAttempts,
			syncErr,
		)

		if attempt < maxSyncAttempts {
			time.Sleep(time.Second)
		}
	}

	if syncErr != nil {
		log.Fatalf(
			"Nie udało się zsynchronizować modelu po %d próbach: %v",
			maxSyncAttempts,
			syncErr,
		)
	}

	r := chi.NewRouter()

	r.Use(middleware.RequestID)
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)

	statsHandler := &handlers.StatsHandler{DB: db}
	campaignHandler := &handlers.CampaignHandler{DB: db}
	adHandler := &handlers.AdHandler{
		DB:        db,
		MabClient: mabClient,
	}
	eventHandler := &handlers.EventHandler{
		DB:        db,
		MabClient: mabClient,
	}
	authHandler := &handlers.AuthHandler{DB: db}
	mabHandler := &handlers.MabHandler{
		DB:        db,
		MabClient: mabClient,
	}
	featureHandler := &handlers.FeatureHandler{
		DB:        db,
		MabClient: mabClient,
	}

	go handlers.HandleMessages()

	r.Get("/health", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, err := w.Write([]byte("Serwer AdTech działa poprawnie!"))
		if err != nil {
			log.Printf("Błąd podczas wysyłania odpowiedzi healthcheck: %v\n", err)
			return
		}
	})

	fs := http.FileServer(http.Dir("./uploads"))
	r.Handle("/uploads/*", http.StripPrefix("/uploads/", fs))

	r.Get("/swagger/*", httpSwagger.WrapHandler)

	r.Route("/api/v1", func(r chi.Router) {
		r.Get("/ws", handlers.HandleWebSocket)

		r.Group(func(r chi.Router) {
			r.Use(localmw.APILogger(db))

			r.Post("/auth/login", authHandler.Login)
			r.Post("/events", eventHandler.LogEvent)
			r.Get("/public/campaigns/active", campaignHandler.GetActiveCampaign)
			r.Get("/public/campaigns/{id}/ads", adHandler.GetPublicAdDecision)
			r.Get("/public/context-features", featureHandler.GetPublicFeatures)

			r.Group(func(r chi.Router) {
				r.Use(handlers.JWTMiddleware)
				r.Get("/admin/stats/api", statsHandler.GetAPIStats)
				r.Get("/admin/mab/config", mabHandler.GetConfig)
				r.Put("/admin/mab/config", mabHandler.UpdateConfig)
				r.Post("/admin/mab/reset", mabHandler.ResetModel)
				r.Get("/admin/mab/state", mabHandler.GetModelState)
				r.Post("/admin/mab/simulate", mabHandler.RunSimulation)
				r.Post("/admin/mab/simulate/live", mabHandler.RunLiveSimulation)
				r.Get("/admin/decisions", mabHandler.GetDecisionHistory)

				r.Get("/admin/context-features", featureHandler.GetAllFeatures)
				r.Post("/admin/context-features", featureHandler.CreateFeature)
				r.Put("/admin/context-features/{id}", featureHandler.UpdateFeature)
				r.Delete("/admin/context-features/{id}", featureHandler.DeleteFeature)

				r.Post("/campaigns", campaignHandler.CreateCampaign)
				r.Get("/campaigns", campaignHandler.GetCampaigns)
				r.Put("/campaigns/{id}", campaignHandler.UpdateCampaign)
				r.Delete("/campaigns/{id}", campaignHandler.DeleteCampaign)
				r.Get("/campaigns/{id}/ads", adHandler.GetAdsByCampaign)
				r.Get("/campaigns/{id}/stats", campaignHandler.GetCampaignStats)
				r.Post("/ads", adHandler.CreateAd)
				r.Delete("/ads/{id}", adHandler.DeleteAd)
				r.Get("/ads/{id}/click-stats", adHandler.GetAdClickStats)
			})
		})
	})

	port := ":8080"
	fmt.Printf("Uruchamianie serwera na porcie %s...\n", port)

	err = http.ListenAndServe(port, r)
	if err != nil {
		log.Fatalf("Krytyczny błąd serwera: %v", err)
	}
}
