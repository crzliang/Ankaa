import React, { useEffect, useState } from 'react';
import { Layout } from '../components/Layout';
import { api, peekCache, type Game } from '../utils/api';

function coverUrl(game: Game): string {
	if (game.cover) return game.cover;
	return `/games/${game.appid}.jpg`;
}

export function GamesPage() {
	const cached = peekCache<{ items: Game[] }>('/api/games');
	const [games, setGames] = useState<Game[]>(() => cached?.items || []);
	const [loading, setLoading] = useState(() => !cached);

	useEffect(() => {
		let cancelled = false;
		api
			.games()
			.then((res) => {
				if (!cancelled) setGames(res.items || []);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const totalHours = games.reduce((sum, g) => sum + Number(g.hours || 0), 0);
	const hourText =
		totalHours >= 1000 ? Math.round(totalHours).toLocaleString('en-US') : totalHours.toFixed(1);
	const topGame = games[0];

	return (
		<Layout title="游戏" width="wide">
			<header className="page-head">
				<h1 className="page-title">游戏</h1>
				<p className="page-sub">
					共 <span className="num">{games.length}</span> 款
					<span className="sep">·</span>
					累计 <span className="num">{hourText}</span> 小时
					{topGame && topGame.hours > 0 && (
						<>
							<span className="sep">·</span>
							玩得最久 {topGame.title} <span className="num">{topGame.hours}</span> 小时
						</>
					)}
				</p>
			</header>

			{loading ? (
				<p className="empty">加载中…</p>
			) : games.length === 0 ? (
				<p className="empty">暂无游戏记录</p>
			) : (
				<ul className="game-grid">
					{games.map((g) => (
						<li key={g.id} className="game-card">
							<span className="game-cover-frame">
								<img src={coverUrl(g)} alt={`${g.title} 封面`} width={264} height={396} loading="lazy" />
							</span>
							<span className="game-title" title={g.title}>
								{g.title}
							</span>
							<span className="game-meta">{g.hours > 0 ? `${g.hours} 小时` : '未记录时长'}</span>
						</li>
					))}
				</ul>
			)}

			<p className="page-note">封面取自 Steam 商店，按游玩时长排序；共 {games.length} 款。</p>
		</Layout>
	);
}
