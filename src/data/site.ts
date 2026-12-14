export const site = {
	name: 'crzliang',
	tagline: '记录片刻，拾起光阴',
	description: 'crzliang — 一个简约、克制的个人博客',
	author: 'crzliang',
	email: 'me@crzliang.cn',
	license: {
		name: 'CC BY-NC 4.0',
		url: 'https://creativecommons.org/licenses/by-nc/4.0/',
	},
	nav: [
		{ label: '首页', href: '/' },
		{ label: '时间线', href: '/timeline' },
		{ label: '分类', href: '/categories' },
		{ label: '标签', href: '/tags' },
		{ label: '观影', href: '/movies' },
		{ label: '游戏', href: '/games' },
		{ label: '出行', href: '/travel' },
		{ label: '友链', href: '/friends' },
		{ label: '关于', href: '/about' },
	],
	socials: [
		{ id: 'github', label: 'GitHub', href: 'https://github.com/crzliang' },
		{ id: 'bilibili', label: 'Bilibili', href: 'https://space.bilibili.com/413215603' },
		{ id: 'email', label: 'Email', href: 'mailto:me@crzliang.cn' },
		{ id: 'steam', label: 'Steam', href: 'https://steamcommunity.com/profiles/76561198816104193/' },
		{ id: 'rss', label: 'RSS', href: '/rss.xml' },
	],
	postsPerPage: 10,
} as const;

export type SocialId = (typeof site.socials)[number]['id'];
