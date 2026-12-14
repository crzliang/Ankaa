import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Post } from '../utils/api';
import { formatDateYMD } from '../utils/date';

interface Props {
	open: boolean;
	onClose: () => void;
}

export function SearchModal({ open, onClose }: Props) {
	const [query, setQuery] = useState('');
	const [results, setResults] = useState<Post[]>([]);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [open, onClose]);

	useEffect(() => {
		if (!open) return;
		const q = query.trim();
		if (!q) {
			setResults([]);
			return;
		}
		const timer = window.setTimeout(async () => {
			setLoading(true);
			try {
				const res = await api.search(q);
				setResults(res.items || []);
			} catch {
				setResults([]);
			} finally {
				setLoading(false);
			}
		}, 220);
		return () => window.clearTimeout(timer);
	}, [query, open]);

	if (!open) return null;

	return (
		<div className="modal-backdrop" onClick={onClose}>
			<div className="search-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="站内搜索">
				<div className="search-input-row">
					<input
						type="search"
						autoFocus
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="搜索文章标题、摘要、分类或正文…"
					/>
					<button type="button" className="icon-btn" onClick={onClose} aria-label="关闭搜索">
						✕
					</button>
				</div>
				<ul className="search-results">
					{loading && <li style={{ padding: '1rem', color: 'var(--ink-soft)', fontSize: '0.85rem' }}>搜索中…</li>}
					{!loading && query.trim() && results.length === 0 && (
						<li style={{ padding: '1rem', color: 'var(--ink-soft)', fontSize: '0.85rem' }}>未找到相关文章</li>
					)}
					{results.map((post) => (
						<li key={post.id}>
							<Link to={post.permalink} onClick={onClose}>
								<div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem' }}>
									<strong style={{ fontFamily: 'var(--font-heading)', fontSize: '0.95rem' }}>{post.title}</strong>
									<span className="post-date">{formatDateYMD(post.published_at)}</span>
								</div>
								{post.description && (
									<div style={{ fontSize: '0.82rem', color: 'var(--ink-soft)', marginTop: '0.2rem' }}>
										{post.description}
									</div>
								)}
							</Link>
						</li>
					))}
				</ul>
			</div>
		</div>
	);
}
