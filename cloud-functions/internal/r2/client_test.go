package r2_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ankaa-functions/internal/r2"
)

func TestR2UploadListDelete(t *testing.T) {
	var uploaded bool
	var deleted bool

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth := r.Header.Get("Authorization")
		if !strings.HasPrefix(auth, "AWS4-HMAC-SHA256 Credential=ak_test/") {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		switch r.Method {
		case http.MethodPut:
			uploaded = true
			w.WriteHeader(http.StatusOK)
		case http.MethodGet:
			w.Header().Set("Content-Type", "application/xml")
			_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <Contents>
    <Key>posts/2026/12/test.png</Key>
    <Size>1234</Size>
    <LastModified>2026-12-14T05:00:00.000Z</LastModified>
  </Contents>
</ListBucketResult>`))
		case http.MethodDelete:
			deleted = true
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	defer srv.Close()

	client := r2.New(srv.URL, "my-bucket", "ak_test", "sk_test", "https://img.example.com")
	ctx := context.Background()

	publicURL, err := client.Upload(ctx, "posts/2026/12/test.png", "image/png", []byte("png-data"))
	if err != nil {
		t.Fatalf("upload failed: %v", err)
	}
	if !uploaded || publicURL != "https://img.example.com/posts/2026/12/test.png" {
		t.Fatalf("unexpected upload result: uploaded=%v url=%s", uploaded, publicURL)
	}

	items, err := client.List(ctx, "posts/", 50)
	if err != nil {
		t.Fatalf("list failed: %v", err)
	}
	if len(items) != 1 || items[0].Key != "posts/2026/12/test.png" || items[0].URL != "https://img.example.com/posts/2026/12/test.png" {
		t.Fatalf("unexpected list items: %+v", items)
	}

	if err := client.Delete(ctx, "posts/2026/12/test.png"); err != nil {
		t.Fatalf("delete failed: %v", err)
	}
	if !deleted {
		t.Fatal("expected delete to be called")
	}
}
