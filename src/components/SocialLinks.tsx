import React from 'react';
import { useSite } from '../context/SiteContext';

function SocialIcon({ id }: { id: string }) {
	switch (id) {
		case 'github':
			return (
				<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
					<path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.54 2.87 8.39 6.84 9.75.5.09.68-.22.68-.49 0-.24-.01-.88-.01-1.72-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05a9.35 9.35 0 0 1 5 0c1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.25 10.25 0 0 0 22 12.26C22 6.58 17.52 2 12 2Z" />
				</svg>
			);
		case 'bilibili':
			return (
				<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
					<rect x="3" y="6" width="18" height="13" rx="3" />
					<path d="M8 3l2.5 3M16 3l-2.5 3M9 11v2.5M15 11v2.5" strokeLinecap="round" />
				</svg>
			);
		case 'email':
			return (
				<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
					<rect x="3" y="5" width="18" height="14" rx="2" />
					<path d="M3 7l9 6 9-6" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
			);
		case 'steam':
			return (
				<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
					<circle cx="15" cy="9" r="3" />
					<circle cx="9" cy="15" r="2.2" />
					<path d="M12.7 11.2L10.6 13.3M3 12l4 2" strokeLinecap="round" />
					<circle cx="12" cy="12" r="9" />
				</svg>
			);
		case 'rss':
			return (
				<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
					<circle cx="6" cy="18" r="1.5" fill="currentColor" />
					<path d="M4.5 11.5a8 8 0 0 1 8 8M4.5 5a14.5 14.5 0 0 1 14.5 14.5" strokeLinecap="round" />
				</svg>
			);
		case 'x':
			return (
				<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
					<path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
				</svg>
			);
		case 'telegram':
			return (
				<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
					<path d="M21 4L3 11l6.5 2.5L18 7l-6 8.5 5.5 4.5L21 4Z" strokeLinejoin="round" />
				</svg>
			);
		default:
			return (
				<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
					<path d="M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1.5 1.5" strokeLinecap="round" />
					<path d="M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5L12.5 16.5" strokeLinecap="round" />
				</svg>
			);
	}
}

export function SocialLinks() {
	const { socials } = useSite();
	const active = socials.filter((s) => Boolean(s.href && s.href.trim()));
	if (active.length === 0) return null;

	return (
		<ul className="socials" aria-label="社交链接">
			{active.map((s, idx) => (
				<li key={`${s.id}-${idx}`}>
					<a
						href={s.href}
						title={s.label}
						aria-label={s.label}
						target={s.href.startsWith('http') ? '_blank' : undefined}
						rel={s.href.startsWith('http') ? 'noopener noreferrer' : undefined}
					>
						<SocialIcon id={s.id} />
					</a>
				</li>
			))}
		</ul>
	);
}
