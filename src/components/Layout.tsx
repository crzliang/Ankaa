import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { site } from '../data/site';
import { useSite } from '../context/SiteContext';
import { api, type ViewStats } from '../utils/api';
import { prefetchNavTarget } from '../utils/prefetch';
import { LicenseNotice } from './Badges';
import { SearchModal } from './SearchModal';

interface Props {
	children: React.ReactNode;
	title?: string;
	width?: 'reading' | 'wide' | 'article';
}

let lastSiteViews: ViewStats | null = null;

export function Layout({ children, title, width = 'reading' }: Props) {
	const location = useLocation();
	const { siteConfig } = useSite();
	const [theme, setTheme] = useState<'light' | 'dark'>(() =>
		document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
	);
	const [searchOpen, setSearchOpen] = useState(false);
	const [showTop, setShowTop] = useState(false);
	const [views, setViews] = useState<ViewStats | null>(() => lastSiteViews);

	useEffect(() => {
		document.title = title ? `${title} · ${siteConfig.name}` : `${siteConfig.name} · ${siteConfig.tagline}`;
	}, [title, siteConfig.name, siteConfig.tagline]);

	// Record PV/UV on route change (skip /admin, deferred off critical path)
	useEffect(() => {
		if (location.pathname.startsWith('/admin')) return;
		let cancelled = false;
		const run = () => {
			if (cancelled) return;
			api
				.recordView(location.pathname)
				.then((v) => {
					lastSiteViews = v;
					if (!cancelled) setViews(v);
				})
				.catch(() => {});
		};
		const w = window as unknown as {
			requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
			cancelIdleCallback?: (id: number) => void;
		};
		if (typeof w.requestIdleCallback === 'function') {
			const id = w.requestIdleCallback(run, { timeout: 2000 });
			return () => {
				cancelled = true;
				w.cancelIdleCallback?.(id);
			};
		}
		const timer = window.setTimeout(run, 1200);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [location.pathname]);

	useEffect(() => {
		const onScroll = () => setShowTop(window.scrollY > 360);
		const onKey = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
				e.preventDefault();
				setSearchOpen((v) => !v);
			}
		};
		window.addEventListener('scroll', onScroll, { passive: true });
		window.addEventListener('keydown', onKey);
		return () => {
			window.removeEventListener('scroll', onScroll);
			window.removeEventListener('keydown', onKey);
		};
	}, []);

	const toggleTheme = () => {
		const next = theme === 'dark' ? 'light' : 'dark';
		setTheme(next);
		document.documentElement.setAttribute('data-theme', next);
		try {
			localStorage.setItem('aster-theme', next);
		} catch {}
	};

	const normalize = (href: string) => (href === '/' ? '/' : href.replace(/\/$/, ''));
	const current = normalize(location.pathname);
	const isActive = (href: string) => {
		const p = normalize(href);
		return p === '/' ? current === '/' : current === p || current.startsWith(`${p}/`);
	};

	const year = new Date().getFullYear();

	return (
		<div className="site">
			<a className="skip-link" href="#main">
				跳到正文
			</a>

			<header className="site-header">
				<div className="header-inner page">
					<Link className="brand" to="/">
						{siteConfig.name}
					</Link>

					<nav id="site-nav" className="site-nav" aria-label="主导航">
						<ul className="nav-list">
							{site.nav.map((item) => (
								<li key={item.href}>
									<Link
										to={item.href}
										aria-current={isActive(item.href) ? 'page' : undefined}
										onMouseEnter={() => prefetchNavTarget(item.href)}
										onFocus={() => prefetchNavTarget(item.href)}
									>
										{item.label}
									</Link>
								</li>
							))}
						</ul>
					</nav>

					<div className="header-actions">
						<button
							type="button"
							className="icon-btn"
							onClick={() => setSearchOpen(true)}
							title="搜索 (⌘K)"
							aria-label="搜索"
						>
							<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7">
								<circle cx="11" cy="11" r="7" />
								<path d="M20 20l-3.5-3.5" strokeLinecap="round" />
							</svg>
						</button>
						<button
							type="button"
							className="icon-btn"
							onClick={toggleTheme}
							title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
							aria-label="切换主题"
						>
							{theme === 'dark' ? (
								<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7">
									<circle cx="12" cy="12" r="4" />
									<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" strokeLinecap="round" />
								</svg>
							) : (
								<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7">
									<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" strokeLinecap="round" strokeLinejoin="round" />
								</svg>
							)}
						</button>
					</div>
				</div>
			</header>

			<main
				id="main"
				className={`site-main page${width === 'wide' ? ' is-wide' : width === 'article' ? ' is-article' : ''}`}
			>
				{children}
			</main>

			<footer className="site-footer page">
				<div className="footer-inner">
					<p className="footer-text">
						© {year} {siteConfig.name}
					</p>
					<p className="footer-meta">
						<LicenseNotice />
						{siteConfig.footer_extra_name && siteConfig.footer_extra_url && (
							<>
								<span className="sep">·</span>
								<a href={siteConfig.footer_extra_url} target="_blank" rel="noopener noreferrer">
									{siteConfig.footer_extra_name}
								</a>
							</>
						)}
						<span className="sep">·</span>
						<Link to="/admin">管理</Link>
					</p>
				</div>
				{views && (views.site_pv > 0 || views.site_uv > 0) && (
					<p className="footer-stats">
						访客 {views.site_uv}
						<span className="sep">·</span>
						浏览 {views.site_pv}
					</p>
				)}
			</footer>

			{showTop && (
				<button
					type="button"
					className="back-to-top"
					onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
					aria-label="回到顶部"
					title="回到顶部"
				>
					↑
				</button>
			)}

			<SearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
		</div>
	);
}
