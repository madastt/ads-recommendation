# System optymalizacji wyświetlania reklam (Multi-Armed Bandit)

Rozproszona aplikacja internetowa służąca do dynamicznej optymalizacji doboru kreacji reklamowych w czasie rzeczywistym z wykorzystaniem algorytmów z rodziny **Multi-Armed Bandit** (w szczególności kontekstowego algorytmu **LinUCB**), zrealizowana w ramach pracy dyplomowej inżynierskiej.

## Architektura i stos technologiczny

* **Reverse Proxy / TLS / SPA:** Caddy 2 (automatyczny lokalny HTTPS/WSS)
* **Frontend (SPA):** React 19, Vite 8, React Router 7, Recharts, Axios (`adtech-front/`)
* **Backend API:** Go 1.26, Chi v5, JWT (HS256), bcrypt, Gorilla WebSocket, Swagger/OpenAPI (`cmd/api/`, `internal/`)
* **Silnik decyzyjny MAB:** Python 3.10, gRPC + Protocol Buffers, NumPy (`mab_engine/`) — implementacja **LinUCB**, **UCB1**, **Thompson Sampling**, **Epsilon-Greedy** oraz **Random**, wraz z modułem symulacji żalu $R(T)$
* **Baza danych:** PostgreSQL 15 (`db/init.sql`) + pomocniczy panel pgAdmin 4

## Uruchomienie aplikacji (Docker Compose)

Wymagane środowisko: Docker wraz z wtyczką Docker Compose.

```bash
docker compose up --build -d
```

Po starcie kontenerów (`docker compose ps` — wszystkie usługi ze statusem `Up`) aplikacja jest dostępna pod adresami:

* **Panel administracyjny:** `https://localhost:8443` (domyślne konto: `admin` / `admin123`)
* **Sklep demonstracyjny z Inspektorem MAB:** `https://localhost:8443/store`
* **Dokumentacja REST API (Swagger UI):** `https://localhost:8443/swagger/index.html`
* **Panel bazy danych (pgAdmin):** `http://localhost:5050`

Zatrzymanie środowiska z zachowaniem danych bazy i certyfikatów:

```bash
docker compose down
```

## Uruchamianie testów

* **Testy jednostkowe Go:** `go test -v ./internal/...`
* **Testy jednostkowe i gRPC Python:** `docker exec linucb_python python -m unittest discover -v`
* **Testy integracyjne API (Bruno):** kolekcja w katalogu `api-tests/`
* **Test obciążeniowy (k6):** `test.bat` (skrypt `loadtest.js`)
