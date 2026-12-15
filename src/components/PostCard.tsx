import React from 'react';
import { Link } from 'react-router-dom';
import type { Post } from '../utils/api';
import { formatDateYMD } from '../utils/date';
import { prefetchPost } from '../utils/prefetch';
import { PinBadge } from './Badges';

export function PostCard({ post }: { post: Post }) {
	const topTags = (post.tags || []).filter(Boolean).slice(0, 3);

	return (
		<li className="post-item">
			<Link
				className="post-item-link"
				to={post.permalink}
				onMouseEnter={() => prefetchPost(post.permalink)}
				onFocus={() => prefetchPost(post.permalink)}
			>
				<span className="post-title">
					{post.pin > 0 && <PinBadge />}
					{post.title}
					{post.encrypted && (
						<span className="lock-hint" title="此文章已加密">
							<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
								<path
									fill="none"
									stroke="currentColor"
									strokeWidth="1.75"
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M7 10V7.5a5 5 0 0 1 10 0V10M5.5 10h13A1.5 1.5 0 0 1 20 11.5v7A1.5 1.5 0 0 1 18.5 20h-13A1.5 1.5 0 0 1 4 18.5v-7A1.5 1.5 0 0 1 5.5 10Z"
								/>
							</svg>
						</span>
					)}
				</span>

				<span className="post-meta">
					<time className="post-date" dateTime={post.published_at}>
						{formatDateYMD(post.published_at)}
					</time>
					{post.category && (
						<>
							<span className="post-meta-sep" aria-hidden="true">
								·
							</span>
							<span className="post-cat">{post.category}</span>
						</>
					)}
					{topTags.length > 0 && (
						<>
							<span className="post-meta-sep" aria-hidden="true">
								·
							</span>
							<span className="post-tags">
								{topTags.map((tag) => (
									<span key={tag} className="post-tag">
										#{tag}
									</span>
								))}
							</span>
						</>
					)}
				</span>

				{post.description && <span className="post-summary">{post.description}</span>}
			</Link>
		</li>
	);
}
