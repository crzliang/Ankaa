import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Layout } from '../components/Layout';
import { PostCard } from '../components/PostCard';
import { Pagination } from '../components/Pagination';
import { SocialLinks } from '../components/SocialLinks';
import { useSite } from '../context/SiteContext';
import { api, type Overview, type PostListResponse } from '../utils/api';

export function HomePage() {
	const { siteConfig } = useSite();
	const [searchParams, setSearchParams] = useSearchParams();
	const page = Math.max(1, Number(searchParams.get('page')) || 1);

	const [overview, setOverview] = useState<Overview | null>(null);
	const [list, setList] = useState<PostListResponse | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState('');

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError('');

		if (page === 1) {
			api
				.home()
				.then((data) => {
					if (cancelled) return;
					setOverview(data.overview);
					setList(data.posts);
				})
				.catch((e) => {
					if (!cancelled) setError(e.message || '加载失败');
				})
				.finally(() => {
					if (!cancelled) setLoading(false);
				});
			return () => {
				cancelled = true;
			};
		}

		api.overview().then((ov) => {
			if (!cancelled) setOverview(ov);
		}).catch(() => {});

		api
			.posts({ page, limit: siteConfig.posts_per_page || 10 })
			.then((res) => {
				if (!cancelled) setList(res);
			})
			.catch((e) => {
				if (!cancelled) setError(e.message || '加载失败');
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [page, siteConfig.posts_per_page]);

	const handlePage = (nextPage: number) => {
		setSearchParams(nextPage <= 1 ? {} : { page: String(nextPage) });
		window.scrollTo({ top: 0, behavior: 'smooth' });
	};

	return (
		<Layout>
			<section className="home">
				<p className="home-intro">{siteConfig.tagline}</p>

				<p className="stats">
					<span className="stat">
						文章 <span className="num">{overview?.posts ?? list?.total ?? '—'}</span>
					</span>
					<span className="stat">
						分类 <span className="num">{overview?.categories ?? '—'}</span>
					</span>
					<span className="stat">
						标签 <span className="num">{overview?.tags ?? '—'}</span>
					</span>
					<span className="stat">
						更新 <span className="num">{overview?.latest_date || '—'}</span>
					</span>
				</p>

				<SocialLinks />
			</section>

			<section className="latest" aria-labelledby="latest-heading">
				<div className="section-head">
					<h2 id="latest-heading" className="section-title">
						文章
					</h2>
					<span className="section-count">共 {list?.total ?? 0} 篇</span>
				</div>

				{loading ? (
					<p className="empty">加载中…</p>
				) : error ? (
					<p className="empty">{error}</p>
				) : list && list.items.length > 0 ? (
					<>
						<ul className="post-list">
							{list.items.map((post) => (
								<PostCard key={post.id} post={post} />
							))}
						</ul>
						<Pagination page={list.page} totalPages={list.total_pages} onChange={handlePage} />
					</>
				) : (
					<p className="empty">暂无文章</p>
				)}
			</section>
		</Layout>
	);
}
