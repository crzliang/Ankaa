import { api } from './api';

const prefetched = new Set<string>();

/**
 * Warm both the lazy route JS chunk and its API data on hover/touch intent.
 * Safe to call repeatedly — each target is prefetched at most once per session.
 */
export function prefetchNavTarget(href: string) {
	const path = href === '/' ? '/' : href.replace(/\/$/, '');
	if (prefetched.has(path)) return;
	prefetched.add(path);

	if (path === '/') {
		api.home().catch(() => {});
	} else if (path === '/timeline') {
		void import('../pages/TimelinePage');
		api.timeline().catch(() => {});
	} else if (path === '/categories') {
		void import('../pages/TaxonomyPages');
		api.categories().catch(() => {});
	} else if (path === '/tags') {
		void import('../pages/TaxonomyPages');
		api.tags().catch(() => {});
	} else if (path === '/movies') {
		void import('../pages/MoviesPage');
		api.movies().catch(() => {});
	} else if (path === '/games') {
		void import('../pages/GamesPage');
		api.games().catch(() => {});
	} else if (path === '/travel') {
		void import('../pages/TravelPage');
		api.travel().catch(() => {});
	} else if (path === '/friends') {
		void import('../pages/FriendsPage');
		api.friends().catch(() => {});
	} else if (path === '/about') {
		void import('../pages/AboutPage');
		api.page('about').catch(() => {});
		api.devices().catch(() => {});
	}
}

export function prefetchPost(permalink: string) {
	const key = `post:${permalink}`;
	if (prefetched.has(key)) return;
	prefetched.add(key);
	void import('../pages/PostDetailPage');
	api.postByPermalink(permalink).catch(() => {});
}
