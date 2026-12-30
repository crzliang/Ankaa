import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { site as defaultSite } from '../data/site';
import { api, hasPrefetchedHome, peekCache, type SiteConfig, type SocialLink } from '../utils/api';

const DEFAULT_CONFIG: SiteConfig = {
	name: defaultSite.name,
	tagline: defaultSite.tagline,
	description: defaultSite.description,
	keywords: defaultSite.keywords,
	author: defaultSite.author,
	email: defaultSite.email,
	site_url: 'https://blog.crzliang.cn',
	posts_per_page: defaultSite.postsPerPage,
	license_name: defaultSite.license.name,
	license_url: defaultSite.license.url,
	footer_extra_name: '十年之约',
	footer_extra_url: 'https://www.foreverblog.cn/go.html',
};

const DEFAULT_SOCIALS: SocialLink[] = [];

interface SiteContextValue {
	siteConfig: SiteConfig;
	socials: SocialLink[];
	refreshSite: (fresh?: boolean) => Promise<void>;
}

const SiteContext = createContext<SiteContextValue>({
	siteConfig: DEFAULT_CONFIG,
	socials: DEFAULT_SOCIALS,
	refreshSite: async () => {},
});

export function SiteProvider({ children }: { children: React.ReactNode }) {
	const [siteConfig, setSiteConfig] = useState<SiteConfig>(() => {
		const cached = peekCache<{ site: SiteConfig; socials: SocialLink[] }>('/api/settings');
		return cached?.site ? { ...DEFAULT_CONFIG, ...cached.site } : DEFAULT_CONFIG;
	});
	const [socials, setSocials] = useState<SocialLink[]>(() => {
		const cached = peekCache<{ site: SiteConfig; socials: SocialLink[] }>('/api/settings');
		return Array.isArray(cached?.socials) ? cached.socials : DEFAULT_SOCIALS;
	});

	const refreshSite = useCallback(async (fresh = false) => {
		try {
			const res = !fresh && hasPrefetchedHome() ? (await api.home()).settings : await api.settings(fresh);
			if (res?.site) setSiteConfig({ ...DEFAULT_CONFIG, ...res.site });
			if (Array.isArray(res?.socials)) setSocials(res.socials);
		} catch {}
	}, []);

	useEffect(() => {
		refreshSite();
	}, [refreshSite]);

	useEffect(() => {
		const setMeta = (name: string, content: string) => {
			if (!content) return;
			let meta = document.querySelector(`meta[name="${name}"]`);
			if (!meta) {
				meta = document.createElement('meta');
				meta.setAttribute('name', name);
				document.head.appendChild(meta);
			}
			meta.setAttribute('content', content);
		};
		setMeta('description', siteConfig.description);
		setMeta('keywords', siteConfig.keywords);
	}, [siteConfig.description, siteConfig.keywords]);

	return (
		<SiteContext.Provider value={{ siteConfig, socials, refreshSite }}>{children}</SiteContext.Provider>
	);
}

export function useSite() {
	return useContext(SiteContext);
}
