package config

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"strings"
)

type Config struct {
	PGDataAPIURL    string
	PGSecretKey     string
	AdminUsername   string
	AdminPassword   string
	JWTSecret       string
	SiteURL         string
	SiteName        string
	SiteTagline     string
	AllowedOrigin   string
	R2Endpoint      string
	R2Bucket        string
	R2AccessKeyID   string
	R2SecretKey     string
	R2PublicURL     string
}

func firstEnv(keys ...string) string {
	for _, k := range keys {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			return v
		}
	}
	return ""
}

func normalizePGURL(raw string) string {
	u := strings.TrimRight(strings.TrimSpace(raw), "/")
	if u == "" {
		return ""
	}
	if !strings.HasSuffix(u, "/rest/v1") {
		u += "/rest/v1"
	}
	return u
}

func Load() Config {
	pgURL := normalizePGURL(firstEnv(
		"EDGEONE_PG_URL",
		"PG_DATA_API_URL",
		"MY_PG_URL",
		"SUPABASE_URL",
	))
	pgKey := firstEnv(
		"EDGEONE_PG_SECRET_KEY",
		"PG_SECRET_KEY",
		"MY_PG_SECRET_KEY",
		"SUPABASE_SERVICE_ROLE_KEY",
	)
	adminUser := firstEnv("ADMIN_USERNAME")
	if adminUser == "" {
		adminUser = "admin"
	}
	adminPass := firstEnv("ADMIN_PASSWORD")
	if adminPass == "" {
		adminPass = "admin123"
	}
	jwtSecret := firstEnv("JWT_SECRET")
	if jwtSecret == "" {
		sum := sha256.Sum256([]byte("ankaa-jwt:" + adminPass + ":" + pgKey))
		jwtSecret = hex.EncodeToString(sum[:])
	}
	siteURL := strings.TrimRight(firstEnv("SITE_URL"), "/")
	if siteURL == "" {
		siteURL = "https://blog.crzliang.cn"
	}
	siteName := firstEnv("SITE_NAME")
	if siteName == "" {
		siteName = "crzliang"
	}
	siteTagline := firstEnv("SITE_TAGLINE")
	if siteTagline == "" {
		siteTagline = "记录片刻，拾起光阴"
	}
	allowedOrigin := firstEnv("ALLOWED_ORIGIN")
	if allowedOrigin == "" {
		allowedOrigin = "*"
	}

	r2Endpoint := strings.TrimRight(firstEnv("R2_ENDPOINT"), "/")
	if r2Endpoint == "" {
		if accID := firstEnv("R2_ACCOUNT_ID"); accID != "" {
			r2Endpoint = "https://" + accID + ".r2.cloudflarestorage.com"
		}
	}

	return Config{
		PGDataAPIURL:  pgURL,
		PGSecretKey:   pgKey,
		AdminUsername: adminUser,
		AdminPassword: adminPass,
		JWTSecret:     jwtSecret,
		SiteURL:       siteURL,
		SiteName:      siteName,
		SiteTagline:   siteTagline,
		AllowedOrigin: allowedOrigin,
		R2Endpoint:    r2Endpoint,
		R2Bucket:      firstEnv("R2_BUCKET"),
		R2AccessKeyID: firstEnv("R2_ACCESS_KEY_ID"),
		R2SecretKey:   firstEnv("R2_SECRET_ACCESS_KEY"),
		R2PublicURL:   strings.TrimRight(firstEnv("R2_PUBLIC_URL"), "/"),
	}
}
