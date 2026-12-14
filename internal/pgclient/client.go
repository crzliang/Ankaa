package pgclient

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

var ErrNotConfigured = errors.New("EdgeOne Makers PostgreSQL is not configured (missing EDGEONE_PG_URL or EDGEONE_PG_SECRET_KEY)")

type APIError struct {
	Status int
	Body   string
}

func (e *APIError) Error() string {
	return fmt.Sprintf("postgrest error (%d): %s", e.Status, e.Body)
}

type Client struct {
	BaseURL    string
	SecretKey  string
	HTTPClient *http.Client
}

func New(baseURL, secretKey string) *Client {
	transport := &http.Transport{
		// Force HTTP/1.1 to avoid HTTP/2 stream INTERNAL_ERROR resets from EdgeOne PG gateway
		TLSNextProto:        make(map[string]func(authority string, c *tls.Conn) http.RoundTripper),
		MaxIdleConns:        20,
		MaxIdleConnsPerHost: 10,
		IdleConnTimeout:     30 * time.Second,
	}
	return &Client{
		BaseURL:   strings.TrimRight(baseURL, "/"),
		SecretKey: secretKey,
		HTTPClient: &http.Client{
			Timeout:   15 * time.Second,
			Transport: transport,
		},
	}
}

func (c *Client) Ready() bool {
	return c.BaseURL != "" && c.SecretKey != ""
}

func (c *Client) do(ctx context.Context, method, path string, query url.Values, body any, prefer string, dest any) (http.Header, error) {
	if !c.Ready() {
		return nil, ErrNotConfigured
	}
	fullURL := c.BaseURL + "/" + strings.TrimLeft(path, "/")
	if len(query) > 0 {
		fullURL += "?" + query.Encode()
	}

	var reqBody io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		reqBody = bytes.NewReader(raw)
	}

	req, err := http.NewRequestWithContext(ctx, method, fullURL, reqBody)
	if err != nil {
		return nil, err
	}
	req.Header.Set("apikey", c.SecretKey)
	req.Header.Set("Authorization", "Bearer "+c.SecretKey)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if prefer != "" {
		req.Header.Set("Prefer", prefer)
	}

	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return resp.Header, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return resp.Header, &APIError{
			Status: resp.StatusCode,
			Body:   strings.TrimSpace(string(respBytes)),
		}
	}
	if dest != nil && len(respBytes) > 0 {
		if err := json.Unmarshal(respBytes, dest); err != nil {
			return resp.Header, fmt.Errorf("decode postgrest response: %w", err)
		}
	}
	return resp.Header, nil
}

func (c *Client) Select(ctx context.Context, table string, query url.Values, dest any) error {
	_, err := c.do(ctx, http.MethodGet, table, query, nil, "", dest)
	return err
}

func (c *Client) SelectWithCount(ctx context.Context, table string, query url.Values, dest any) (int, error) {
	hdr, err := c.do(ctx, http.MethodGet, table, query, nil, "count=exact", dest)
	if err != nil {
		return 0, err
	}
	return parseContentRangeTotal(hdr.Get("Content-Range")), nil
}

func (c *Client) Insert(ctx context.Context, table string, payload any, dest any) error {
	_, err := c.do(ctx, http.MethodPost, table, nil, payload, "return=representation", dest)
	return err
}

func (c *Client) Upsert(ctx context.Context, table, onConflict string, payload any, dest any) error {
	q := url.Values{}
	if onConflict != "" {
		q.Set("on_conflict", onConflict)
	}
	_, err := c.do(ctx, http.MethodPost, table, q, payload, "resolution=merge-duplicates,return=representation", dest)
	return err
}

func (c *Client) Update(ctx context.Context, table string, query url.Values, payload any, dest any) error {
	_, err := c.do(ctx, http.MethodPatch, table, query, payload, "return=representation", dest)
	return err
}

func (c *Client) Delete(ctx context.Context, table string, query url.Values) error {
	_, err := c.do(ctx, http.MethodDelete, table, query, nil, "return=minimal", nil)
	return err
}

func (c *Client) RPC(ctx context.Context, fn string, payload any, dest any) error {
	_, err := c.do(ctx, http.MethodPost, "rpc/"+fn, nil, payload, "", dest)
	return err
}

func parseContentRangeTotal(hdr string) int {
	// Format: "0-9/42" or "*/42"
	idx := strings.LastIndex(hdr, "/")
	if idx < 0 || idx+1 >= len(hdr) {
		return 0
	}
	n, err := strconv.Atoi(strings.TrimSpace(hdr[idx+1:]))
	if err != nil {
		return 0
	}
	return n
}
