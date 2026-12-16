import React, { useEffect, useMemo, useState } from 'react';
import { Layout } from '../components/Layout';
import { api, peekCache, type Game } from '../utils/api';

function displayTitle(item: Game): string {
	if (item.title && item.title.trim()) return item.title.trim();
	return `${item.year} ${item.platform || 'Steam'} 年度总结`;
}

export function GamesPage() {
	const cached = peekCache<{ items: Game[] }>('/api/games');
	const [recaps, setRecaps] = useState<Game[]>(() => cached?.items || []);
	const [loading, setLoading] = useState(() => !cached);
	const [activeYear, setActiveYear] = useState<number | 'all'>('all');
	const [lightbox, setLightbox] = useState<Game | null>(null);

	useEffect(() => {
		let cancelled = false;
		api
			.games()
			.then((res) => {
				if (!cancelled) setRecaps(res.items || []);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (!lightbox) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') setLightbox(null);
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [lightbox]);

	const yearGroups = useMemo(() => {
		const map = new Map<number, Game[]>();
		for (const item of recaps) {
			const y = item.year || new Date().getFullYear();
			const list = map.get(y) ?? [];
			list.push(item);
			map.set(y, list);
		}
		return [...map.entries()].sort((a, b) => b[0] - a[0]);
	}, [recaps]);

	const platforms = useMemo(() => {
		const set = new Set<string>();
		for (const item of recaps) {
			if (item.platform) set.add(item.platform);
		}
		return [...set];
	}, [recaps]);

	const visibleGroups =
		activeYear === 'all' ? yearGroups : yearGroups.filter(([year]) => year === activeYear);

	return (
		<Layout title="游戏" width="wide">
			<header className="page-head">
				<h1 className="page-title">游戏</h1>
				<p className="page-sub">
					按年份存档各平台年度回顾
					{yearGroups.length > 0 && (
						<>
							<span className="sep">·</span>
							共 <span className="num">{yearGroups.length}</span> 年
							<span className="sep">·</span>
							<span className="num">{recaps.length}</span> 份总结
						</>
					)}
					{platforms.length > 0 && (
						<>
							<span className="sep">·</span>
							{platforms.join(' / ')}
						</>
					)}
				</p>
			</header>

			{loading ? (
				<p className="empty">加载中…</p>
			) : yearGroups.length === 0 ? (
				<p className="empty">暂无游戏年度总结，可在后台「游戏」中上传 Steam 或其他平台的年度回顾长图。</p>
			) : (
				<>
					{yearGroups.length > 1 && (
						<div className="watch-controls">
							<div className="watch-filters" role="group" aria-label="按年份筛选">
								<button
									type="button"
									className={`watch-filter${activeYear === 'all' ? ' is-active' : ''}`}
									onClick={() => setActiveYear('all')}
								>
									全部 {recaps.length}
								</button>
								{yearGroups.map(([year, list]) => (
									<button
										key={year}
										type="button"
										className={`watch-filter${activeYear === year ? ' is-active' : ''}`}
										onClick={() => setActiveYear(year)}
									>
										{year} {list.length > 1 ? `(${list.length})` : ''}
									</button>
								))}
							</div>
						</div>
					)}

					<div className="game-year-list">
						{visibleGroups.map(([year, list]) => (
							<section key={year} className="game-year-section">
								<div className="section-head">
									<h2 className="section-title">{year}</h2>
									<span className="section-count">
										{list.length} 份总结 · {[...new Set(list.map((i) => i.platform || 'Steam'))].join(' / ')}
									</span>
								</div>

								<div className={`game-recap-grid${list.length === 1 ? ' is-single' : ''}`}>
									{list.map((item) => {
										const title = displayTitle(item);
										return (
											<figure key={item.id} className="game-recap-card">
												<div className="game-recap-head">
													<span className="game-platform-tag">{item.platform || 'Steam'}</span>
													<span className="game-recap-title">{title}</span>
													<button
														type="button"
														className="game-recap-zoom"
														onClick={() => setLightbox(item)}
													>
														看原图
													</button>
												</div>
												<button
													type="button"
													className="game-recap-frame"
													onClick={() => setLightbox(item)}
													aria-label={`查看大图：${title}`}
												>
													<img src={item.image} alt={title} loading="lazy" />
												</button>
												{item.note && <figcaption className="game-recap-note">{item.note}</figcaption>}
											</figure>
										);
									})}
								</div>
							</section>
						))}
					</div>
				</>
			)}

			<p className="page-note">按年份倒序归档 Steam 及各游戏平台年度回顾，点击图片可展开完整长图。</p>

			{lightbox && (
				<div
					className="recap-lightbox"
					role="dialog"
					aria-modal="true"
					aria-label={displayTitle(lightbox)}
					onClick={() => setLightbox(null)}
				>
					<div className="recap-lightbox-inner" onClick={(e) => e.stopPropagation()}>
						<div className="recap-lightbox-bar">
							<span>
								<strong>{lightbox.year}</strong> · {lightbox.platform || 'Steam'} · {displayTitle(lightbox)}
							</span>
							<button type="button" className="recap-lightbox-close" onClick={() => setLightbox(null)}>
								关闭 (ESC)
							</button>
						</div>
						<img src={lightbox.image} alt={displayTitle(lightbox)} />
						{lightbox.note && <p className="recap-lightbox-note">{lightbox.note}</p>}
					</div>
				</div>
			)}
		</Layout>
	);
}
