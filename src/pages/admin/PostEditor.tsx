import React, { useMemo, useRef, useState } from 'react';
import { api } from '../../utils/api';
import { estimateReading } from '../../utils/date';
import { renderMarkdown } from '../../utils/markdown';

export interface PostFormState {
	id: number;
	title: string;
	permalink: string;
	description: string;
	content: string;
	category: string;
	tags: string;
	published_at: string;
	draft: boolean;
	pin: number;
	ai: boolean;
	ai_note: string;
	password: string;
	changePassword: boolean;
}

interface Props {
	form: PostFormState;
	saving: boolean;
	onChange: (next: PostFormState) => void;
	onSubmit: (asDraft?: boolean) => void;
	onCancel: () => void;
	onNotify?: (msg: string) => void;
}

export function PostEditor({ form, saving, onChange, onSubmit, onCancel, onNotify }: Props) {
	const [viewMode, setViewMode] = useState<'edit' | 'split' | 'preview'>('split');
	const [showMeta, setShowMeta] = useState(true);
	const [uploading, setUploading] = useState(false);
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const handleUploadFiles = async (files: FileList | File[]) => {
		const list = Array.from(files).filter((f) => f.size > 0);
		if (!list.length) return;
		setUploading(true);
		try {
			const snippets: string[] = [];
			for (const file of list) {
				const res = await api.adminUpload(file, 'posts');
				const alt = file.name.replace(/\.[^.]+$/, '') || 'image';
				snippets.push(`![${alt}](${res.url})`);
			}
			insertSnippet(snippets.join('\n') + '\n');
			onNotify?.(`已上传 ${list.length} 个文件到 R2`);
		} catch (e: any) {
			onNotify?.(`上传失败: ${e.message}`);
		} finally {
			setUploading(false);
		}
	};

	const { words, minutes } = useMemo(() => estimateReading(form.content), [form.content]);
	const rendered = useMemo(
		() => (viewMode === 'edit' ? { html: '' } : renderMarkdown(form.content)),
		[form.content, viewMode],
	);

	const insertSnippet = (before: string, after = '', placeholder = '') => {
		const el = textareaRef.current;
		if (!el) return;
		const start = el.selectionStart;
		const end = el.selectionEnd;
		const selected = form.content.slice(start, end) || placeholder;
		const next =
			form.content.slice(0, start) + before + selected + after + form.content.slice(end);
		onChange({ ...form, content: next });
		window.requestAnimationFrame(() => {
			el.focus();
			const cursor = start + before.length + selected.length;
			el.setSelectionRange(cursor, cursor);
		});
	};

	return (
		<div className="adm-editor-shell">
			<div className="adm-head" style={{ marginBottom: '0.5rem' }}>
				<div>
					<h1>{form.id ? `编辑文章 #${form.id}` : '撰写新文章'}</h1>
					<p className="adm-head-sub">
						{form.permalink ? `路径 ${form.permalink}` : '固定链接留空将在发布时自动随机生成'}
					</p>
				</div>
				<div className="adm-head-actions">
					<button type="button" className="ui-btn" onClick={() => setShowMeta((v) => !v)}>
						{showMeta ? '收起设置' : '文章设置'}
					</button>
					<button type="button" className="ui-btn" onClick={onCancel}>
						返回列表
					</button>
					<button
						type="button"
						className="ui-btn"
						disabled={saving || !form.title.trim()}
						onClick={() => onSubmit(true)}
					>
						存草稿
					</button>
					<button
						type="button"
						className="ui-btn btn-primary"
						disabled={saving || !form.title.trim()}
						onClick={() => onSubmit(false)}
					>
						{saving ? '保存中…' : form.id ? '更新发布' : '立即发布'}
					</button>
				</div>
			</div>

			<input
				className="adm-editor-title-input"
				value={form.title}
				onChange={(e) => onChange({ ...form, title: e.target.value })}
				placeholder="输入文章标题…"
				autoFocus
			/>

			{showMeta && (
				<div className="adm-meta-grid">
					<div className="admin-field">
						<label>固定链接（留空自动生成）</label>
						<input
							value={form.permalink}
							onChange={(e) => onChange({ ...form, permalink: e.target.value })}
							placeholder="/archives/a1b2c3/"
						/>
					</div>
					<div className="admin-field">
						<label>分类</label>
						<input
							value={form.category}
							onChange={(e) => onChange({ ...form, category: e.target.value })}
							placeholder="随笔"
						/>
					</div>
					<div className="admin-field">
						<label>标签（逗号分隔）</label>
						<input
							value={form.tags}
							onChange={(e) => onChange({ ...form, tags: e.target.value })}
							placeholder="Go, EdgeOne"
						/>
					</div>
					<div className="admin-field">
						<label>发布时间（北京时间）</label>
						<input
							type="datetime-local"
							value={form.published_at}
							onChange={(e) => onChange({ ...form, published_at: e.target.value })}
						/>
					</div>
					<div className="admin-field">
						<label>置顶权重（0 不置顶）</label>
						<input
							type="number"
							min={0}
							value={form.pin}
							onChange={(e) => onChange({ ...form, pin: Number(e.target.value) })}
						/>
					</div>
					<div className="admin-field" style={{ gridColumn: '1 / -1' }}>
						<label>摘要</label>
						<input
							value={form.description}
							onChange={(e) => onChange({ ...form, description: e.target.value })}
							placeholder="简短描述这篇文章的内容…"
						/>
					</div>
					<div className="admin-field">
						<label>选项</label>
						<div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem', paddingTop: '0.35rem', fontSize: '0.82rem' }}>
							<label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: 'var(--ink)' }}>
								<input
									type="checkbox"
									checked={form.ai}
									onChange={(e) => onChange({ ...form, ai: e.target.checked })}
								/>
								含 AI 内容
							</label>
							{form.id > 0 && (
								<label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: 'var(--ink)' }}>
									<input
										type="checkbox"
										checked={form.changePassword}
										onChange={(e) => onChange({ ...form, changePassword: e.target.checked })}
									/>
									修改/清除密码
								</label>
							)}
						</div>
					</div>
					{form.ai && (
						<div className="admin-field">
							<label>AI 声明说明</label>
							<input
								value={form.ai_note}
								onChange={(e) => onChange({ ...form, ai_note: e.target.value })}
								placeholder="如：提纲由 AI 辅助整理，内容经本人核对"
							/>
						</div>
					)}
					{(form.id === 0 || form.changePassword) && (
						<div className="admin-field">
							<label>访问密码（留空则公开）</label>
							<input
								type="password"
								value={form.password}
								onChange={(e) => onChange({ ...form, password: e.target.value })}
								placeholder="输入密码以加密文章"
							/>
						</div>
					)}
				</div>
			)}

			<div>
				<div className="adm-md-bar">
					<div className="adm-md-tools">
						<button type="button" className="adm-md-tool" onClick={() => insertSnippet('## ', '', '小节标题')}>
							H2
						</button>
						<button type="button" className="adm-md-tool" onClick={() => insertSnippet('### ', '', '子标题')}>
							H3
						</button>
						<button type="button" className="adm-md-tool" onClick={() => insertSnippet('**', '**', '加粗文本')}>
							B
						</button>
						<button type="button" className="adm-md-tool" onClick={() => insertSnippet('*', '*', '斜体文本')}>
							I
						</button>
						<button type="button" className="adm-md-tool" onClick={() => insertSnippet('`', '`', 'code')}>
							行内代码
						</button>
						<button
							type="button"
							className="adm-md-tool"
							onClick={() => insertSnippet('\n```go\n', '\n```\n', '// code')}
						>
							代码块
						</button>
						<button
							type="button"
							className="adm-md-tool"
							onClick={() => insertSnippet('\n:::tip[提示]\n', '\n:::\n', '提示内容')}
						>
							提示块
						</button>
						<button type="button" className="adm-md-tool" onClick={() => insertSnippet('[', '](https://)', '链接文字')}>
							链接
						</button>
						<button type="button" className="adm-md-tool" onClick={() => insertSnippet('![', '](https://)', '图片描述')}>
							图片链接
						</button>
						<button
							type="button"
							className="adm-md-tool"
							disabled={uploading}
							onClick={() => fileInputRef.current?.click()}
							style={{ color: 'var(--accent)' }}
						>
							{uploading ? '上传中…' : '↑ 上传图片'}
						</button>
						<input
							ref={fileInputRef}
							type="file"
							accept="image/*"
							multiple
							hidden
							onChange={(e) => {
								if (e.target.files) handleUploadFiles(e.target.files);
								e.target.value = '';
							}}
						/>
					</div>

					<div className="adm-pills">
						{(
							[
								['edit', '编辑'],
								['split', '分屏'],
								['preview', '预览'],
							] as const
						).map(([m, label]) => (
							<button
								key={m}
								type="button"
								className={`adm-pill${viewMode === m ? ' is-active' : ''}`}
								onClick={() => setViewMode(m)}
							>
								{label}
							</button>
						))}
					</div>
				</div>

				<div className={`adm-md-panes${viewMode === 'split' ? ' is-split' : ''}`}>
					{viewMode !== 'preview' && (
						<textarea
							ref={textareaRef}
							className="adm-md-textarea"
							value={form.content}
							onChange={(e) => onChange({ ...form, content: e.target.value })}
							onPaste={(e) => {
								const items = e.clipboardData?.files;
								if (items && items.length > 0 && Array.from(items).some((f) => f.type.startsWith('image/'))) {
									e.preventDefault();
									handleUploadFiles(items);
								}
							}}
							onDragOver={(e) => {
								if (e.dataTransfer.types.includes('Files')) e.preventDefault();
							}}
							onDrop={(e) => {
								if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
									e.preventDefault();
									handleUploadFiles(e.dataTransfer.files);
								}
							}}
							placeholder="开始使用 Markdown 写作… 支持直接粘贴或拖拽图片上传到 Cloudflare R2。"
						/>
					)}
					{viewMode !== 'edit' && (
						<div
							className="adm-md-preview prose"
							dangerouslySetInnerHTML={{
								__html: rendered.html || '<p style="color:var(--ink-faint)">预览区域…</p>',
							}}
						/>
					)}
				</div>

				<div className="adm-editor-foot">
					<span>
						约 {words} 字 · 预计阅读 {minutes} 分钟
					</span>
					<span>支持 Aster 提示块与 ANSI 代码块语法</span>
				</div>
			</div>
		</div>
	);
}
