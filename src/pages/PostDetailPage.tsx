import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Layout } from '../components/Layout';
import { AiBadge, PinBadge } from '../components/Badges';
import { useSite } from '../context/SiteContext';
import { api, peekCache, type PostDetailResponse } from '../utils/api';
import { estimateReading, formatDateYMD } from '../utils/date';
import { renderMarkdown } from '../utils/markdown';
import { prefetchPost } from '../utils/prefetch';
import { buildQzoneShareUrl, createArticleShareCard } from '../utils/share';

export function PostDetailPage() {
	const location = useLocation();
	const { siteConfig } = useSite();
	const permalink = location.pathname.endsWith('/') ? location.pathname : `${location.pathname}/`;

	const cacheKey = `/api/posts/by-permalink?permalink=${encodeURIComponent(permalink)}`;
	const initialData = peekCache<PostDetailResponse>(cacheKey);
	const [data, setData] = useState<PostDetailResponse | null>(initialData);
	const [unlockedContent, setUnlockedContent] = useState<string | null>(null);
	const [password, setPassword] = useState('');
	const [unlockError, setUnlockError] = useState('');
	const [unlocking, setUnlocking] = useState(false);
	const [loading, setLoading] = useState(!initialData);
	const [error, setError] = useState('');
	const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
	const proseRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		let cancelled = false;
		const cached = peekCache<PostDetailResponse>(cacheKey);
		if (cached) {
			setData(cached);
			setLoading(false);
		} else {
			setLoading(true);
		}
		setError('');
		setUnlockedContent(null);
		setPassword('');
		setUnlockError('');
		api
			.postByPermalink(permalink)
			.then((res) => {
				if (!cancelled) setData(res);
			})
			.catch((e) => {
				if (!cancelled && !cached) setError(e.message || '文章不存在');
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [permalink, cacheKey]);

	const rawContent = unlockedContent ?? data?.post.content ?? '';
	const isLocked = Boolean(data?.post.encrypted && unlockedContent === null);

	const rendered = useMemo(() => {
		if (!rawContent || isLocked) return { html: '', headings: [] };
		return renderMarkdown(rawContent);
	}, [rawContent, isLocked]);

	const qzoneShareUrl = useMemo(() => {
		if (!data) return '';
		const card = createArticleShareCard({
			title: data.post.title,
			permalink,
			description: data.post.description,
			content: rawContent,
			contentHtml: rendered.html,
			locked: isLocked,
			siteURL: siteConfig.site_url,
			siteName: siteConfig.name,
			siteDescription: siteConfig.description,
		});
		return buildQzoneShareUrl(card);
	}, [data, isLocked, permalink, rawContent, rendered.html, siteConfig]);

	// Wire up code copy buttons and image lightbox clicks inside rendered prose
	useEffect(() => {
		const el = proseRef.current;
		if (!el) return;
		const onClick = (e: MouseEvent) => {
			const target = e.target as HTMLElement;
			if (target.matches('[data-copy]')) {
				const pre = target.closest('.code-block')?.querySelector('pre');
				if (pre) {
					navigator.clipboard?.writeText(pre.textContent || '').then(() => {
						target.textContent = '已复制';
						window.setTimeout(() => {
							target.textContent = '复制';
						}, 1400);
					});
				}
			} else if (target.tagName === 'IMG') {
				const src = (target as HTMLImageElement).src;
				if (src) setLightboxSrc(src);
			}
		};
		el.addEventListener('click', onClick);
		return () => el.removeEventListener('click', onClick);
	}, [rendered.html]);

	const handleUnlock = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!password) return;
		setUnlocking(true);
		setUnlockError('');
		try {
			const res = await api.unlockPost(permalink, password);
			setUnlockedContent(res.content);
		} catch {
			setUnlockError('密码不正确，请重试。');
		} finally {
			setUnlocking(false);
		}
	};

	if (loading) {
		return (
			<Layout>
				<p className="empty">加载中…</p>
			</Layout>
		);
	}

	if (error || !data) {
		return (
			<Layout title="未找到">
				<div className="page-header">
					<h1>未找到文章</h1>
					<p>{error || '该路径下没有已发布的文章。'}</p>
				</div>
				<p style={{ marginTop: '1.5rem' }}>
					<Link className="back-link" to="/">
						← 返回首页
					</Link>
				</p>
			</Layout>
		);
	}

	const { post, prev, next } = data;
	const { words, minutes } = estimateReading(rawContent);
	const hasToc = !isLocked && rendered.headings.length > 0;

	return (
		<Layout title={post.title} width={hasToc ? 'article' : 'reading'}>
			<article className="article">
				<header className="article-header">
					<h1 className="article-title">
						{post.pin > 0 && <PinBadge />}
						{post.title}
					</h1>

					<p className="article-meta">
						<time dateTime={post.published_at}>{formatDateYMD(post.published_at)}</time>
						{!isLocked && (
							<>
								<span className="sep" aria-hidden="true">
									·
								</span>
								<span title={`约 ${words} 字`}>{minutes} 分钟</span>
							</>
						)}
						<span className="sep" aria-hidden="true">
							·
						</span>
						<Link to={`/categories/${encodeURIComponent(post.category)}`}>{post.category}</Link>
						{post.ai && (
							<>
								<span className="sep" aria-hidden="true">
									·
								</span>
								<AiBadge />
							</>
						)}
						<span className="sep" aria-hidden="true">
							·
						</span>
						<span>{post.views} 次浏览</span>
						<span className="sep" aria-hidden="true">
							·
						</span>
						<a
							href={qzoneShareUrl}
							target="_blank"
							rel="noopener noreferrer"
							title="分享到 QQ 空间"
						>
							分享到 QQ 空间
						</a>
						<span className="sep" aria-hidden="true">
							·
						</span>
						<button
							type="button"
							style={{
								border: 0,
								background: 'none',
								padding: 0,
								cursor: 'pointer',
								color: 'inherit',
								font: 'inherit',
							}}
							onClick={() => window.print()}
						>
							打印
						</button>
					</p>
				</header>

				<hr className="article-rule" />

				{isLocked ? (
					<div className="lock-card">
						<p className="lock-label">LOCKED</p>
						<h2>此文章已加密</h2>
						<p style={{ color: 'var(--ink-soft)', fontSize: '0.9rem' }}>请输入访问密码阅读全文。</p>
						<form className="lock-form" onSubmit={handleUnlock}>
							<input
								type="password"
								value={password}
								onChange={(e) => setPassword(e.target.value)}
								placeholder="访问密码"
								autoComplete="off"
								autoFocus
							/>
							<button type="submit" className="ui-btn" disabled={unlocking}>
								{unlocking ? '验证中…' : '解锁'}
							</button>
						</form>
						{unlockError && (
							<p className="lock-error" role="alert">
								{unlockError}
							</p>
						)}
					</div>
				) : (
					<div className={`article-layout${hasToc ? ' has-toc' : ''}`}>
						{hasToc && (
							<aside className="toc-panel" aria-label="目录">
								<p className="toc-title">目录</p>
								<ul className="toc-list">
									{rendered.headings.map((h) => (
										<li key={h.slug} className={`depth-${h.depth}`}>
											<a href={`#${h.slug}`}>{h.text}</a>
										</li>
									))}
								</ul>
							</aside>
						)}
						<div
							ref={proseRef}
							className="prose content"
							dangerouslySetInnerHTML={{ __html: rendered.html }}
						/>
					</div>
				)}

				<footer className="article-footer">
					{post.ai && post.ai_note && (
						<p className="article-ai-note">
							<AiBadge />
							<span>{post.ai_note}</span>
						</p>
					)}

					{post.tags && post.tags.length > 0 && (
						<p className="article-tags">
							{post.tags.map((tag) => (
								<Link key={tag} to={`/tags/${encodeURIComponent(tag)}`}>
									#{tag}
								</Link>
							))}
						</p>
					)}

					<nav className="post-nav" aria-label="相邻文章">
						{prev ? (
							<Link
								className="post-nav-item"
								to={prev.permalink}
								onMouseEnter={() => prefetchPost(prev.permalink)}
								onFocus={() => prefetchPost(prev.permalink)}
							>
								<span className="post-nav-label">上一篇</span>
								<span className="post-nav-title">{prev.title}</span>
							</Link>
						) : (
							<span className="post-nav-item is-empty" aria-hidden="true">
								<span className="post-nav-label">上一篇</span>
								<span className="post-nav-title">没有更新的文章</span>
							</span>
						)}
						{next ? (
							<Link
								className="post-nav-item is-next"
								to={next.permalink}
								onMouseEnter={() => prefetchPost(next.permalink)}
								onFocus={() => prefetchPost(next.permalink)}
							>
								<span className="post-nav-label">下一篇</span>
								<span className="post-nav-title">{next.title}</span>
							</Link>
						) : (
							<span className="post-nav-item is-next is-empty" aria-hidden="true">
								<span className="post-nav-label">下一篇</span>
								<span className="post-nav-title">没有更早的文章</span>
							</span>
						)}
					</nav>

					<Link className="back-link" to="/">
						← 返回列表
					</Link>
				</footer>
			</article>

			{lightboxSrc && (
				<div className="lightbox-backdrop" onClick={() => setLightboxSrc(null)}>
					<img src={lightboxSrc} alt="" />
				</div>
			)}
		</Layout>
	);
}
