import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Layout } from '../components/Layout';
import { PostCard } from '../components/PostCard';
import { api, peekCache, type Post, type TaxonomyItem } from '../utils/api';

export function CategoriesPage() {
	const { category } = useParams();
	const active = category ? decodeURIComponent(category) : '';
	const cachedCats = peekCache<{ items: TaxonomyItem[] }>('/api/categories');
	const [items, setItems] = useState<TaxonomyItem[]>(() => cachedCats?.items || []);
	const [taxLoading, setTaxLoading] = useState(() => !cachedCats);
	const [posts, setPosts] = useState<Post[]>([]);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		let cancelled = false;
		api
			.categories()
			.then((res) => {
				if (!cancelled) setItems(res.items || []);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setTaxLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (!active) {
			setPosts([]);
			setLoading(false);
			return;
		}
		let cancelled = false;
		setLoading(true);
		api
			.posts({ category: active, limit: 100 })
			.then((res) => {
				if (!cancelled) setPosts(res.items || []);
			})
			.catch(() => {
				if (!cancelled) setPosts([]);
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [active]);

	return (
		<Layout title={active ? `分类：${active}` : '分类'}>
			<header className="page-header">
				<h1>{active ? active : '分类'}</h1>
				<p>{active ? (loading ? '加载中…' : `共 ${posts.length} 篇文章`) : taxLoading ? '加载中…' : `共 ${items.length} 个分类`}</p>
			</header>

			<ul className="tax-grid">
				{items.map((item) => (
					<li key={item.name} className="tax-item">
						<Link
							to={`/categories/${encodeURIComponent(item.name)}`}
							className={active === item.name ? 'is-active' : undefined}
						>
							<span>{item.name}</span>
							<span className="tax-count">{item.count}</span>
						</Link>
					</li>
				))}
			</ul>

			{active && (
				<section className="latest">
					<div className="section-head">
						<h2 className="section-title">{active}</h2>
						<span className="section-count">{posts.length} 篇</span>
					</div>
					{loading ? (
						<p className="empty">加载中…</p>
					) : posts.length > 0 ? (
						<ul className="post-list">
							{posts.map((p) => (
								<PostCard key={p.id} post={p} />
							))}
						</ul>
					) : (
						<p className="empty">该分类下暂无文章</p>
					)}
				</section>
			)}
		</Layout>
	);
}

export function TagsPage() {
	const { tag } = useParams();
	const active = tag ? decodeURIComponent(tag) : '';
	const cachedTags = peekCache<{ items: TaxonomyItem[] }>('/api/tags');
	const [items, setItems] = useState<TaxonomyItem[]>(() => cachedTags?.items || []);
	const [taxLoading, setTaxLoading] = useState(() => !cachedTags);
	const [posts, setPosts] = useState<Post[]>([]);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		let cancelled = false;
		api
			.tags()
			.then((res) => {
				if (!cancelled) setItems(res.items || []);
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) setTaxLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (!active) {
			setPosts([]);
			setLoading(false);
			return;
		}
		let cancelled = false;
		setLoading(true);
		api
			.posts({ tag: active, limit: 100 })
			.then((res) => {
				if (!cancelled) setPosts(res.items || []);
			})
			.catch(() => {
				if (!cancelled) setPosts([]);
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [active]);

	return (
		<Layout title={active ? `标签：#${active}` : '标签'}>
			<header className="page-header">
				<h1>{active ? `#${active}` : '标签'}</h1>
				<p>{active ? (loading ? '加载中…' : `共 ${posts.length} 篇文章`) : taxLoading ? '加载中…' : `共 ${items.length} 个标签`}</p>
			</header>

			<ul className="tax-grid">
				{items.map((item) => (
					<li key={item.name} className="tax-item">
						<Link
							to={`/tags/${encodeURIComponent(item.name)}`}
							className={active === item.name ? 'is-active' : undefined}
						>
							<span>#{item.name}</span>
							<span className="tax-count">{item.count}</span>
						</Link>
					</li>
				))}
			</ul>

			{active && (
				<section className="latest">
					<div className="section-head">
						<h2 className="section-title">#{active}</h2>
						<span className="section-count">{posts.length} 篇</span>
					</div>
					{loading ? (
						<p className="empty">加载中…</p>
					) : posts.length > 0 ? (
						<ul className="post-list">
							{posts.map((p) => (
								<PostCard key={p.id} post={p} />
							))}
						</ul>
					) : (
						<p className="empty">该标签下暂无文章</p>
					)}
				</section>
			)}
		</Layout>
	);
}
