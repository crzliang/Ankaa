import React, { useEffect, useState } from 'react';
import { Layout } from '../components/Layout';
import { api, peekCache, type FriendGroup } from '../utils/api';

function hostOf(url: string): string {
	try {
		return new URL(url).host.replace(/^www\./, '');
	} catch {
		return url;
	}
}

function hasAvatar(avatar: string): boolean {
	return /^(https?:\/\/|\/(?!\/))/.test((avatar || '').trim());
}

function initialOf(name: string): string {
	const ch = [...name][0] ?? '·';
	return /^[a-z]$/.test(ch) ? ch.toUpperCase() : ch;
}

export function FriendsPage() {
	const cached = peekCache<{ groups: FriendGroup[] }>('/api/friends');
	const [groups, setGroups] = useState<FriendGroup[]>(() => cached?.groups || []);
	const [loading, setLoading] = useState(() => !cached);

	useEffect(() => {
		let cancelled = false;
		api
			.friends()
			.then((res) => {
				if (!cancelled) setGroups(res.groups || []);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const total = groups.reduce((sum, g) => sum + (g.links?.length || 0), 0);

	return (
		<Layout title="友链">
			<header className="page-head">
				<h1 className="page-title">友链</h1>
				<p className="page-sub">
					彼此照亮的角落
					<span className="sep">·</span>
					共 <span className="num">{total}</span> 个链接
					<span className="sep">·</span>
					{groups.length} 组
				</p>
			</header>

			{loading ? (
				<p className="empty">加载中…</p>
			) : groups.length === 0 ? (
				<p className="empty">暂无友链</p>
			) : (
				<div className="link-groups">
					{groups.map((group) => (
						<section key={group.id} className="link-group">
							<header className="link-group-head">
								<h2 className="link-group-title">{group.name}</h2>
								<span className="link-group-meta">
									{group.description && <span>{group.description} · </span>}
									<span>{group.links?.length || 0} 个</span>
								</span>
							</header>
							<ul className="link-list">
								{(group.links || []).map((friend) => (
									<li key={friend.id} className="link-item">
										<a href={friend.url} target="_blank" rel="noopener noreferrer">
											{hasAvatar(friend.avatar) ? (
												<img
													className="link-avatar"
													src={friend.avatar}
													alt=""
													width={36}
													height={36}
													loading="lazy"
												/>
											) : (
												<span className="link-avatar is-initial" aria-hidden="true">
													{initialOf(friend.nickname)}
												</span>
											)}
											<span className="link-body">
												<span className="link-line">
													<span className="link-name">{friend.nickname}</span>
													<span className="link-host">{hostOf(friend.url)}</span>
												</span>
												<span className="link-desc">{friend.description}</span>
											</span>
										</a>
									</li>
								))}
							</ul>
						</section>
					))}
				</div>
			)}

			<p className="page-note">想交换友链？写信给我，附上站点名称、地址和一句话介绍。</p>
		</Layout>
	);
}
