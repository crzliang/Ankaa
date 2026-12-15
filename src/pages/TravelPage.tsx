import React, { useEffect, useMemo, useState } from 'react';
import { Layout } from '../components/Layout';
import { api, peekCache, type TravelYearGroup } from '../utils/api';
import {
	buildTravelViews,
	MAP_HEIGHT,
	MAP_WIDTH,
	travelModes,
	type ProjectedSegment,
} from '../utils/travel';

export function TravelPage() {
	const cached = peekCache<{ years: TravelYearGroup[] }>('/api/travel');
	const [years, setYears] = useState<TravelYearGroup[]>(() => cached?.years || []);
	const [loading, setLoading] = useState(() => !cached);
	const [activeYear, setActiveYear] = useState<number>(() => cached?.years?.[0]?.year ?? 0);
	const [activeScope, setActiveScope] = useState<string>('china');
	const [hovered, setHovered] = useState<ProjectedSegment | null>(null);

	useEffect(() => {
		let cancelled = false;
		api
			.travel()
			.then((res) => {
				if (cancelled) return;
				const list = res.years || [];
				setYears(list);
				if (list.length > 0) setActiveYear((prev) => prev || list[0].year);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const views = useMemo(() => buildTravelViews(years), [years]);
	const currentYearView = views.find((v) => v.year === activeYear) ?? views[0];
	const currentScope =
		currentYearView?.scopes.find((s) => s.id === activeScope) ?? currentYearView?.scopes[0];

	const totalRoutes = years.reduce((sum, y) => sum + y.segments.length, 0);
	const totalCities = useMemo(() => {
		const set = new Set<string>();
		for (const y of years) {
			for (const s of y.segments) {
				set.add(s.from_city);
				set.add(s.to_city);
			}
		}
		return set.size;
	}, [years]);

	const activeYearRoutes = years.find((y) => y.year === (currentYearView?.year ?? 0))?.segments ?? [];

	return (
		<Layout title="出行" width="wide">
			<header className="page-header">
				<h1>出行</h1>
				<p>
					把走过的城连成线，来去的路各有颜色 · {years.length} 年 · {totalCities} 座城市 · {totalRoutes} 条路线
				</p>
			</header>

			{loading ? (
				<p className="empty">加载中…</p>
			) : !currentYearView || !currentScope ? (
				<p className="empty">还没有出行记录</p>
			) : (
				<>
					<div className="travel-bar">
						<div className="travel-tabs" role="tablist" aria-label="选择年份">
							{views.map((v) => (
								<button
									key={v.year}
									type="button"
									className={`watch-filter${v.year === currentYearView.year ? ' is-active' : ''}`}
									onClick={() => {
										setActiveYear(v.year);
										setActiveScope('china');
										setHovered(null);
									}}
								>
									{v.year}
								</button>
							))}
						</div>

						{currentYearView.scopes.length > 1 && (
							<div className="travel-tabs" role="tablist" aria-label="地图视角">
								{currentYearView.scopes.map((sc) => (
									<button
										key={sc.id}
										type="button"
										className={`watch-filter${sc.id === currentScope.id ? ' is-active' : ''}`}
										onClick={() => {
											setActiveScope(sc.id);
											setHovered(null);
										}}
									>
										{sc.label}
									</button>
								))}
							</div>
						)}
					</div>

					<div className="travel-map-frame">
						<svg
							className="travel-map-svg"
							viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
							role="img"
							aria-label={`${currentYearView.year} 年出行地图`}
						>
							<g fill="var(--bg-0)" stroke="var(--line-strong)" strokeWidth="0.75">
								{currentScope.mapPaths.map((d, i) => (
									<path key={i} d={d} />
								))}
							</g>

							<g fill="none" strokeLinecap="round">
								{currentScope.segments.map((seg) => {
									const active = hovered?.id === seg.id;
									return (
										<path
											key={seg.id}
											d={seg.path}
											stroke={seg.color}
											strokeWidth={active ? 2.8 : 1.7}
											strokeDasharray={seg.dash}
											opacity={hovered && !active ? 0.35 : 0.9}
											style={{ cursor: 'pointer', transition: 'opacity 0.15s' }}
											onMouseEnter={() => setHovered(seg)}
											onMouseLeave={() => setHovered(null)}
										/>
									);
								})}
							</g>

							<g>
								{currentScope.cities.map((c) => (
									<g key={c.name} transform={`translate(${c.x.toFixed(1)}, ${c.y.toFixed(1)})`}>
										<circle r="3" fill="var(--accent)" stroke="var(--bg-0)" strokeWidth="1.2" />
										<text
											x="5"
											y="3"
											fontSize="10"
											fill="var(--ink)"
											style={{ fontFamily: 'var(--font-sans)', pointerEvents: 'none' }}
										>
											{c.name}
										</text>
									</g>
								))}
							</g>
						</svg>
					</div>

					<ul className="travel-legend" aria-label="出行方式图例">
						{Object.entries(travelModes).map(([mode, meta]) => (
							<li key={mode}>
								<span
									className="travel-swatch"
									style={{
										borderTop: `2px ${meta.dash ? 'dashed' : 'solid'} ${meta.color}`,
									}}
								/>
								{meta.label}
							</li>
						))}
					</ul>

					<p className="travel-tooltip">
						{hovered
							? `${hovered.from} → ${hovered.to} · ${hovered.modeLabel}${
									hovered.dates.length ? ` · ${hovered.dates.join('、')}` : ''
								}${hovered.note ? `（${hovered.note}）` : ''}`
							: '悬停在地图航线上查看详细日期与交通方式'}
					</p>

					<section className="timeline-year">
						<div className="section-head">
							<h2 className="section-title">{currentYearView.year} 行程明细</h2>
							<span className="section-count">{activeYearRoutes.length} 条</span>
						</div>
						<ul className="timeline-list">
							{activeYearRoutes.map((rt) => {
								const meta = travelModes[rt.mode] ?? travelModes.crh;
								return (
									<li key={rt.id} className="timeline-row">
										<div
											style={{
												display: 'grid',
												gridTemplateColumns: '4rem minmax(0, 1fr) auto',
												gap: '0 1rem',
												padding: '0.6rem 0',
												alignItems: 'baseline',
											}}
										>
											<span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem', color: meta.color }}>
												{meta.label}
											</span>
											<span>
												{rt.from_city} → {rt.to_city}
												{rt.note && (
													<span style={{ color: 'var(--ink-soft)', marginLeft: '0.5rem', fontSize: '0.85rem' }}>
														{rt.note}
													</span>
												)}
											</span>
											<span className="timeline-cat">{(rt.dates || []).join(', ')}</span>
										</div>
									</li>
								);
							})}
						</ul>
					</section>
				</>
			)}
		</Layout>
	);
}
