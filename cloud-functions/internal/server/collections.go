package server

import (
	"net/http"
	"net/url"
	"sort"

	"ankaa-functions/internal/model"
)

func (s *Server) handleListMovies(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("select", "*")
	q.Set("draft", "eq.false")
	q.Set("order", "watched_date.desc.nullslast,year.desc,id.desc")

	var movies []model.Movie
	if err := s.pg.Select(r.Context(), "movies", q, &movies); err != nil {
		handlePGError(w, err)
		return
	}
	if movies == nil {
		movies = []model.Movie{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": movies})
}

func (s *Server) handleListGames(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("select", "*")
	q.Set("order", "hours.desc,sort_order.asc,id.asc")

	var games []model.Game
	if err := s.pg.Select(r.Context(), "games", q, &games); err != nil {
		handlePGError(w, err)
		return
	}
	if games == nil {
		games = []model.Game{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": games})
}

func (s *Server) handleListFriends(w http.ResponseWriter, r *http.Request) {
	gq := url.Values{}
	gq.Set("select", "*")
	gq.Set("order", "sort_order.asc,id.asc")
	var groups []model.FriendGroup
	if err := s.pg.Select(r.Context(), "friend_groups", gq, &groups); err != nil {
		handlePGError(w, err)
		return
	}

	fq := url.Values{}
	fq.Set("select", "*")
	fq.Set("order", "sort_order.asc,id.asc")
	var friends []model.Friend
	if err := s.pg.Select(r.Context(), "friends", fq, &friends); err != nil {
		handlePGError(w, err)
		return
	}

	byGroup := make(map[int64][]model.Friend)
	for _, f := range friends {
		byGroup[f.GroupID] = append(byGroup[f.GroupID], f)
	}
	for i := range groups {
		links := byGroup[groups[i].ID]
		if links == nil {
			links = []model.Friend{}
		}
		groups[i].Links = links
	}
	if groups == nil {
		groups = []model.FriendGroup{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"groups": groups})
}

func (s *Server) handleListTravel(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("select", "*")
	q.Set("order", "year.desc,id.asc")

	var routes []model.TravelRoute
	if err := s.pg.Select(r.Context(), "travel_routes", q, &routes); err != nil {
		handlePGError(w, err)
		return
	}
	if routes == nil {
		routes = []model.TravelRoute{}
	}

	// Also group by year for convenience
	type yearGroup struct {
		Year     int                 `json:"year"`
		Segments []model.TravelRoute `json:"segments"`
	}
	yearMap := make(map[int][]model.TravelRoute)
	for _, rt := range routes {
		if rt.Dates == nil {
			rt.Dates = []string{}
		}
		yearMap[rt.Year] = append(yearMap[rt.Year], rt)
	}
	years := make([]yearGroup, 0, len(yearMap))
	for y, segs := range yearMap {
		years = append(years, yearGroup{Year: y, Segments: segs})
	}
	sort.Slice(years, func(i, j int) bool { return years[i].Year > years[j].Year })

	writeJSON(w, http.StatusOK, map[string]any{
		"years":  years,
		"routes": routes,
	})
}

func (s *Server) handleGetPage(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	q := url.Values{}
	q.Set("select", "*")
	q.Set("slug", "eq."+slug)
	q.Set("limit", "1")

	var pages []model.Page
	if err := s.pg.Select(r.Context(), "pages", q, &pages); err != nil {
		handlePGError(w, err)
		return
	}
	if len(pages) == 0 {
		if slug == "about" {
			writeJSON(w, http.StatusOK, model.Page{
				Slug:        "about",
				Title:       "关于",
				Description: "",
				Content:     "",
			})
			return
		}
		writeError(w, http.StatusNotFound, "page not found")
		return
	}
	writeJSON(w, http.StatusOK, pages[0])
}
