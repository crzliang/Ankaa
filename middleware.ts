/**
 * EdgeOne middleware: inject the admin-configured site metadata into every
 * SPA document response so link-preview crawlers (QQ / WeChat / etc.) see the
 * same title & description as the live site, without rebuilding the frontend.
 */
type MiddlewareContext = {
	request: Request;
	next: (options?: { headers?: Record<string, unknown> }) => Response | Promise<Response>;
};

type SiteSettings = {
	name?: string;
	tagline?: string;
	description?: string;
	keywords?: string;
};

type PreviewMeta = {
	title: string;
	description: string;
	siteName: string;
	keywords: string;
};

const SETTINGS_TTL_MS = 15_000;

let settingsCache: {
	origin: string;
	expiresAt: number;
	meta: PreviewMeta | null;
} | null = null;

function asString(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function escapeHtml(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
	return escapeHtml(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildPreviewMeta(payload: unknown): PreviewMeta | null {
	const root = payload && typeof payload === 'object' ? (payload as { site?: unknown }) : null;
	const site =
		root?.site && typeof root.site === 'object' ? (root.site as SiteSettings) : null;
	if (!site) return null;

	const name = asString(site.name);
	const tagline = asString(site.tagline);
	const description = asString(site.description);
	const keywords = asString(site.keywords).replace(/\s+/g, ' ');
	const title = [name, tagline].filter(Boolean).join(' · ') || description;
	if (!title) return null;

	return {
		title,
		description: description || tagline || name || title,
		siteName: name || title,
		keywords,
	};
}

async function loadPreviewMeta(url: URL): Promise<PreviewMeta | null> {
	const now = Date.now();
	if (settingsCache && settingsCache.origin === url.origin && settingsCache.expiresAt > now) {
		return settingsCache.meta;
	}

	try {
		const endpoint = new URL('/api/settings', url.origin);
		endpoint.searchParams.set('_t', String(now));
		const response = await fetch(endpoint.toString(), {
			headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
		});
		if (!response.ok) throw new Error(`settings ${response.status}`);
		const meta = buildPreviewMeta(await response.json());
		settingsCache = {
			origin: url.origin,
			expiresAt: Date.now() + (meta ? SETTINGS_TTL_MS : 3_000),
			meta,
		};
		return meta;
	} catch {
		if (settingsCache && settingsCache.origin === url.origin) return settingsCache.meta;
		return null;
	}
}

function upsertTitle(html: string, title: string): string {
	const tag = `<title>${escapeHtml(title)}</title>`;
	if (/<title\b[^>]*>[\s\S]*?<\/title>/i.test(html)) {
		return html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, () => tag);
	}
	return html.replace(/<\/head>/i, () => `\t\t${tag}\n\t</head>`);
}

function upsertMeta(html: string, attr: 'name' | 'property', key: string, content: string): string {
	const pattern = new RegExp(
		`<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${escapeRegExp(key)}["'][^>]*>`,
		'i',
	);
	const tag = `<meta ${attr}="${key}" content="${escapeAttr(content)}">`;
	if (pattern.test(html)) {
		return html.replace(pattern, () => tag);
	}
	return html.replace(/<\/head>/i, () => `\t\t${tag}\n\t</head>`);
}

function injectMeta(html: string, meta: PreviewMeta): string {
	let output = upsertTitle(html, meta.title);
	output = upsertMeta(output, 'name', 'description', meta.description);
	if (meta.keywords) {
		output = upsertMeta(output, 'name', 'keywords', meta.keywords);
	}
	output = upsertMeta(output, 'property', 'og:title', meta.title);
	output = upsertMeta(output, 'property', 'og:description', meta.description);
	output = upsertMeta(output, 'property', 'og:site_name', meta.siteName);
	output = upsertMeta(output, 'property', 'og:type', 'website');
	return output;
}

function isDocumentRequest(request: Request, url: URL): boolean {
	if (request.method !== 'GET' && request.method !== 'HEAD') return false;
	const pathname = url.pathname;
	if (pathname === '/api' || pathname.startsWith('/api/')) return false;
	if (pathname === '/index.html') return false;
	if (pathname.startsWith('/assets/')) return false;
	if (/\.[a-zA-Z0-9]{1,10}$/.test(pathname)) return false;
	return true;
}

async function fetchBaseHtml(url: URL): Promise<Response | null> {
	try {
		const response = await fetch(new URL('/index.html', url.origin).toString(), {
			headers: { Accept: 'text/html', 'Cache-Control': 'no-cache' },
		});
		return response.ok ? response : null;
	} catch {
		return null;
	}
}

export async function middleware(context: MiddlewareContext): Promise<Response> {
	const { request } = context;
	const url = new URL(request.url);
	if (!isDocumentRequest(request, url)) {
		return context.next();
	}

	const meta = await loadPreviewMeta(url);
	if (!meta) {
		return context.next();
	}

	const base = await fetchBaseHtml(url);
	if (!base) {
		return context.next();
	}

	const html = injectMeta(await base.text(), meta);
	const headers = new Headers(base.headers);
	headers.delete('content-length');
	headers.delete('content-encoding');
	headers.delete('etag');
	headers.set('content-type', 'text/html; charset=utf-8');
	headers.set('cache-control', 'private, no-store');
	headers.set('cdn-cache-control', 'no-store');

	return new Response(request.method === 'HEAD' ? null : html, {
		status: 200,
		headers,
	});
}

export const config = {
	matcher: ['/', '/:path*'],
};
