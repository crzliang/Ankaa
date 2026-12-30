export interface ShareCard {
	title: string;
	url: string;
	summary: string;
	image: string;
	site: string;
}

export interface ArticleShareInput {
	title: string;
	permalink: string;
	description?: string;
	content?: string;
	contentHtml?: string;
	locked?: boolean;
	siteURL?: string;
	siteName?: string;
	siteDescription?: string;
}

export const QZONE_SHARE_ENDPOINT =
	'https://sns.qzone.qq.com/cgi-bin/qzshare/cgi_qzshare_onekey';

const DEFAULT_SHARE_IMAGE = 'share-default.png';
const MAX_SUMMARY_LENGTH = 120;

/** Build the Qzone one-key share URL with an explicit card payload. */
export function buildQzoneShareUrl(card: ShareCard): string {
	const params = new URLSearchParams();
	params.set('url', card.url);
	params.set('title', card.title);
	params.set('summary', card.summary);
	if (card.image) params.set('pics', card.image);
	if (card.site) params.set('site', card.site);
	return `${QZONE_SHARE_ENDPOINT}?${params.toString()}`;
}

/** Resolve the canonical site base from SiteConfig, falling back to the current origin. */
export function resolveShareBase(siteURL?: string): string {
	const configured = (siteURL || '').trim();
	if (configured) {
		try {
			const url = new URL(configured);
			if (url.protocol === 'http:' || url.protocol === 'https:') {
				return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
			}
		} catch {}
	}
	if (typeof window !== 'undefined' && window.location?.origin) {
		return window.location.origin.replace(/\/+$/, '');
	}
	return '';
}

function truncateText(text: string, maxChars: number): string {
	const chars = Array.from(text);
	if (chars.length <= maxChars) return text;
	return `${chars.slice(0, maxChars).join('')}…`;
}

/** Turn Markdown into a compact plain-text excerpt suitable for a share summary. */
export function markdownExcerpt(markdown: string, maxChars = MAX_SUMMARY_LENGTH): string {
	const text = (markdown || '')
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/~~~[\s\S]*?~~~/g, ' ')
		.replace(/`[^`\n]*`/g, ' ')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
		.replace(/<img\b[^>]*>/gi, ' ')
		.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
		.replace(/^\s*:{3,}.*$/gm, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/^\s{0,3}#{1,6}\s+/gm, '')
		.replace(/^\s*(?:[>*+-]|\d+\.)\s+/gm, '')
		.replace(/[*_~]+/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	if (!text) return '';
	return truncateText(text, maxChars);
}

function decodeHtmlAttribute(value: string): string {
	return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, code: string) => {
		switch (code.toLowerCase()) {
			case 'amp':
				return '&';
			case 'lt':
				return '<';
			case 'gt':
				return '>';
			case 'quot':
				return '"';
			case 'apos':
				return "'";
			case 'nbsp':
				return ' ';
			default: {
				const isHex = code[1]?.toLowerCase() === 'x';
				const codePoint = Number.parseInt(code.slice(isHex ? 2 : 1), isHex ? 16 : 10);
				return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
			}
		}
	});
}

/** Extract the first <img src> from rendered article HTML. */
export function firstImageFromHtml(html: string): string {
	if (!html) return '';
	const tag = /<img\b[^>]*>/i.exec(html);
	if (!tag) return '';
	const src = /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(tag[0]);
	if (!src) return '';
	return decodeHtmlAttribute(src[1] ?? src[2] ?? src[3] ?? '').trim();
}

function absoluteHttpUrl(raw: string, base: string): string {
	const value = (raw || '').trim();
	if (!value) return '';
	try {
		const url = new URL(value, base);
		if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
	} catch {}
	return '';
}

/** Assemble everything Qzone needs for one article's share card. */
export function createArticleShareCard(input: ArticleShareInput): ShareCard {
	const base = resolveShareBase(input.siteURL);
	const permalink = input.permalink.startsWith('/') ? input.permalink : `/${input.permalink}`;
	let url = `${base}${permalink}`;
	try {
		url = new URL(url).href;
	} catch {}

	const title = input.title.trim();
	const description = input.description?.replace(/\s+/g, ' ').trim() || '';
	const excerpt = input.locked ? '' : markdownExcerpt(input.content || '');
	const summaryRaw =
		(description && description !== title ? description : '') ||
		excerpt ||
		(input.locked ? '此文章已加密' : '') ||
		input.siteDescription?.trim() ||
		description ||
		title;
	const summary = truncateText(summaryRaw.replace(/\s+/g, ' ').trim(), MAX_SUMMARY_LENGTH);
	let articleImage = input.locked ? '' : firstImageFromHtml(input.contentHtml || '');
	if (articleImage) {
		const resolved = absoluteHttpUrl(articleImage, url);
		articleImage = resolved && !/\.svg$/i.test(new URL(resolved).pathname) ? resolved : '';
	}
	const image = articleImage || absoluteHttpUrl(DEFAULT_SHARE_IMAGE, `${base}/`);

	return {
		title,
		url,
		summary,
		image,
		site: (input.siteName || '').trim(),
	};
}
