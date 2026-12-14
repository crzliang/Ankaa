package r2

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"
)

var ErrNotConfigured = errors.New("Cloudflare R2 is not configured (missing R2_ENDPOINT/R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, or R2_SECRET_ACCESS_KEY)")

type Client struct {
	Endpoint        string
	Bucket          string
	AccessKeyID     string
	SecretAccessKey string
	PublicURL       string
	HTTPClient      *http.Client
}

type ObjectInfo struct {
	Key          string `json:"key"`
	URL          string `json:"url"`
	Size         int64  `json:"size"`
	LastModified string `json:"last_modified"`
}

func New(endpoint, bucket, accessKeyID, secretAccessKey, publicURL string) *Client {
	return &Client{
		Endpoint:        strings.TrimRight(strings.TrimSpace(endpoint), "/"),
		Bucket:          strings.TrimSpace(bucket),
		AccessKeyID:     strings.TrimSpace(accessKeyID),
		SecretAccessKey: strings.TrimSpace(secretAccessKey),
		PublicURL:       strings.TrimRight(strings.TrimSpace(publicURL), "/"),
		HTTPClient:      &http.Client{Timeout: 30 * time.Second},
	}
}

func (c *Client) Ready() bool {
	return c.Endpoint != "" && c.Bucket != "" && c.AccessKeyID != "" && c.SecretAccessKey != ""
}

func (c *Client) PublicURLFor(key string) string {
	clean := strings.TrimLeft(key, "/")
	if c.PublicURL != "" {
		return c.PublicURL + "/" + clean
	}
	return "/api/media/" + clean
}

// Get fetches an object from R2 using S3v4 signing and returns the raw HTTP response.
// Caller is responsible for closing resp.Body.
func (c *Client) Get(ctx context.Context, key, ifNoneMatch string) (*http.Response, error) {
	if !c.Ready() {
		return nil, ErrNotConfigured
	}
	cleanKey := strings.TrimLeft(key, "/")
	reqURL := fmt.Sprintf("%s/%s/%s", c.Endpoint, c.Bucket, escapePath(cleanKey))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, err
	}
	if ifNoneMatch != "" {
		req.Header.Set("If-None-Match", ifNoneMatch)
	}
	c.signV4(req, sha256Hex(nil), time.Now().UTC())
	return c.HTTPClient.Do(req)
}

func (c *Client) Upload(ctx context.Context, key, contentType string, data []byte) (string, error) {
	if !c.Ready() {
		return "", ErrNotConfigured
	}
	cleanKey := strings.TrimLeft(key, "/")
	reqURL := fmt.Sprintf("%s/%s/%s", c.Endpoint, c.Bucket, escapePath(cleanKey))
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, reqURL, bytes.NewReader(data))
	if err != nil {
		return "", err
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	req.Header.Set("Content-Type", contentType)
	req.ContentLength = int64(len(data))

	c.signV4(req, sha256Hex(data), time.Now().UTC())

	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return "", fmt.Errorf("R2 upload failed (%d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return c.PublicURLFor(cleanKey), nil
}

func (c *Client) Delete(ctx context.Context, key string) error {
	if !c.Ready() {
		return ErrNotConfigured
	}
	cleanKey := strings.TrimLeft(key, "/")
	reqURL := fmt.Sprintf("%s/%s/%s", c.Endpoint, c.Bucket, escapePath(cleanKey))
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, reqURL, nil)
	if err != nil {
		return err
	}
	c.signV4(req, sha256Hex(nil), time.Now().UTC())

	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("R2 delete failed (%d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

type listBucketResult struct {
	Contents []struct {
		Key          string `xml:"Key"`
		Size         int64  `xml:"Size"`
		LastModified string `xml:"LastModified"`
	} `xml:"Contents"`
}

func (c *Client) List(ctx context.Context, prefix string, maxKeys int) ([]ObjectInfo, error) {
	if !c.Ready() {
		return nil, ErrNotConfigured
	}
	if maxKeys <= 0 || maxKeys > 1000 {
		maxKeys = 500
	}
	q := url.Values{}
	q.Set("list-type", "2")
	q.Set("max-keys", fmt.Sprintf("%d", maxKeys))
	if prefix != "" {
		q.Set("prefix", prefix)
	}

	reqURL := fmt.Sprintf("%s/%s?%s", c.Endpoint, c.Bucket, q.Encode())
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, err
	}
	c.signV4(req, sha256Hex(nil), time.Now().UTC())

	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("R2 list failed (%d): %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var parsed listBucketResult
	if err := xml.Unmarshal(body, &parsed); err != nil {
		return nil, fmt.Errorf("decode R2 list xml: %w", err)
	}

	items := make([]ObjectInfo, 0, len(parsed.Contents))
	for _, obj := range parsed.Contents {
		items = append(items, ObjectInfo{
			Key:          obj.Key,
			URL:          c.PublicURLFor(obj.Key),
			Size:         obj.Size,
			LastModified: obj.LastModified,
		})
	}
	sort.Slice(items, func(i, j int) bool {
		return items[i].LastModified > items[j].LastModified
	})
	return items, nil
}

// signV4 signs an HTTP request using AWS Signature Version 4 for Cloudflare R2 (region="auto", service="s3").
func (c *Client) signV4(req *http.Request, payloadHash string, now time.Time) {
	const region = "auto"
	const service = "s3"

	amzDate := now.Format("20060102T150405Z")
	dateStamp := now.Format("20060102")

	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", payloadHash)

	host := req.URL.Host
	canonicalURI := req.URL.EscapedPath()
	if canonicalURI == "" {
		canonicalURI = "/"
	}
	canonicalQuery := canonicalQueryString(req.URL.Query())

	headerMap := map[string]string{
		"host":                 host,
		"x-amz-content-sha256": payloadHash,
		"x-amz-date":           amzDate,
	}
	if ct := req.Header.Get("Content-Type"); ct != "" {
		headerMap["content-type"] = strings.TrimSpace(ct)
	}

	keys := make([]string, 0, len(headerMap))
	for k := range headerMap {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	var canonHeaders strings.Builder
	for _, k := range keys {
		canonHeaders.WriteString(k)
		canonHeaders.WriteByte(':')
		canonHeaders.WriteString(headerMap[k])
		canonHeaders.WriteByte('\n')
	}
	signedHeaders := strings.Join(keys, ";")

	canonicalReq := strings.Join([]string{
		req.Method,
		canonicalURI,
		canonicalQuery,
		canonHeaders.String(),
		signedHeaders,
		payloadHash,
	}, "\n")

	credentialScope := fmt.Sprintf("%s/%s/%s/aws4_request", dateStamp, region, service)
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		sha256Hex([]byte(canonicalReq)),
	}, "\n")

	kDate := hmacSHA256([]byte("AWS4"+c.SecretAccessKey), dateStamp)
	kRegion := hmacSHA256(kDate, region)
	kService := hmacSHA256(kRegion, service)
	kSigning := hmacSHA256(kService, "aws4_request")
	signature := hex.EncodeToString(hmacSHA256(kSigning, stringToSign))

	authHeader := fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		c.AccessKeyID, credentialScope, signedHeaders, signature,
	)
	req.Header.Set("Authorization", authHeader)
}

func hmacSHA256(key []byte, data string) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(data))
	return mac.Sum(nil)
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func escapePath(p string) string {
	parts := strings.Split(p, "/")
	for i, part := range parts {
		parts[i] = url.PathEscape(part)
	}
	return strings.Join(parts, "/")
}

func canonicalQueryString(q url.Values) string {
	if len(q) == 0 {
		return ""
	}
	keys := make([]string, 0, len(q))
	for k := range q {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var parts []string
	for _, k := range keys {
		vals := append([]string(nil), q[k]...)
		sort.Strings(vals)
		for _, v := range vals {
			parts = append(parts, awsEncode(k)+"="+awsEncode(v))
		}
	}
	return strings.Join(parts, "&")
}

func awsEncode(s string) string {
	return strings.ReplaceAll(url.QueryEscape(s), "+", "%20")
}
