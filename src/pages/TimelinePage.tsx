import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Layout } from '../components/Layout';
import { PinBadge } from '../components/Badges';
import { api, peekCache, type Post } from '../utils/api';
import { formatDateMD, getYearCST } from '../utils/date';
import { prefetchPost } from '../utils/prefetch';

export function TimelinePage() {
	const cached = peekCache<{ items: Post[] }>('/api/posts/timeline');
	const [posts, setPosts] = useState<Post[]>(() => cached?.items || []);
	const [loading, setLoading] = useState(() => !cached);

	useEffect(() => {
		let cancelled = false;
		api
			.timeline()
			.then((res) => {
				if (!cancelled) setPosts(res.items || []);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const groups = useMemo(() => {
		const map = new Map<number, Post[]>();
		for (const post of posts) {
			const y = getYearCST(post.published_at);
			const list = map.get(y) ?? [];
			list.push(post);
			map.set(y, list);
		}
		return [...map.entries()].sort((a, b) => b[0] - a[0]);
	}, [posts]);

	return (
		<Layout title="时间线">
			<header className="page-header">
				<h1>时间线</h1>
				<p>按年份归档 · 共 {posts.length} 篇文章</p>
			</header>

			{loading ? (
				<p className="empty">加载中…</p>
			) : groups.length === 0 ? (
				<p className="empty">暂无文章</p>
			) : (
				groups.map(([year, items]) => (
					<section key={year} className="timeline-year">
						<div className="section-head">
							<h2 className="section-title">{year}</h2>
							<span className="section-count">{items.length} 篇</span>
						</div>
						<ul className="timeline-list">
							{items.map((post) => (
								<li key={post.id} className="timeline-row">
									<Link to={post.permalink} onMouseEnter={() => prefetchPost(post.permalink)}>
										<span className="timeline-date">{formatDateMD(post.published_at)}</span>
										<span className="timeline-title">
											{post.pin > 0 && <PinBadge />}
											{post.title}
										</span>
										<span className="timeline-cat">{post.category}</span>
									</Link>
								</li>
							))}
						</ul>
					</section>
				))
			)}
		</Layout>
	);
}
