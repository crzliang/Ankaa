package main

import (
	"bufio"
	"log"
	"net/http"
	"os"
	"strings"

	"github.com/go-chi/chi/v5"

	"ankaa-functions/internal/config"
	"ankaa-functions/internal/server"
)

func loadDotEnv(paths ...string) {
	for _, path := range paths {
		f, err := os.Open(path)
		if err != nil {
			continue
		}
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			line := strings.TrimSpace(sc.Text())
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			k, v, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			k = strings.TrimSpace(k)
			v = strings.Trim(strings.TrimSpace(v), `"'`)
			if k != "" && os.Getenv(k) == "" {
				_ = os.Setenv(k, v)
			}
		}
		_ = f.Close()
	}
}

func main() {
	loadDotEnv(".env", "../.env")

	cfg := config.Load()
	r := chi.NewRouter()
	r.Mount("/", server.NewHandler(cfg))

	if port := strings.TrimSpace(os.Getenv("PORT")); port != "" {
		log.Printf("Ankaa Go API listening on :%s (pg_configured=%v)", port, cfg.PGDataAPIURL != "" && cfg.PGSecretKey != "")
		if err := http.ListenAndServe(":"+port, r); err != nil {
			log.Fatal(err)
		}
		return
	}

	log.Printf("Ankaa Go Cloud Function listening on :9000 (pg_configured=%v)", cfg.PGDataAPIURL != "" && cfg.PGSecretKey != "")
	if err := http.ListenAndServe(":9000", r); err != nil {
		log.Fatal(err)
	}
}
