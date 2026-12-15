import React, { useEffect, useMemo, useState } from 'react';
import { Layout } from '../components/Layout';
import { api, peekCache, type Movie } from '../utils/api';

export function MoviesPage() {
	const cached = peekCache<{ items: Movie[] }>('/api/movies');
	const [movies, setMovies] = useState<Movie[]>(() => cached?.items || []);
	const [loading, setLoading] = useState(() => !cached);
	const [filter, setFilter] = useState('all');
	const [sortBy, setSortBy] = useState<'watched' | 'rating' | 'year'>('watched');

	useEffect(() => {
		let cancelled = false;
		api
			.movies()
			.then((res) => {
				if (!cancelled) setMovies(res.items || []);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const watchedMovies = useMemo(() => movies.filter((m) => m.status !== 'watchlist'), [movies]);
	const avgRating =
		movies.length > 0
			? (movies.reduce((s, m) => s + Number(m.rating || 0), 0) / movies.length).toFixed(1)
			: '0.0';
	const latestWatched = movies.find((m) => m.watched_date)?.watched_date ?? '暂无';

	const genres = useMemo(() => {
		const counts = new Map<string, number>();
		for (const m of movies) {
			const g = m.genres?.[0] ?? '电影';
			counts.set(g, (counts.get(g) ?? 0) + 1);
		}
		return [...counts.entries()]
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
			.slice(0, 6);
	}, [movies]);

	const visible = useMemo(() => {
		const filtered =
			filter === 'all' ? movies : movies.filter((m) => (m.genres?.[0] ?? '电影') === filter);
		return [...filtered].sort((a, b) => {
			if (sortBy === 'rating') return Number(b.rating) - Number(a.rating);
			if (sortBy === 'year') return b.year - a.year;
			const da = a.watched_date ?? '';
			const db = b.watched_date ?? '';
			return db.localeCompare(da);
		});
	}, [movies, filter, sortBy]);

	return (
		<Layout title="观影" width="wide">
			<header className="page-head">
				<h1 className="page-title">观影</h1>
				<p className="page-sub">
					看过 <span className="num">{watchedMovies.length}</span> 部
					<span className="sep">·</span>
					均分 <span className="num">{avgRating}</span>
					<span className="sep">·</span>
					最近 {latestWatched}
				</p>
			</header>

			{loading ? (
				<p className="empty">加载中…</p>
			) : movies.length === 0 ? (
				<p className="empty">暂无观影记录</p>
			) : (
				<>
					<div className="watch-controls">
						<div className="watch-filters" role="group" aria-label="按类型筛选">
							<button
								type="button"
								className={`watch-filter${filter === 'all' ? ' is-active' : ''}`}
								onClick={() => setFilter('all')}
							>
								全部
							</button>
							{genres.map(([g, count]) => (
								<button
									key={g}
									type="button"
									className={`watch-filter${filter === g ? ' is-active' : ''}`}
									onClick={() => setFilter(g)}
								>
									{g} {count}
								</button>
							))}
						</div>

						<label className="watch-sort" htmlFor="movie-sort">
							排序
							<select
								id="movie-sort"
								name="movie-sort"
								value={sortBy}
								onChange={(e) => setSortBy(e.target.value as 'watched' | 'rating' | 'year')}
							>
								<option value="watched">最近看过</option>
								<option value="rating">评分</option>
								<option value="year">年份</option>
							</select>
						</label>
					</div>

					<ul className="watch-grid">
						{visible.map((m) => (
							<li key={m.id} className="movie-card">
								<span className="movie-poster-frame">
									{m.poster ? (
										<img src={m.poster} alt={`${m.title} 海报`} loading="lazy" />
									) : (
										<span style={{ color: 'var(--ink-faint)', fontSize: '0.75rem' }}>{m.title}</span>
									)}
									<span className="movie-rating-badge">{Number(m.rating).toFixed(1)}</span>
								</span>
								<span className="movie-title" title={m.title}>
									{m.title}
								</span>
								<span className="movie-meta">
									{m.year} · {m.watched_date || '未记日期'}
								</span>
							</li>
						))}
					</ul>
				</>
			)}

			<p className="page-note">
				共 <span className="num">{watchedMovies.length}</span> 部已看记录，评分来源为豆瓣；未记日期的条目排在最后。
			</p>
		</Layout>
	);
}
