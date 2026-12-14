-- =============================================================================
-- Ankaa Blog System · EdgeOne Makers PostgreSQL Migration (001_init.sql)
-- Idempotent schema, indexes, RPC functions, and RLS policies.
-- =============================================================================

-- 1. Posts --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.posts (
    id            BIGSERIAL PRIMARY KEY,
    title         TEXT NOT NULL,
    permalink     TEXT NOT NULL UNIQUE,
    description   TEXT NOT NULL DEFAULT '',
    content       TEXT NOT NULL DEFAULT '',
    category      TEXT NOT NULL DEFAULT '未分类',
    tags          TEXT[] NOT NULL DEFAULT '{}',
    published_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    draft         BOOLEAN NOT NULL DEFAULT FALSE,
    pin           INTEGER NOT NULL DEFAULT 0,
    ai            BOOLEAN NOT NULL DEFAULT FALSE,
    ai_note       TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL DEFAULT '',
    views         BIGINT NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_posts_published ON public.posts (draft, pin DESC, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category  ON public.posts (category);
CREATE INDEX IF NOT EXISTS idx_posts_tags      ON public.posts USING GIN (tags);

-- 2. Movies -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.movies (
    id            BIGSERIAL PRIMARY KEY,
    slug          TEXT NOT NULL UNIQUE,
    title         TEXT NOT NULL,
    original_title TEXT NOT NULL DEFAULT '',
    year          INTEGER NOT NULL DEFAULT 2026,
    watched_date  DATE,
    rating        NUMERIC(3,1) NOT NULL DEFAULT 0.0,
    rating_source TEXT NOT NULL DEFAULT '豆瓣',
    poster        TEXT NOT NULL DEFAULT '',
    genres        TEXT[] NOT NULL DEFAULT '{}',
    country       TEXT NOT NULL DEFAULT '',
    director      TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL DEFAULT 'watched',
    tags          TEXT[] NOT NULL DEFAULT '{}',
    review        TEXT NOT NULL DEFAULT '',
    draft         BOOLEAN NOT NULL DEFAULT FALSE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_movies_watched ON public.movies (draft, watched_date DESC NULLS LAST, year DESC);

-- 3. Games --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.games (
    id         BIGSERIAL PRIMARY KEY,
    title      TEXT NOT NULL,
    appid      BIGINT NOT NULL UNIQUE,
    hours      NUMERIC(8,1) NOT NULL DEFAULT 0.0,
    cover      TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_games_hours ON public.games (hours DESC, sort_order ASC);

-- 4. Friend Groups & Friends --------------------------------------------------
CREATE TABLE IF NOT EXISTS public.friend_groups (
    id          BIGSERIAL PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.friends (
    id          BIGSERIAL PRIMARY KEY,
    group_id    BIGINT NOT NULL REFERENCES public.friend_groups(id) ON DELETE CASCADE,
    nickname    TEXT NOT NULL,
    url         TEXT NOT NULL UNIQUE,
    avatar      TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_friends_group ON public.friends (group_id, sort_order ASC);

-- 5. Travel Routes ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.travel_routes (
    id         BIGSERIAL PRIMARY KEY,
    year       INTEGER NOT NULL,
    mode       TEXT NOT NULL,
    from_city  TEXT NOT NULL,
    to_city    TEXT NOT NULL,
    dates      TEXT[] NOT NULL DEFAULT '{}',
    note       TEXT NOT NULL DEFAULT '',
    curve      SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_travel_route UNIQUE (year, mode, from_city, to_city)
);

CREATE INDEX IF NOT EXISTS idx_travel_year ON public.travel_routes (year DESC, id ASC);

-- 6. Static Pages (e.g. About) ------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pages (
    slug        TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    content     TEXT NOT NULL DEFAULT '',
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6.5 Site Settings & Devices -------------------------------------------------
CREATE TABLE IF NOT EXISTS public.site_settings (
    key        TEXT PRIMARY KEY,
    value      JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.devices (
    id         BIGSERIAL PRIMARY KEY,
    title      TEXT NOT NULL,
    note       TEXT NOT NULL DEFAULT '',
    ansi       TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_devices_order ON public.devices (sort_order ASC, id ASC);

-- 7. Analytics (PV / UV) ------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.site_counters (
    path       TEXT PRIMARY KEY,
    pv         BIGINT NOT NULL DEFAULT 0,
    uv         BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.visitor_logs (
    id           BIGSERIAL PRIMARY KEY,
    path         TEXT NOT NULL,
    visitor_hash TEXT NOT NULL,
    visit_date   DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_visitor_day UNIQUE (path, visitor_hash, visit_date)
);

CREATE INDEX IF NOT EXISTS idx_visitor_logs_date ON public.visitor_logs (visit_date);

-- Atomic PV/UV recording function invoked via PostgREST /rest/v1/rpc/record_page_view
CREATE OR REPLACE FUNCTION public.record_page_view(
    p_path TEXT,
    p_visitor_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_site_is_new BOOLEAN := FALSE;
    v_page_is_new BOOLEAN := FALSE;
    v_site_pv BIGINT := 0;
    v_site_uv BIGINT := 0;
    v_page_pv BIGINT := 0;
    v_page_uv BIGINT := 0;
BEGIN
    -- Record site-level unique visitor for today
    INSERT INTO public.visitor_logs (path, visitor_hash, visit_date)
    VALUES ('__site__', p_visitor_hash, CURRENT_DATE)
    ON CONFLICT (path, visitor_hash, visit_date) DO NOTHING;
    GET DIAGNOSTICS v_site_is_new = ROW_COUNT;

    INSERT INTO public.site_counters (path, pv, uv, updated_at)
    VALUES ('__site__', 1, CASE WHEN v_site_is_new THEN 1 ELSE 0 END, NOW())
    ON CONFLICT (path) DO UPDATE
    SET pv = public.site_counters.pv + 1,
        uv = public.site_counters.uv + CASE WHEN v_site_is_new THEN 1 ELSE 0 END,
        updated_at = NOW()
    RETURNING pv, uv INTO v_site_pv, v_site_uv;

    -- Record page-level unique visitor for today
    IF p_path IS NOT NULL AND p_path <> '' AND p_path <> '__site__' THEN
        INSERT INTO public.visitor_logs (path, visitor_hash, visit_date)
        VALUES (p_path, p_visitor_hash, CURRENT_DATE)
        ON CONFLICT (path, visitor_hash, visit_date) DO NOTHING;
        GET DIAGNOSTICS v_page_is_new = ROW_COUNT;

        INSERT INTO public.site_counters (path, pv, uv, updated_at)
        VALUES (p_path, 1, CASE WHEN v_page_is_new THEN 1 ELSE 0 END, NOW())
        ON CONFLICT (path) DO UPDATE
        SET pv = public.site_counters.pv + 1,
            uv = public.site_counters.uv + CASE WHEN v_page_is_new THEN 1 ELSE 0 END,
            updated_at = NOW()
        RETURNING pv, uv INTO v_page_pv, v_page_uv;

        -- Also sync post views counter if path matches a post permalink
        UPDATE public.posts
        SET views = v_page_pv
        WHERE permalink = p_path OR permalink = (rtrim(p_path, '/') || '/');
    END IF;

    RETURN jsonb_build_object(
        'site_pv', v_site_pv,
        'site_uv', v_site_uv,
        'page_pv', v_page_pv,
        'page_uv', v_page_uv
    );
END;
$$;

-- 8. Row Level Security (RLS) -------------------------------------------------
-- All data access goes through Go Cloud Functions using service_role (sk_...),
-- which bypasses RLS. Enabling RLS with no anon policies ensures direct client
-- access cannot leak drafts, password hashes, or visitor logs.
ALTER TABLE public.posts         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movies        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.games         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friends       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.travel_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pages         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.devices       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visitor_logs  ENABLE ROW LEVEL SECURITY;

-- Ensure service_role has full privileges
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        GRANT USAGE ON SCHEMA public TO service_role;
        GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
        GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
        GRANT EXECUTE ON FUNCTION public.record_page_view(TEXT, TEXT) TO service_role;
    END IF;
END;
$$;
