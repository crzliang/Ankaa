package server

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"ankaa-functions/internal/auth"
	"ankaa-functions/internal/model"
)

func generateRandomPermalink() string {
	const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return "/archives/" + string(b) + "/"
}

func (s *Server) handleCapChallenge(w http.ResponseWriter, r *http.Request) {
	cfg := s.loadCapConfig(r)
	ch, err := s.cap.CreateChallengeWithConfig(cfg.Count, cfg.SaltSize, cfg.Difficulty)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create challenge")
		return
	}
	writeJSON(w, http.StatusOK, ch)
}

func (s *Server) handleCapRedeem(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token     string  `json:"token"`
		Solutions []int64 `json:"solutions"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"success": false, "error": "invalid request body"})
		return
	}
	res := s.cap.Redeem(req.Token, req.Solutions)
	if !res.Success {
		writeJSON(w, http.StatusBadRequest, res)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleAdminLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
		CapToken string `json:"cap_token"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if !s.cap.ValidateToken(req.CapToken) {
		writeError(w, http.StatusBadRequest, "请先完成人机验证")
		return
	}

	dbAuth := s.loadAdminAuth(r)
	expectedUser := firstNonEmpty(dbAuth.Username, s.cfg.AdminUsername)
	userOK := subtle.ConstantTimeCompare([]byte(req.Username), []byte(expectedUser)) == 1

	var passOK bool
	if dbAuth.PasswordHash != "" {
		passOK = auth.VerifyPassword(req.Password, dbAuth.PasswordHash)
	} else {
		passOK = subtle.ConstantTimeCompare([]byte(req.Password), []byte(s.cfg.AdminPassword)) == 1
	}

	if !userOK || !passOK {
		writeError(w, http.StatusUnauthorized, "用户名或密码错误")
		return
	}

	// If TOTP 2FA is enabled, issue a short-lived pending token and require 6-digit TOTP verification
	totpRec := s.loadTOTP(r)
	if totpRec.Enabled && totpRec.Secret != "" {
		pending, err := auth.SignToken("totp-pending:"+s.cfg.JWTSecret, req.Username, 3*time.Minute)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to sign pending token")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"requires_totp": true,
			"pending_token": pending,
		})
		return
	}

	token, err := auth.SignToken(s.cfg.JWTSecret, req.Username, 7*24*time.Hour)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to sign token")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token":    token,
		"username": req.Username,
	})
}

func (s *Server) handleAdminMe(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"authenticated": true,
		"username":      s.cfg.AdminUsername,
	})
}

func (s *Server) handleAdminCounts(w http.ResponseWriter, r *http.Request) {
	type idRow struct {
		ID int64 `json:"id"`
	}
	var (
		postsN, moviesN, gamesN, travelN, friendsN, devicesN, mediaN, socialsN int
		wg                                                                     sync.WaitGroup
	)

	countTable := func(table string, dst *int) {
		defer wg.Done()
		q := url.Values{"select": {"id"}}
		var rows []idRow
		if err := s.pg.Select(r.Context(), table, q, &rows); err == nil {
			*dst = len(rows)
		}
	}

	wg.Add(8)
	go countTable("posts", &postsN)
	go countTable("movies", &moviesN)
	go func() {
		defer wg.Done()
		if list, err := s.loadGameRecaps(r.Context()); err == nil {
			gamesN = len(list)
		}
	}()
	go countTable("travel_routes", &travelN)
	go countTable("friends", &friendsN)
	go countTable("devices", &devicesN)
	go func() {
		defer wg.Done()
		if s.r2.Ready() {
			if items, err := s.r2.List(r.Context(), "", 1000); err == nil {
				mediaN = len(items)
			}
		}
	}()
	go func() {
		defer wg.Done()
		q := url.Values{"select": {"key,value"}, "key": {"eq.socials"}, "limit": {"1"}}
		var rows []settingRow
		if err := s.pg.Select(r.Context(), "site_settings", q, &rows); err == nil && len(rows) > 0 {
			var list []model.SocialLink
			if json.Unmarshal(rows[0].Value, &list) == nil {
				for _, item := range list {
					if strings.TrimSpace(item.Href) != "" {
						socialsN++
					}
				}
			}
		}
	}()
	wg.Wait()

	writeJSON(w, http.StatusOK, map[string]int{
		"posts":   postsN,
		"media":   mediaN,
		"movies":  moviesN,
		"games":   gamesN,
		"travel":  travelN,
		"friends": friendsN,
		"devices": devicesN,
		"socials": socialsN,
	})
}

// --- Admin Posts ---

type postUpsertInput struct {
	Title       string   `json:"title"`
	Permalink   string   `json:"permalink"`
	Description string   `json:"description"`
	Content     string   `json:"content"`
	Category    string   `json:"category"`
	Tags        []string `json:"tags"`
	PublishedAt string   `json:"published_at"`
	Draft       bool     `json:"draft"`
	Pin         int      `json:"pin"`
	AI          bool     `json:"ai"`
	AINote      string   `json:"ai_note"`
	Password    *string  `json:"password"` // nil = keep existing on update; "" = clear; non-empty = set new hash
}

func (s *Server) handleAdminListPosts(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("select", postSummaryColumns)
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

func (s *Server) handleAdminGetPost(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	q := url.Values{}
	q.Set("select", postFullColumns)
	q.Set("id", "eq."+id)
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
	p := rows[0]
	p.Encrypted = p.PasswordHash != ""
	p.PasswordHash = ""
	if p.Tags == nil {
		p.Tags = []string{}
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) handleAdminCreatePost(w http.ResponseWriter, r *http.Request) {
	var in postUpsertInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(in.Title) == "" {
		writeError(w, http.StatusBadRequest, "title is required")
		return
	}
	permalink := strings.TrimSpace(in.Permalink)
	if permalink == "" {
		permalink = generateRandomPermalink()
	} else {
		permalink = normalizePermalink(permalink)
	}
	if in.Tags == nil {
		in.Tags = []string{}
	}
	if strings.TrimSpace(in.Category) == "" {
		in.Category = "未分类"
	}
	pub := time.Now()
	if s := strings.TrimSpace(in.PublishedAt); s != "" {
		t, err := parseFlexibleTime(s)
		if err != nil {
			writeError(w, http.StatusBadRequest, "发布时间格式无效")
			return
		}
		pub = t
	}
	pwHash := ""
	if in.Password != nil && strings.TrimSpace(*in.Password) != "" {
		h, err := auth.HashPassword(*in.Password)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "hash error")
			return
		}
		pwHash = h
	}

	payload := map[string]any{
		"title":         strings.TrimSpace(in.Title),
		"permalink":     permalink,
		"description":   in.Description,
		"content":       in.Content,
		"category":      strings.TrimSpace(in.Category),
		"tags":          in.Tags,
		"published_at":  pub.Format(time.RFC3339),
		"updated_at":    time.Now().Format(time.RFC3339),
		"draft":         in.Draft,
		"pin":           in.Pin,
		"ai":            in.AI,
		"ai_note":       in.AINote,
		"password_hash": pwHash,
	}

	var created []model.Post
	if err := s.pg.Insert(r.Context(), "posts", payload, &created); err != nil {
		handlePGError(w, err)
		return
	}
	if len(created) == 0 {
		writeError(w, http.StatusInternalServerError, "insert returned empty")
		return
	}
	writeJSON(w, http.StatusCreated, created[0].ToPublic(false))
}

func (s *Server) handleAdminUpdatePost(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var in postUpsertInput
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if in.Tags == nil {
		in.Tags = []string{}
	}
	payload := map[string]any{
		"title":       strings.TrimSpace(in.Title),
		"description": in.Description,
		"content":     in.Content,
		"category":    strings.TrimSpace(in.Category),
		"tags":        in.Tags,
		"updated_at":  time.Now().Format(time.RFC3339),
		"draft":       in.Draft,
		"pin":         in.Pin,
		"ai":          in.AI,
		"ai_note":     in.AINote,
	}
	if strings.TrimSpace(in.Permalink) != "" {
		payload["permalink"] = normalizePermalink(in.Permalink)
	}
	if s := strings.TrimSpace(in.PublishedAt); s != "" {
		t, err := parseFlexibleTime(s)
		if err != nil {
			writeError(w, http.StatusBadRequest, "发布时间格式无效")
			return
		}
		payload["published_at"] = t.Format(time.RFC3339)
	}
	if in.Password != nil {
		if strings.TrimSpace(*in.Password) == "" {
			payload["password_hash"] = ""
		} else {
			h, err := auth.HashPassword(*in.Password)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "hash error")
				return
			}
			payload["password_hash"] = h
		}
	}

	q := url.Values{}
	q.Set("id", "eq."+id)
	var updated []model.Post
	if err := s.pg.Update(r.Context(), "posts", q, payload, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	if len(updated) == 0 {
		writeError(w, http.StatusNotFound, "post not found")
		return
	}
	writeJSON(w, http.StatusOK, updated[0].ToPublic(false))
}

func (s *Server) handleAdminDeletePost(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	if err := s.pg.Delete(r.Context(), "posts", q); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// --- Admin Movies ---

func (s *Server) handleAdminCreateMovie(w http.ResponseWriter, r *http.Request) {
	var in model.Movie
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if in.Genres == nil {
		in.Genres = []string{}
	}
	if in.Tags == nil {
		in.Tags = []string{}
	}
	if in.Status == "" {
		in.Status = "watched"
	}
	if in.RatingSource == "" {
		in.RatingSource = "豆瓣"
	}
	in.ID = 0
	var created []model.Movie
	if err := s.pg.Insert(r.Context(), "movies", in, &created); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created[0])
}

func (s *Server) handleAdminUpdateMovie(w http.ResponseWriter, r *http.Request) {
	var in model.Movie
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	in.ID = 0
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	var updated []model.Movie
	if err := s.pg.Update(r.Context(), "movies", q, in, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	if len(updated) == 0 {
		writeError(w, http.StatusNotFound, "movie not found")
		return
	}
	writeJSON(w, http.StatusOK, updated[0])
}

func (s *Server) handleAdminDeleteMovie(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	if err := s.pg.Delete(r.Context(), "movies", q); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// --- Admin Games (Annual Recaps stored in site_settings: game_recaps) ---

func (s *Server) handleAdminCreateGame(w http.ResponseWriter, r *http.Request) {
	var in model.Game
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	in.Image = strings.TrimSpace(in.Image)
	if in.Image == "" {
		writeError(w, http.StatusBadRequest, "请上传或填写年度总结图片")
		return
	}
	if in.Year <= 0 {
		in.Year = time.Now().Year()
	}
	in.Platform = strings.TrimSpace(in.Platform)
	if in.Platform == "" {
		in.Platform = "Steam"
	}
	in.Title = strings.TrimSpace(in.Title)
	in.Note = strings.TrimSpace(in.Note)

	items, err := s.loadGameRecaps(r.Context())
	if err != nil {
		handlePGError(w, err)
		return
	}
	var maxID int64
	for _, it := range items {
		if it.ID > maxID {
			maxID = it.ID
		}
	}
	in.ID = maxID + 1
	items = append(items, in)
	if err := s.saveGameRecaps(r.Context(), items); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, in)
}

func (s *Server) handleAdminUpdateGame(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid game recap id")
		return
	}
	var in model.Game
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	in.Image = strings.TrimSpace(in.Image)
	if in.Image == "" {
		writeError(w, http.StatusBadRequest, "请上传或填写年度总结图片")
		return
	}
	if in.Year <= 0 {
		in.Year = time.Now().Year()
	}
	in.Platform = strings.TrimSpace(in.Platform)
	if in.Platform == "" {
		in.Platform = "Steam"
	}
	in.Title = strings.TrimSpace(in.Title)
	in.Note = strings.TrimSpace(in.Note)
	in.ID = id

	items, err := s.loadGameRecaps(r.Context())
	if err != nil {
		handlePGError(w, err)
		return
	}
	found := false
	for i := range items {
		if items[i].ID == id {
			items[i] = in
			found = true
			break
		}
	}
	if !found {
		writeError(w, http.StatusNotFound, "game recap not found")
		return
	}
	if err := s.saveGameRecaps(r.Context(), items); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, in)
}

func (s *Server) handleAdminDeleteGame(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid game recap id")
		return
	}
	items, err := s.loadGameRecaps(r.Context())
	if err != nil {
		handlePGError(w, err)
		return
	}
	next := make([]model.Game, 0, len(items))
	for _, it := range items {
		if it.ID != id {
			next = append(next, it)
		}
	}
	if err := s.saveGameRecaps(r.Context(), next); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// --- Admin Friends ---

func (s *Server) handleAdminCreateFriendGroup(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		SortOrder   int    `json:"sort_order"`
	}
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	var created []model.FriendGroup
	if err := s.pg.Insert(r.Context(), "friend_groups", in, &created); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created[0])
}

func (s *Server) handleAdminUpdateFriendGroup(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		SortOrder   int    `json:"sort_order"`
	}
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	var updated []model.FriendGroup
	if err := s.pg.Update(r.Context(), "friend_groups", q, in, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	if len(updated) == 0 {
		writeError(w, http.StatusNotFound, "friend group not found")
		return
	}
	writeJSON(w, http.StatusOK, updated[0])
}

func (s *Server) handleAdminDeleteFriendGroup(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	if err := s.pg.Delete(r.Context(), "friend_groups", q); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handleAdminCreateFriend(w http.ResponseWriter, r *http.Request) {
	var in model.Friend
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	in.ID = 0
	var created []model.Friend
	if err := s.pg.Insert(r.Context(), "friends", in, &created); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created[0])
}

func (s *Server) handleAdminUpdateFriend(w http.ResponseWriter, r *http.Request) {
	var in model.Friend
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	in.ID = 0
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	var updated []model.Friend
	if err := s.pg.Update(r.Context(), "friends", q, in, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	if len(updated) == 0 {
		writeError(w, http.StatusNotFound, "friend not found")
		return
	}
	writeJSON(w, http.StatusOK, updated[0])
}

func (s *Server) handleAdminDeleteFriend(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	if err := s.pg.Delete(r.Context(), "friends", q); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// --- Admin Travel ---

func (s *Server) handleAdminCreateTravel(w http.ResponseWriter, r *http.Request) {
	var in model.TravelRoute
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if in.Dates == nil {
		in.Dates = []string{}
	}
	in.ID = 0
	var created []model.TravelRoute
	if err := s.pg.Upsert(r.Context(), "travel_routes", "year,mode,from_city,to_city", in, &created); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created[0])
}

func (s *Server) handleAdminUpdateTravel(w http.ResponseWriter, r *http.Request) {
	var in model.TravelRoute
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if in.Dates == nil {
		in.Dates = []string{}
	}
	in.ID = 0
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	var updated []model.TravelRoute
	if err := s.pg.Update(r.Context(), "travel_routes", q, in, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	if len(updated) == 0 {
		writeError(w, http.StatusNotFound, "travel route not found")
		return
	}
	writeJSON(w, http.StatusOK, updated[0])
}

func (s *Server) handleAdminDeleteTravel(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	if err := s.pg.Delete(r.Context(), "travel_routes", q); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// --- Admin Pages ---

func (s *Server) handleAdminUpsertPage(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	var in struct {
		Title       string `json:"title"`
		Description string `json:"description"`
		Content     string `json:"content"`
	}
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	payload := map[string]any{
		"slug":        slug,
		"title":       in.Title,
		"description": in.Description,
		"content":     in.Content,
		"updated_at":  time.Now().Format(time.RFC3339),
	}
	var updated []model.Page
	if err := s.pg.Upsert(r.Context(), "pages", "slug", payload, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated[0])
}

func parseFlexibleTime(s string) (time.Time, error) {
	s = strings.TrimSpace(s)
	cst := time.FixedZone("CST", 8*3600)
	for _, layout := range []string{
		time.RFC3339Nano,
		"2006-01-02T15:04:05",
		"2006-01-02T15:04",
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
		"2006-01-02",
	} {
		if t, err := time.ParseInLocation(layout, s, cst); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid time: %q", s)
}
