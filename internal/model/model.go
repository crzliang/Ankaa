package model

import "time"

type Post struct {
	ID           int64     `json:"id,omitempty"`
	Title        string    `json:"title"`
	Permalink    string    `json:"permalink"`
	Description  string    `json:"description"`
	Content      string    `json:"content,omitempty"`
	Category     string    `json:"category"`
	Tags         []string  `json:"tags"`
	PublishedAt  time.Time `json:"published_at"`
	UpdatedAt    time.Time `json:"updated_at,omitempty"`
	Draft        bool      `json:"draft"`
	Pin          int       `json:"pin"`
	AI           bool      `json:"ai"`
	AINote       string    `json:"ai_note"`
	PasswordHash string    `json:"password_hash,omitempty"`
	Encrypted    bool      `json:"encrypted,omitempty"`
	Views        int64     `json:"views"`
}

// PublicPost strips password_hash and marks whether the post is encrypted.
func (p Post) ToPublic(includeContent bool) Post {
	out := p
	out.Encrypted = p.PasswordHash != ""
	out.PasswordHash = ""
	if out.Tags == nil {
		out.Tags = []string{}
	}
	if !includeContent || out.Encrypted {
		out.Content = ""
	}
	return out
}

type PostNeighbor struct {
	Title     string `json:"title"`
	Permalink string `json:"permalink"`
}

type PostDetailResponse struct {
	Post Post          `json:"post"`
	Prev *PostNeighbor `json:"prev"`
	Next *PostNeighbor `json:"next"`
}

type PostListResponse struct {
	Items      []Post `json:"items"`
	Page       int    `json:"page"`
	Limit      int    `json:"limit"`
	Total      int    `json:"total"`
	TotalPages int    `json:"total_pages"`
}

type TaxonomyItem struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type Movie struct {
	ID            int64    `json:"id,omitempty"`
	Slug          string   `json:"slug"`
	Title         string   `json:"title"`
	OriginalTitle string   `json:"original_title"`
	Year          int      `json:"year"`
	WatchedDate   *string  `json:"watched_date"`
	Rating        float64  `json:"rating"`
	RatingSource  string   `json:"rating_source"`
	Poster        string   `json:"poster"`
	Genres        []string `json:"genres"`
	Country       string   `json:"country"`
	Director      string   `json:"director"`
	Status        string   `json:"status"`
	Tags          []string `json:"tags"`
	Review        string   `json:"review"`
	Draft         bool     `json:"draft"`
}

type Game struct {
	ID        int64  `json:"id,omitempty"`
	Year      int    `json:"year"`
	Platform  string `json:"platform"`
	Title     string `json:"title"`
	Image     string `json:"image"`
	Note      string `json:"note"`
	SortOrder int    `json:"sort_order"`
}

type FriendGroup struct {
	ID          int64    `json:"id,omitempty"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	SortOrder   int      `json:"sort_order"`
	Links       []Friend `json:"links,omitempty"`
}

type Friend struct {
	ID          int64  `json:"id,omitempty"`
	GroupID     int64  `json:"group_id"`
	Nickname    string `json:"nickname"`
	URL         string `json:"url"`
	Avatar      string `json:"avatar"`
	Description string `json:"description"`
	SortOrder   int    `json:"sort_order"`
}

type TravelRoute struct {
	ID       int64    `json:"id,omitempty"`
	Year     int      `json:"year"`
	Mode     string   `json:"mode"`
	FromCity string   `json:"from_city"`
	ToCity   string   `json:"to_city"`
	Dates    []string `json:"dates"`
	Note     string   `json:"note"`
	Curve    int      `json:"curve"`
}

type Page struct {
	Slug        string    `json:"slug"`
	Title       string    `json:"title"`
	Description string    `json:"description"`
	Content     string    `json:"content"`
	UpdatedAt   time.Time `json:"updated_at,omitempty"`
}

type SiteCounter struct {
	Path string `json:"path"`
	PV   int64  `json:"pv"`
	UV   int64  `json:"uv"`
}

type ViewStats struct {
	SitePV int64 `json:"site_pv"`
	SiteUV int64 `json:"site_uv"`
	PagePV int64 `json:"page_pv"`
	PageUV int64 `json:"page_uv"`
}

type Overview struct {
	Posts      int    `json:"posts"`
	Categories int    `json:"categories"`
	Tags       int    `json:"tags"`
	LatestDate string `json:"latest_date"`
	SitePV     int64  `json:"site_pv"`
	SiteUV     int64  `json:"site_uv"`
}

type SiteConfig struct {
	Name            string `json:"name"`
	Tagline         string `json:"tagline"`
	Description     string `json:"description"`
	Keywords        string `json:"keywords"`
	Author          string `json:"author"`
	Email           string `json:"email"`
	SiteURL         string `json:"site_url"`
	PostsPerPage    int    `json:"posts_per_page"`
	LicenseName     string `json:"license_name"`
	LicenseURL      string `json:"license_url"`
	FooterExtraName string `json:"footer_extra_name"`
	FooterExtraURL  string `json:"footer_extra_url"`
}

type SocialLink struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Href  string `json:"href"`
}

type Device struct {
	ID        int64  `json:"id,omitempty"`
	Title     string `json:"title"`
	Note      string `json:"note"`
	ANSI      string `json:"ansi"`
	SortOrder int    `json:"sort_order"`
}
