import { compressImageToWebP } from './image';

export interface Post {
	id: number;
	title: string;
	permalink: string;
	description: string;
	content?: string;
	category: string;
	tags: string[];
	published_at: string;
	updated_at?: string;
	draft: boolean;
	pin: number;
	ai: boolean;
	ai_note: string;
	encrypted?: boolean;
	views: number;
}

export interface PostNeighbor {
	title: string;
	permalink: string;
}

export interface PostDetailResponse {
	post: Post;
	prev: PostNeighbor | null;
	next: PostNeighbor | null;
}

export interface PostListResponse {
	items: Post[];
	page: number;
	limit: number;
	total: number;
	total_pages: number;
}

export interface TaxonomyItem {
	name: string;
	count: number;
}

export interface Overview {
	posts: number;
	categories: number;
	tags: number;
	latest_date: string;
	site_pv: number;
	site_uv: number;
}

export interface ViewStats {
	site_pv: number;
	site_uv: number;
	page_pv: number;
	page_uv: number;
}

export interface Movie {
	id: number;
	slug: string;
	title: string;
	original_title: string;
	year: number;
	watched_date: string | null;
	rating: number;
	rating_source: string;
	poster: string;
	genres: string[];
	country: string;
	director: string;
	status: 'watched' | 'rewatched' | 'watchlist';
	tags: string[];
	review: string;
	draft: boolean;
}

export interface Game {
	id: number;
	year: number;
	platform: string;
	title: string;
	image: string;
	note: string;
	sort_order: number;
}

export interface Friend {
	id: number;
	group_id: number;
	nickname: string;
	url: string;
	avatar: string;
	description: string;
	sort_order: number;
}

export interface FriendGroup {
	id: number;
	name: string;
	description: string;
	sort_order: number;
	links: Friend[];
}

export type TravelMode = 'crh' | 'train' | 'flight' | 'car' | 'motorcycle';

export interface TravelRoute {
	id: number;
	year: number;
	mode: TravelMode;
	from_city: string;
	to_city: string;
	dates: string[];
	note: string;
	curve: number;
}

export interface TravelYearGroup {
	year: number;
	segments: TravelRoute[];
}

export interface PageContent {
	slug: string;
	title: string;
	description: string;
	content: string;
	updated_at?: string;
}

export interface MediaObject {
	key: string;
	url: string;
	size: number;
	last_modified: string;
}

export interface UploadResult {
	key: string;
	url: string;
	size: number;
	content_type: string;
	filename: string;
}

export interface SiteConfig {
	name: string;
	tagline: string;
	description: string;
	keywords: string;
	author: string;
	email: string;
	site_url: string;
	posts_per_page: number;
	license_name: string;
	license_url: string;
	footer_extra_name: string;
	footer_extra_url: string;
}

export interface SocialLink {
	id: string;
	label: string;
	href: string;
}

export interface Device {
	id: number;
	title: string;
	note: string;
	ansi: string;
	sort_order: number;
}

export interface AdminAuthConfig {
	username: string;
	effective_username: string;
	has_custom_password: boolean;
}

export interface PasskeyItem {
	id: string;
	name: string;
	alg: number;
	created_at: string;
	last_used_at?: string;
}

export interface CapConfig {
	count: number;
	salt_size: number;
	difficulty: number;
}

export interface HomeBootstrap {
	settings: { site: SiteConfig; socials: SocialLink[] };
	overview: Overview;
	posts: PostListResponse;
}

declare global {
	interface Window {
		__ANKAA_HOME__?: Promise<HomeBootstrap | null>;
	}
}

export interface AdminLoginResponse {
	token?: string;
	username?: string;
	requires_totp?: boolean;
	pending_token?: string;
}

const TOKEN_KEY = 'ankaa-admin-token';

export function getAdminToken(): string | null {
	try {
		return localStorage.getItem(TOKEN_KEY);
	} catch {
		return null;
	}
}

export function setAdminToken(token: string | null) {
	try {
		if (token) localStorage.setItem(TOKEN_KEY, token);
		else localStorage.removeItem(TOKEN_KEY);
	} catch {}
}

const publicCache = new Map<string, { data: any; ts: number }>();
const inFlight = new Map<string, Promise<any>>();
const PUBLIC_CACHE_TTL = 60_000;
const STORAGE_CACHE_PREFIX = 'ankaa-swr:';
const STORAGE_MAX_AGE = 24 * 60 * 60 * 1000; // 24h
const ADMIN_MUTATION_KEY = 'ankaa-admin-mutated-at';
const ADMIN_BYPASS_WINDOW = 10 * 60 * 1000; // 10 min: admin's own browser bypasses EdgeOne CDN after edits

function getAdminBypassStamp(): number {
	try {
		const raw = Number(localStorage.getItem(ADMIN_MUTATION_KEY) || 0);
		if (raw > 0 && Date.now() - raw < ADMIN_BYPASS_WINDOW) return raw;
	} catch {}
	return 0;
}

function markAdminMutation() {
	try {
		localStorage.setItem(ADMIN_MUTATION_KEY, String(Date.now()));
	} catch {}
}

function writeStorageCache(path: string, data: any, ts: number) {
	try {
		const raw = JSON.stringify({ data, ts });
		if (raw.length > 200_000) return; // skip huge payloads
		localStorage.setItem(STORAGE_CACHE_PREFIX + path, raw);
	} catch {
		// Quota exceeded: prune old ankaa-swr entries once
		try {
			for (let i = localStorage.length - 1; i >= 0; i--) {
				const k = localStorage.key(i);
				if (k && k.startsWith(STORAGE_CACHE_PREFIX)) localStorage.removeItem(k);
			}
		} catch {}
	}
}

export function peekCache<T>(path: string): T | null {
	const mem = publicCache.get(path);
	if (mem) return mem.data as T;
	try {
		const raw = localStorage.getItem(STORAGE_CACHE_PREFIX + path);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as { data: T; ts: number };
		if (!parsed || typeof parsed.ts !== 'number' || Date.now() - parsed.ts > STORAGE_MAX_AGE) {
			localStorage.removeItem(STORAGE_CACHE_PREFIX + path);
			return null;
		}
		return parsed.data;
	} catch {
		return null;
	}
}

export function clearPublicCache() {
	publicCache.clear();
	try {
		for (let i = localStorage.length - 1; i >= 0; i--) {
			const k = localStorage.key(i);
			if (k && k.startsWith(STORAGE_CACHE_PREFIX)) localStorage.removeItem(k);
		}
	} catch {}
}

function isCacheablePublicGet(path: string, method: string): boolean {
	if (method !== 'GET') return false;
	if (path.startsWith('/api/admin') || path.startsWith('/api/views') || path.startsWith('/api/search')) {
		return false;
	}
	return path.startsWith('/api/');
}

async function request<T>(path: string, init?: RequestInit & { fresh?: boolean }): Promise<T> {
	const method = (init?.method || 'GET').toUpperCase();
	const fresh = Boolean(init?.fresh);
	const cacheable = !fresh && isCacheablePublicGet(path, method);

	if (cacheable) {
		const hit = publicCache.get(path);
		if (hit && Date.now() - hit.ts < PUBLIC_CACHE_TTL) {
			return hit.data as T;
		}
		const pending = inFlight.get(path);
		if (pending) {
			return pending as Promise<T>;
		}
	}

	const run = (async (): Promise<T> => {
		const headers = new Headers(init?.headers);
		if (!headers.has('Content-Type') && init?.body) {
			headers.set('Content-Type', 'application/json');
		}
		const token = getAdminToken();
		if (token && path.startsWith('/api/admin')) {
			headers.set('Authorization', `Bearer ${token}`);
		}
		let fetchPath = path;
		const fetchInit: RequestInit = { ...init, headers };
		const bypassStamp = !fresh && method === 'GET' && path.startsWith('/api/') && !path.startsWith('/api/admin')
			? getAdminBypassStamp()
			: 0;
		if (fresh || bypassStamp > 0 || path.startsWith('/api/admin')) {
			fetchInit.cache = 'no-store';
		}
		if (method === 'GET' && (fresh || bypassStamp > 0)) {
			const sep = path.includes('?') ? '&' : '?';
			fetchPath = `${path}${sep}_t=${fresh ? Date.now() : bypassStamp}`;
		}
		const res = await fetch(fetchPath, fetchInit);
		const text = await res.text();
		let data: any = null;
		if (text) {
			try {
				data = JSON.parse(text);
			} catch {
				if (res.ok) {
					throw new Error(`接口 ${path} 未返回 JSON 数据`);
				}
				data = { error: text.slice(0, 120) };
			}
		}
		if (!res.ok) {
			throw new Error(data?.error || `请求失败 (${res.status})`);
		}

		if (cacheable) {
			if (publicCache.size > 120) publicCache.clear();
			const now = Date.now();
			publicCache.set(path, { data, ts: now });
			writeStorageCache(path, data, now);
		} else if (method !== 'GET' && path.startsWith('/api/admin')) {
			clearPublicCache();
			markAdminMutation();
		}

		return data as T;
	})();

	if (cacheable) {
		inFlight.set(path, run);
		run.finally(() => {
			if (inFlight.get(path) === run) inFlight.delete(path);
		});
	}

	return run;
}

let homeInFlight: Promise<HomeBootstrap> | null = null;

function primeHomeCaches(data: HomeBootstrap) {
	const now = Date.now();
	publicCache.set('/api/home', { data, ts: now });
	writeStorageCache('/api/home', data, now);
	if (data.settings) {
		publicCache.set('/api/settings', { data: data.settings, ts: now });
		writeStorageCache('/api/settings', data.settings, now);
	}
	if (data.overview) {
		publicCache.set('/api/overview', { data: data.overview, ts: now });
		writeStorageCache('/api/overview', data.overview, now);
	}
	if (data.posts) {
		const limit = data.posts.limit || 10;
		const key = `/api/posts?page=1&limit=${limit}`;
		publicCache.set(key, { data: data.posts, ts: now });
		writeStorageCache(key, data.posts, now);
	}
}

export function hasPrefetchedHome(): boolean {
	return typeof window !== 'undefined' && Boolean(window.__ANKAA_HOME__);
}

export const api = {
	home: async (): Promise<HomeBootstrap> => {
		const hit = publicCache.get('/api/home');
		if (hit && Date.now() - hit.ts < PUBLIC_CACHE_TTL) {
			return hit.data as HomeBootstrap;
		}
		if (homeInFlight) return homeInFlight;

		homeInFlight = (async () => {
			try {
				if (typeof window !== 'undefined' && window.__ANKAA_HOME__) {
					const pre = await window.__ANKAA_HOME__;
					delete window.__ANKAA_HOME__;
					if (pre && pre.posts && pre.overview) {
						primeHomeCaches(pre);
						return pre;
					}
				}
				const data = await request<HomeBootstrap>('/api/home');
				primeHomeCaches(data);
				return data;
			} finally {
				homeInFlight = null;
			}
		})();
		return homeInFlight;
	},
	overview: (fresh = false) => request<Overview>('/api/overview', { fresh }),
	posts: (params?: { page?: number; limit?: number; category?: string; tag?: string }) => {
		const sp = new URLSearchParams();
		if (params?.page) sp.set('page', String(params.page));
		if (params?.limit) sp.set('limit', String(params.limit));
		if (params?.category) sp.set('category', params.category);
		if (params?.tag) sp.set('tag', params.tag);
		const qs = sp.toString();
		return request<PostListResponse>(`/api/posts${qs ? `?${qs}` : ''}`);
	},
	postByPermalink: (permalink: string) =>
		request<PostDetailResponse>(`/api/posts/by-permalink?permalink=${encodeURIComponent(permalink)}`),
	unlockPost: (permalink: string, password: string) =>
		request<{ content: string }>('/api/posts/unlock', {
			method: 'POST',
			body: JSON.stringify({ permalink, password }),
		}),
	timeline: () => request<{ items: Post[] }>('/api/posts/timeline'),
	categories: () => request<{ items: TaxonomyItem[] }>('/api/categories'),
	tags: () => request<{ items: TaxonomyItem[] }>('/api/tags'),
	search: (q: string) => request<{ items: Post[]; query: string }>(`/api/search?q=${encodeURIComponent(q)}`),
	recordView: (path: string) =>
		request<ViewStats>('/api/views', {
			method: 'POST',
			body: JSON.stringify({ path }),
		}),
	getViews: (path?: string) =>
		request<ViewStats>(`/api/views${path ? `?path=${encodeURIComponent(path)}` : ''}`),
	movies: (fresh = false) => request<{ items: Movie[] }>('/api/movies', { fresh }),
	games: (fresh = false) => request<{ items: Game[] }>('/api/games', { fresh }),
	friends: (fresh = false) => request<{ groups: FriendGroup[] }>('/api/friends', { fresh }),
	travel: (fresh = false) => request<{ years: TravelYearGroup[]; routes: TravelRoute[] }>('/api/travel', { fresh }),
	page: (slug: string, fresh = false) => request<PageContent>(`/api/pages/${encodeURIComponent(slug)}`, { fresh }),
	settings: (fresh = false) => request<{ site: SiteConfig; socials: SocialLink[] }>('/api/settings', { fresh }),
	devices: (fresh = false) => request<{ items: Device[] }>('/api/devices', { fresh }),

	// Admin Auth (Password + Cap + TOTP + Passkeys)
	authMethods: () => request<{ totp_enabled: boolean; passkey_enabled: boolean }>('/api/admin/auth-methods'),
	adminLogin: (username: string, password: string, cap_token: string) =>
		request<AdminLoginResponse>('/api/admin/login', {
			method: 'POST',
			body: JSON.stringify({ username, password, cap_token }),
		}),
	adminLoginTOTP: (pending_token: string, code: string) =>
		request<{ token: string; username: string }>('/api/admin/login/totp', {
			method: 'POST',
			body: JSON.stringify({ pending_token, code }),
		}),
	passkeyLoginOptions: () =>
		request<{ enabled: boolean; challenge_token: string; publicKey: any }>('/api/admin/passkeys/login/options', {
			method: 'POST',
		}),
	passkeyLoginVerify: (payload: {
		challenge_token: string;
		id: string;
		clientDataJSON: string;
		authenticatorData: string;
		signature: string;
	}) =>
		request<{ token: string; username: string }>('/api/admin/passkeys/login/verify', {
			method: 'POST',
			body: JSON.stringify(payload),
		}),
	adminGetTOTP: () => request<{ enabled: boolean }>('/api/admin/auth/totp'),
	adminSetupTOTP: () => request<{ secret: string; otpauth_url: string }>('/api/admin/auth/totp/setup', { method: 'POST' }),
	adminEnableTOTP: (secret: string, code: string) =>
		request<{ enabled: boolean }>('/api/admin/auth/totp/enable', {
			method: 'POST',
			body: JSON.stringify({ secret, code }),
		}),
	adminDisableTOTP: () => request<{ enabled: boolean }>('/api/admin/auth/totp/disable', { method: 'POST' }),
	adminListPasskeys: () => request<{ items: PasskeyItem[] }>('/api/admin/passkeys'),
	adminPasskeyRegisterOptions: () =>
		request<{ challenge_token: string; publicKey: any }>('/api/admin/passkeys/register/options', {
			method: 'POST',
		}),
	adminPasskeyRegisterVerify: (payload: {
		challenge_token: string;
		name: string;
		id: string;
		clientDataJSON: string;
		publicKey: string;
		alg: number;
	}) =>
		request<PasskeyItem>('/api/admin/passkeys/register/verify', {
			method: 'POST',
			body: JSON.stringify(payload),
		}),
	adminDeletePasskey: (id: string) =>
		request<{ deleted: boolean }>(`/api/admin/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
	adminMe: () => request<{ authenticated: boolean; username: string }>('/api/admin/me'),
	adminCounts: () =>
		request<{
			posts: number;
			media: number;
			movies: number;
			games: number;
			travel: number;
			friends: number;
			devices: number;
			socials: number;
		}>('/api/admin/counts'),
	adminPosts: () => request<{ items: Post[] }>('/api/admin/posts'),
	adminGetPost: (id: number) => request<Post>(`/api/admin/posts/${id}`),
	adminCreatePost: (payload: any) =>
		request<Post>('/api/admin/posts', { method: 'POST', body: JSON.stringify(payload) }),
	adminUpdatePost: (id: number, payload: any) =>
		request<Post>(`/api/admin/posts/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
	adminDeletePost: (id: number) =>
		request<{ deleted: boolean }>(`/api/admin/posts/${id}`, { method: 'DELETE' }),

	adminCreateMovie: (payload: any) =>
		request<Movie>('/api/admin/movies', { method: 'POST', body: JSON.stringify(payload) }),
	adminUpdateMovie: (id: number, payload: any) =>
		request<Movie>(`/api/admin/movies/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
	adminDeleteMovie: (id: number) =>
		request<{ deleted: boolean }>(`/api/admin/movies/${id}`, { method: 'DELETE' }),

	adminCreateGame: (payload: any) =>
		request<Game>('/api/admin/games', { method: 'POST', body: JSON.stringify(payload) }),
	adminUpdateGame: (id: number, payload: any) =>
		request<Game>(`/api/admin/games/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
	adminDeleteGame: (id: number) =>
		request<{ deleted: boolean }>(`/api/admin/games/${id}`, { method: 'DELETE' }),

	adminCreateFriendGroup: (payload: any) =>
		request<FriendGroup>('/api/admin/friend-groups', { method: 'POST', body: JSON.stringify(payload) }),
	adminUpdateFriendGroup: (id: number, payload: any) =>
		request<FriendGroup>(`/api/admin/friend-groups/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
	adminDeleteFriendGroup: (id: number) =>
		request<{ deleted: boolean }>(`/api/admin/friend-groups/${id}`, { method: 'DELETE' }),
	adminCreateFriend: (payload: any) =>
		request<Friend>('/api/admin/friends', { method: 'POST', body: JSON.stringify(payload) }),
	adminUpdateFriend: (id: number, payload: any) =>
		request<Friend>(`/api/admin/friends/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
	adminDeleteFriend: (id: number) =>
		request<{ deleted: boolean }>(`/api/admin/friends/${id}`, { method: 'DELETE' }),

	adminCreateTravel: (payload: any) =>
		request<TravelRoute>('/api/admin/travel', { method: 'POST', body: JSON.stringify(payload) }),
	adminUpdateTravel: (id: number, payload: any) =>
		request<TravelRoute>(`/api/admin/travel/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
	adminDeleteTravel: (id: number) =>
		request<{ deleted: boolean }>(`/api/admin/travel/${id}`, { method: 'DELETE' }),

	adminSavePage: (slug: string, payload: { title: string; description: string; content: string }) =>
		request<PageContent>(`/api/admin/pages/${encodeURIComponent(slug)}`, {
			method: 'PUT',
			body: JSON.stringify(payload),
		}),

	adminUpload: async (file: File, folder = 'posts'): Promise<UploadResult> => {
		const prepared = await compressImageToWebP(file);
		const fd = new FormData();
		fd.append('file', prepared);
		fd.append('folder', folder);
		const headers = new Headers();
		const token = getAdminToken();
		if (token) headers.set('Authorization', `Bearer ${token}`);
		const res = await fetch('/api/admin/upload', { method: 'POST', headers, body: fd });
		const data = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(data?.error || `上传失败 (${res.status})`);
		return data as UploadResult;
	},
	adminListMedia: (prefix = '') =>
		request<{ configured: boolean; items: MediaObject[] }>(
			`/api/admin/media${prefix ? `?prefix=${encodeURIComponent(prefix)}` : ''}`,
		),
	adminDeleteMedia: (key: string) =>
		request<{ deleted: boolean }>(`/api/admin/media?key=${encodeURIComponent(key)}`, {
			method: 'DELETE',
		}),

	adminAllSettings: () =>
		request<{
			site: SiteConfig;
			socials: SocialLink[];
			auth: AdminAuthConfig;
			totp: { enabled: boolean };
			passkeys: PasskeyItem[];
			cap: CapConfig;
		}>('/api/admin/settings/all'),
	adminSaveSiteConfig: (payload: SiteConfig) =>
		request<SiteConfig>('/api/admin/settings/site', { method: 'PUT', body: JSON.stringify(payload) }),
	adminSaveSocials: (socials: SocialLink[]) =>
		request<{ socials: SocialLink[] }>('/api/admin/settings/socials', {
			method: 'PUT',
			body: JSON.stringify({ socials }),
		}),
	adminGetAuthConfig: () => request<AdminAuthConfig>('/api/admin/settings/auth'),
	adminSaveAuthConfig: (payload: { username: string; password: string }) =>
		request<AdminAuthConfig>('/api/admin/settings/auth', {
			method: 'PUT',
			body: JSON.stringify(payload),
		}),
	adminGetCapConfig: () => request<CapConfig>('/api/admin/settings/cap'),
	adminSaveCapConfig: (payload: CapConfig) =>
		request<CapConfig>('/api/admin/settings/cap', {
			method: 'PUT',
			body: JSON.stringify(payload),
		}),
	adminImportViews: (payload: {
		site_pv: number;
		site_uv: number;
		pages: Array<{ path: string; pv: number; uv: number }>;
	}) =>
		request<{ counters_synced: number; posts_updated: number; site_pv: number; site_uv: number }>(
			'/api/admin/views/import',
			{ method: 'POST', body: JSON.stringify(payload) },
		),
	adminCreateDevice: (payload: Omit<Device, 'id'>) =>
		request<Device>('/api/admin/devices', { method: 'POST', body: JSON.stringify(payload) }),
	adminUpdateDevice: (id: number, payload: Omit<Device, 'id'>) =>
		request<Device>(`/api/admin/devices/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
	adminDeleteDevice: (id: number) =>
		request<{ deleted: boolean }>(`/api/admin/devices/${id}`, { method: 'DELETE' }),
};
