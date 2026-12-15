import React, { useEffect, useMemo, useState } from 'react';
import { Layout } from '../components/Layout';
import { api, peekCache, type Device, type PageContent } from '../utils/api';
import { renderAnsiToHtml } from '../utils/ansi';
import { renderMarkdown } from '../utils/markdown';

export function AboutPage() {
	const [page, setPage] = useState<PageContent | null>(() => peekCache<PageContent>('/api/pages/about'));
	const [devices, setDevices] = useState<Device[]>(
		() => peekCache<{ items: Device[] }>('/api/devices')?.items || [],
	);

	useEffect(() => {
		let cancelled = false;
		api
			.page('about')
			.then((p) => {
				if (!cancelled) setPage(p);
			})
			.catch(() => {
				if (cancelled) return;
				setPage((prev) =>
					prev ?? {
						slug: 'about',
						title: '关于',
						description: '一点自我介绍',
						content: '欢迎来到我的博客。你可以在后台「关于页」中编辑此段介绍。',
					},
				);
			});
		api
			.devices()
			.then((res) => {
				if (!cancelled) setDevices(res.items || []);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, []);

	const rendered = useMemo(() => renderMarkdown(page?.content || ''), [page?.content]);

	return (
		<Layout title={page?.title || '关于'} width="article">
			<header className="page-header">
				<h1>{page?.title || '关于'}</h1>
				{page?.description && <p>{page.description}</p>}
			</header>

			<div className="about">
				<section className="bio prose">
					<div dangerouslySetInnerHTML={{ __html: rendered.html }} />
				</section>

				{devices.length > 0 && (
					<section className="lab" aria-labelledby="devices-heading">
						<div className="section-head">
							<h2 id="devices-heading" className="section-title">
								设备
							</h2>
							<span className="section-count">{devices.length} 台</span>
						</div>
						<div className="device-list">
							{devices.map((dev) => (
								<div key={dev.id} className="fetch-card">
									<div className="fetch-head">
										<span>{dev.title}</span>
										<span className="fetch-note">{dev.note}</span>
									</div>
									<pre
										className="fetch-pre"
										dangerouslySetInnerHTML={{ __html: renderAnsiToHtml(dev.ansi) }}
									/>
								</div>
							))}
						</div>
					</section>
				)}
			</div>
		</Layout>
	);
}
