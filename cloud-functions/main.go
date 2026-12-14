package main

import (
	"bufio"
	"log"
	"net/http"
	"os"
	"strings"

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
	// Load local .env for local development (no-op in EdgeOne Cloud Functions production)
	loadDotEnv(".env", "../.env")

	cfg := config.Load()
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "9000"
	}

	log.Printf("Ankaa Go Cloud Function listening on :%s (pg_configured=%v)", port, cfg.PGDataAPIURL != "" && cfg.PGSecretKey != "")
	if err := http.ListenAndServe(":"+port, server.NewHandler(cfg)); err != nil {
		log.Fatal(err)
	}
}
