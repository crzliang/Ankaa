package server

import (
	"context"
	"encoding/xml"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"ankaa-functions/internal/auth"
	"ankaa-functions/internal/model"
)

const postSummaryColumns = "id,title,permalink,description,category,tags,published_at,updated_at,draft,pin,ai,ai_note,password_hash,views"
const postFullColumns = "id,title,permalink,description,content,category,tags,published_at,updated_at,draft,pin,ai,ai_note,password_hash,views"

var (
	reCodeFence   = regexp.MustCompile("(?s)```.*?```")
	reImage       = regexp.MustCompile(`!\[[^\]]*\]\([^)]*\)`)
	reLink        = regexp.MustCompile(`\[([^\]]+)\]\([^)]*\)`)
	reHTMLTag     = regexp.MustCompile(`<[^>]+>`)
	reAdmonition  = regexp.MustCompile(`(?m)^:{3,}.*$`)
	reHeadingLine = regexp.MustCompile(`(?m)^#{1,6}\s+`)
	reQuoteOrList = regexp.MustCompile(`(?m)^\s*([>*+-]|\d+\.)\s+`)
	reInlineMark  = regexp.MustCompile("[`*_~]+")
	reWhitespace  = regexp.MustCompile(`\s+`)
)

func extractExcerpt(md string, maxRunes int) string {
	s := reCodeFence.ReplaceAllString(md, " ")
	s = reAdmonition.ReplaceAllString(s, " ")
	s = reImage.ReplaceAllString(s, " ")
	s = reLink.ReplaceAllString(s, "$1")
	s = reHTMLTag.ReplaceAllString(s, " ")
	s = reHeadingLine.ReplaceAllString(s, "")
	s = reQuoteOrList.ReplaceAllString(s, "")
	s = reInlineMark.ReplaceAllString(s, "")
	s = strings.TrimSpace(reWhitespace.ReplaceAllString(s, " "))
	if s == "" {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	return string(runes[:maxRunes]) + "..."
}

func (s *Server) fillMissingDescriptions(ctx context.Context, items []model.Post) {
	var missingIDs []string
	for i := range items {
		if strings.TrimSpace(items[i].Description) == "" {
			if items[i].Encrypted {
				items[i].Description = "此文章已加密..."
			} else {
				missingIDs = append(missingIDs, strconv.FormatInt(items[i].ID, 10))
			}
		}
	}
	if len(missingIDs) == 0 {
		return
	}
	q := url.Values{}
	q.Set("select", "id,content")
	q.Set("id", "in.("+strings.Join(missingIDs, ",")+")")
	var rows []struct {
		ID      int64  `json:"id"`
		Content string `json:"content"`
	}
	if err := s.pg.Select(ctx, "posts", q, &rows); err != nil {
		return
	}
	contentByID := make(map[int64]string, len(rows))
	for _, r := range rows {
		contentByID[r.ID] = r.Content
	}
	for i := range items {
		if strings.TrimSpace(items[i].Description) == "" && !items[i].Encrypted {
			if c, ok := contentByID[items[i].ID]; ok {
				items[i].Description = extractExcerpt(c, 20)
			}
		}
	}
}

func normalizePermalink(p string) string {
	p = strings.TrimSpace(p)
	if p == "" {
		return "/"
	}
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	if !strings.HasSuffix(p, "/") {
		p += "/"
	}
	return p
}

func (s *Server) handleHome(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	var (
		wg      sync.WaitGroup
		raw     []model.Post
		postErr error
		siteCfg model.SiteConfig
		socials []model.SocialLink
		sitePV  int64
		siteUV  int64
	)

	wg.Add(3)
	go func() {
		defer wg.Done()
		q := url.Values{}
		q.Set("select", postSummaryColumns)
		q.Set("draft", "eq.false")
		q.Set("order", "pin.desc,published_at.desc")
		postErr = s.pg.Select(ctx, "posts", q, &raw)
	}()
	go func() {
		defer wg.Done()
		siteCfg, socials = s.loadPublicSettings(ctx)
	}()
	go func() {
		defer wg.Done()
		cq := url.Values{}
		cq.Set("select", "path,pv,uv")
		cq.Set("path", "eq.__site__")
		var counters []model.SiteCounter
		if err := s.pg.Select(ctx, "site_counters", cq, &counters); err == nil && len(counters) > 0 {
			sitePV = counters[0].PV
			siteUV = counters[0].UV
		}
	}()
	wg.Wait()

	if postErr != nil {
		handlePGError(w, postErr)
		return
	}

	cats := make(map[string]struct{})
	tags := make(map[string]struct{})
	var latestTime time.Time
	for _, p := range raw {
		if p.Category != "" {
			cats[p.Category] = struct{}{}
		}
		for _, t := range p.Tags {
			if t != "" {
				tags[t] = struct{}{}
			}
		}
		if p.PublishedAt.After(latestTime) {
			latestTime = p.PublishedAt
		}
	}
	latest := ""
	if !latestTime.IsZero() {
		cst := time.FixedZone("CST", 8*3600)
		latest = latestTime.In(cst).Format("2006-01-02")
	}

	limit := siteCfg.PostsPerPage
	if limit < 1 || limit > 100 {
		limit = 10
	}
	total := len(raw)
	end := limit
	if end > total {
		end = total
	}
	pageItems := make([]model.Post, 0, end)
	for _, p := range raw[:end] {
		pageItems = append(pageItems, p.ToPublic(false))
	}
	s.fillMissingDescriptions(ctx, pageItems)
	totalPages := int(math.Ceil(float64(total) / float64(limit)))
	if totalPages < 1 {
		totalPages = 1
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"settings": map[string]any{
			"site":    siteCfg,
			"socials": socials,
		},
		"overview": model.Overview{
			Posts:      total,
			Categories: len(cats),
			Tags:       len(tags),
			LatestDate: latest,
			SitePV:     sitePV,
			SiteUV:     siteUV,
		},
		"posts": map[string]any{
			"items":       pageItems,
			"page":        1,
			"limit":       limit,
			"total":       total,
			"total_pages": totalPages,
		},
	})
}

func (s *Server) handleOverview(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("select", "category,tags,published_at")
	q.Set("draft", "eq.false")
	q.Set("order", "published_at.desc")

	var posts []model.Post
	if err := s.pg.Select(r.Context(), "posts", q, &posts); err != nil {
		handlePGError(w, err)
		return
	}

	cats := make(map[string]struct{})
	tags := make(map[string]struct{})
	for _, p := range posts {
		if p.Category != "" {
			cats[p.Category] = struct{}{}
		}
		for _, t := range p.Tags {
			if t != "" {
				tags[t] = struct{}{}
			}
		}
	}

	latest := ""
	if len(posts) > 0 {
		cst := time.FixedZone("CST", 8*3600)
		latest = posts[0].PublishedAt.In(cst).Format("2006-01-02")
	}

	var sitePV, siteUV int64
	cq := url.Values{}
	cq.Set("select", "path,pv,uv")
	cq.Set("path", "eq.__site__")
	var counters []model.SiteCounter
	if err := s.pg.Select(r.Context(), "site_counters", cq, &counters); err == nil && len(counters) > 0 {
		sitePV = counters[0].PV
		siteUV = counters[0].UV
	}

	writeJSON(w, http.StatusOK, model.Overview{
		Posts:      len(posts),
		Categories: len(cats),
		Tags:       len(tags),
		LatestDate: latest,
		SitePV:     sitePV,
		SiteUV:     siteUV,
	})
}

func (s *Server) handleListPosts(w http.ResponseWriter, r *http.Request) {
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit < 1 || limit > 100 {
		limit = 10
	}
	category := strings.TrimSpace(r.URL.Query().Get("category"))
	tag := strings.TrimSpace(r.URL.Query().Get("tag"))

	q := url.Values{}
	q.Set("select", postSummaryColumns)
	q.Set("draft", "eq.false")
	q.Set("order", "pin.desc,published_at.desc")
	if category != "" {
		q.Set("category", "eq."+category)
	}
	if tag != "" {
		// PostgREST array contains: tags=cs.{"tag"}
		escaped := strings.ReplaceAll(tag, `"`, `\"`)
		q.Set("tags", `cs.{"`+escaped+`"}`)
	}

	var raw []model.Post
	if err := s.pg.Select(r.Context(), "posts", q, &raw); err != nil {
		handlePGError(w, err)
		return
	}

	total := len(raw)
	start := (page - 1) * limit
	if start > total {
		start = total
	}
	end := start + limit
	if end > total {
		end = total
	}

	items := make([]model.Post, 0, end-start)
	for _, p := range raw[start:end] {
		items = append(items, p.ToPublic(false))
	}
	s.fillMissingDescriptions(r.Context(), items)
	totalPages := int(math.Ceil(float64(total) / float64(limit)))
	if totalPages < 1 {
		totalPages = 1
	}

	writeJSON(w, http.StatusOK, model.PostListResponse{
		Items:      items,
		Page:       page,
		Limit:      limit,
		Total:      total,
		TotalPages: totalPages,
	})
}

func (s *Server) handleGetPostByPermalink(w http.ResponseWriter, r *http.Request) {
	permalink := normalizePermalink(r.URL.Query().Get("permalink"))
	q := url.Values{}
	q.Set("select", postFullColumns)
	q.Set("permalink", "eq."+permalink)
	q.Set("draft", "eq.false")
	q.Set("limit", "1")

	var rows []model.Post
	if err := s.pg.Select(r.Context(), "posts", q, &rows); err != nil {
		handlePGError(w, err)
		return
	}
	if len(rows) == 0 {
		writeError(w, http.StatusNotFound, "post not found")
		return
	}
	post := rows[0].ToPublic(true)

	// Fetch ordered list of published permalinks/titles for prev/next navigation
	nq := url.Values{}
	nq.Set("select", "title,permalink")
	nq.Set("draft", "eq.false")
	nq.Set("order", "pin.desc,published_at.desc")
	var all []model.PostNeighbor
	var prev, next *model.PostNeighbor
	if err := s.pg.Select(r.Context(), "posts", nq, &all); err == nil {
		for i, item := range all {
			if item.Permalink == post.Permalink {
				if i > 0 {
					p := all[i-1]
					prev = &p
				}
				if i+1 < len(all) {
					n := all[i+1]
					next = &n
				}
				break
			}
		}
	}

	writeJSON(w, http.StatusOK, model.PostDetailResponse{
		Post: post,
		Prev: prev,
		Next: next,
	})
}

func (s *Server) handleUnlockPost(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Permalink string `json:"permalink"`
		Password  string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	permalink := normalizePermalink(req.Permalink)
	q := url.Values{}
	q.Set("select", "content,password_hash")
	q.Set("permalink", "eq."+permalink)
	q.Set("draft", "eq.false")
	q.Set("limit", "1")

	var rows []model.Post
	if err := s.pg.Select(r.Context(), "posts", q, &rows); err != nil {
		handlePGError(w, err)
		return
	}
	if len(rows) == 0 {
		writeError(w, http.StatusNotFound, "post not found")
		return
	}
	if rows[0].PasswordHash != "" && !auth.VerifyPassword(req.Password, rows[0].PasswordHash) {
		writeError(w, http.StatusForbidden, "密码不正确")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"content": rows[0].Content,
	})
}

func (s *Server) handleTimeline(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("select", postSummaryColumns)
	q.Set("draft", "eq.false")
	q.Set("order", "pin.desc,published_at.desc")

	var raw []model.Post
	if err := s.pg.Select(r.Context(), "posts", q, &raw); err != nil {
		handlePGError(w, err)
		return
	}
	items := make([]model.Post, 0, len(raw))
	for _, p := range raw {
		items = append(items, p.ToPublic(false))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCategories(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("select", "category")
	q.Set("draft", "eq.false")

	var rows []struct {
		Category string `json:"category"`
	}
	if err := s.pg.Select(r.Context(), "posts", q, &rows); err != nil {
		handlePGError(w, err)
		return
	}
	counts := make(map[string]int)
	for _, row := range rows {
		if row.Category != "" {
			counts[row.Category]++
		}
	}
	out := make([]model.TaxonomyItem, 0, len(counts))
	for name, count := range counts {
		out = append(out, model.TaxonomyItem{Name: name, Count: count})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Name < out[j].Name
	})
	writeJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (s *Server) handleTags(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("select", "tags")
	q.Set("draft", "eq.false")

	var rows []struct {
		Tags []string `json:"tags"`
	}
	if err := s.pg.Select(r.Context(), "posts", q, &rows); err != nil {
		handlePGError(w, err)
		return
	}
	counts := make(map[string]int)
	for _, row := range rows {
		for _, t := range row.Tags {
			if t != "" {
				counts[t]++
			}
		}
	}
	out := make([]model.TaxonomyItem, 0, len(counts))
	for name, count := range counts {
		out = append(out, model.TaxonomyItem{Name: name, Count: count})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Name < out[j].Name
	})
	writeJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	kw := strings.TrimSpace(r.URL.Query().Get("q"))
	if kw == "" {
		writeJSON(w, http.StatusOK, map[string]any{"items": []model.Post{}, "query": ""})
		return
	}
	// Sanitize PostgREST filter special chars
	safe := strings.NewReplacer(",", " ", "(", " ", ")", " ", "*", "").Replace(kw)
	pattern := "*" + safe + "*"

	q := url.Values{}
	q.Set("select", postSummaryColumns)
	q.Set("draft", "eq.false")
	q.Set("password_hash", "eq.")
	q.Set("or", fmt.Sprintf("(title.ilike.%s,description.ilike.%s,content.ilike.%s,category.ilike.%s)", pattern, pattern, pattern, pattern))
	q.Set("order", "pin.desc,published_at.desc")
	q.Set("limit", "30")

	var raw []model.Post
	if err := s.pg.Select(r.Context(), "posts", q, &raw); err != nil {
		handlePGError(w, err)
		return
	}
	items := make([]model.Post, 0, len(raw))
	for _, p := range raw {
		items = append(items, p.ToPublic(false))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items": items,
		"query": kw,
	})
}

type rssDoc struct {
	XMLName xml.Name   `xml:"rss"`
	Version string     `xml:"version,attr"`
	Channel rssChannel `xml:"channel"`
}

type rssChannel struct {
	Title       string    `xml:"title"`
	Link        string    `xml:"link"`
	Description string    `xml:"description"`
	Language    string    `xml:"language"`
	Items       []rssItem `xml:"item"`
}

type rssItem struct {
	Title       string `xml:"title"`
	Link        string `xml:"link"`
	GUID        string `xml:"guid"`
	Description string `xml:"description"`
	Category    string `xml:"category,omitempty"`
	PubDate     string `xml:"pubDate"`
}

func (s *Server) handleRSS(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("select", postSummaryColumns)
	q.Set("draft", "eq.false")
	q.Set("password_hash", "eq.")
	q.Set("order", "published_at.desc")
	q.Set("limit", "30")

	var raw []model.Post
	if err := s.pg.Select(r.Context(), "posts", q, &raw); err != nil {
		handlePGError(w, err)
		return
	}

	items := make([]rssItem, 0, len(raw))
	for _, p := range raw {
		link := s.cfg.SiteURL + p.Permalink
		items = append(items, rssItem{
			Title:       p.Title,
			Link:        link,
			GUID:        link,
			Description: p.Description,
			Category:    p.Category,
			PubDate:     p.PublishedAt.Format(time.RFC1123Z),
		})
	}

	doc := rssDoc{
		Version: "2.0",
		Channel: rssChannel{
			Title:       s.cfg.SiteName,
			Link:        s.cfg.SiteURL,
			Description: s.cfg.SiteTagline,
			Language:    "zh-CN",
			Items:       items,
		},
	}

	out, err := xml.MarshalIndent(doc, "", "  ")
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/rss+xml; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(xml.Header))
	_, _ = w.Write(out)
}
