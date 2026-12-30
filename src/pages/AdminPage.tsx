import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/admin.css';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { useSite } from '../context/SiteContext';
import {
	api,
	getAdminToken,
	setAdminToken,
	type Device,
	type FriendGroup,
	type Game,
	type MediaObject,
	type Movie,
	type Overview,
	type PasskeyItem,
	type Post,
	type SiteConfig,
	type SocialLink,
	type TravelRoute,
} from '../utils/api';
import { renderAnsiToHtml } from '../utils/ansi';
import { formatDateYMD, formatDateTimeLocalCST } from '../utils/date';
import { renderMarkdown } from '../utils/markdown';
import { travelModes } from '../utils/travel';
import { isWebAuthnSupported, loginWithPasskey, registerPasskey } from '../utils/webauthn';
import { CapWidget } from '../components/CapWidget';
import { Pagination } from '../components/Pagination';
import { PostEditor, type PostFormState } from './admin/PostEditor';

type Section =
	| 'overview'
	| 'posts'
	| 'media'
	| 'friends'
	| 'movies'
	| 'games'
	| 'travel'
	| 'about'
	| 'devices'
	| 'socials'
	| 'settings';
type PostFilter = 'all' | 'published' | 'draft' | 'pinned' | 'encrypted';

function createEmptyPost(): PostFormState {
	return {
		id: 0,
		title: '',
		permalink: '',
		description: '',
		content: '',
		category: '随笔',
		tags: '',
		published_at: formatDateTimeLocalCST(new Date()),
		draft: false,
		pin: 0,
		ai: false,
		ai_note: '',
		password: '',
		changePassword: false,
	};
}

export function AdminPage() {
	const { siteConfig, socials: ctxSocials, refreshSite } = useSite();
	const [authed, setAuthed] = useState(false);
	const [checking, setChecking] = useState(true);
	const [username, setUsername] = useState('admin');
	const [password, setPassword] = useState('');
	const [capToken, setCapToken] = useState('');
	const [capResetKey, setCapResetKey] = useState(0);
	const [loginError, setLoginError] = useState('');
	const [passkeyAvailable, setPasskeyAvailable] = useState(false);
	const [pendingTotpToken, setPendingTotpToken] = useState('');
	const [loginTotpCode, setLoginTotpCode] = useState('');
	const [passkeyBusy, setPasskeyBusy] = useState(false);
	const [theme, setTheme] = useState<'light' | 'dark'>(() =>
		document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
	);

	const location = useLocation();
	const navigate = useNavigate();

	// Derive active section & post editor route from URL (/admin, /admin/posts, /admin/posts/new, /admin/posts/:id, /admin/media, ...)
	const adminSubPath = location.pathname.replace(/^\/admin\/?/, '').replace(/\/$/, '');
	const pathParts = adminSubPath ? adminSubPath.split('/') : [];
	const validSections: Section[] = [
		'overview',
		'posts',
		'media',
		'friends',
		'movies',
		'games',
		'travel',
		'about',
		'devices',
		'socials',
		'settings',
	];
	const section: Section = validSections.includes(pathParts[0] as Section)
		? (pathParts[0] as Section)
		: 'overview';
	const postSub = section === 'posts' ? pathParts[1] || '' : '';

	const goSection = (sec: Section) => {
		navigate(sec === 'overview' ? '/admin' : `/admin/${sec}`);
	};

	const [toast, setToast] = useState('');

	// Core data
	const [overview, setOverview] = useState<Overview | null>(null);
	const [posts, setPosts] = useState<Post[]>([]);
	const [friendGroups, setFriendGroups] = useState<FriendGroup[]>([]);
	const [movies, setMovies] = useState<Movie[]>([]);
	const [games, setGames] = useState<Game[]>([]);
	const [routes, setRoutes] = useState<TravelRoute[]>([]);
	const [aboutForm, setAboutForm] = useState({ title: '关于', description: '', content: '' });
	const [r2Configured, setR2Configured] = useState(false);
	const [mediaItems, setMediaItems] = useState<MediaObject[]>([]);
	const [mediaFolder, setMediaFolder] = useState('posts');
	const [mediaFilter, setMediaFilter] = useState('all');
	const [mediaQuery, setMediaQuery] = useState('');
	const [mediaPage, setMediaPage] = useState(1);
	const [uploadingMedia, setUploadingMedia] = useState(false);

	// Settings, Socials, Devices, Admin Auth
	const [siteForm, setSiteForm] = useState<SiteConfig>(siteConfig);
	const [socialsForm, setSocialsForm] = useState<SocialLink[]>(ctxSocials);
	const [devices, setDevices] = useState<Device[]>([]);
	const [showAddDevice, setShowAddDevice] = useState(false);
	const [deviceForm, setDeviceForm] = useState({ id: 0, title: '', note: '', ansi: '', sort_order: 0 });
	const [authInfo, setAuthInfo] = useState({
		username: '',
		effective_username: 'admin',
		has_custom_password: false,
	});
	const [authForm, setAuthForm] = useState({ username: '', password: '' });
	// TOTP & Passkey management state
	const [totpEnabled, setTotpEnabled] = useState(false);
	const [totpSetup, setTotpSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
	const [totpVerifyCode, setTotpVerifyCode] = useState('');
	const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
	const [newPasskeyName, setNewPasskeyName] = useState('');
	const [capForm, setCapForm] = useState({ count: 32, salt_size: 32, difficulty: 4 });
	const [kestrelUrl, setKestrelUrl] = useState('https://kestrel.crzliang.cn/v1/track');
	const [kestrelSiteId, setKestrelSiteId] = useState('blog');
	const [kestrelSyncing, setKestrelSyncing] = useState(false);
	const [kestrelProgress, setKestrelProgress] = useState('');

	// Posts UI state
	const [editingPost, setEditingPost] = useState<PostFormState | null>(null);
	const [savingPost, setSavingPost] = useState(false);
	const [postFilter, setPostFilter] = useState<PostFilter>('all');
	const [postQuery, setPostQuery] = useState('');

	// Collapsible "add new" panels for collection sections
	const [showAddFriend, setShowAddFriend] = useState(false);
	const [showAddGroup, setShowAddGroup] = useState(false);
	const [showAddMovie, setShowAddMovie] = useState(false);
	const [showAddGame, setShowAddGame] = useState(false);
	const [showAddTravel, setShowAddTravel] = useState(false);

	// Collection forms (id = 0 means create, id > 0 means edit)
	const [groupForm, setGroupForm] = useState({ id: 0, name: '', description: '', sort_order: 0 });
	const [friendForm, setFriendForm] = useState({
		id: 0,
		group_id: 0,
		nickname: '',
		url: '',
		avatar: '',
		description: '',
		sort_order: 0,
	});
	const [movieForm, setMovieForm] = useState({
		id: 0,
		slug: '',
		title: '',
		original_title: '',
		year: new Date().getFullYear(),
		watched_date: '',
		rating: 8.0,
		rating_source: '豆瓣',
		poster: '',
		genres: '剧情',
		director: '',
		country: '',
		status: 'watched' as 'watched' | 'rewatched' | 'watchlist',
		review: '',
	});
	const [gameForm, setGameForm] = useState({
		id: 0,
		year: new Date().getFullYear(),
		platform: 'Steam',
		title: '',
		image: '',
		note: '',
		sort_order: 0,
	});
	const [travelForm, setTravelForm] = useState({
		id: 0,
		year: new Date().getFullYear(),
		mode: 'crh',
		from_city: '',
		to_city: '',
		dates: '',
		note: '',
		curve: 0,
	});

	const loadedRef = useRef<Set<string>>(new Set());
	const loadSeqRef = useRef(0);
	const [sectionLoading, setSectionLoading] = useState(false);
	const [counts, setCounts] = useState<{
		posts?: number;
		media?: number;
		movies?: number;
		games?: number;
		travel?: number;
		friends?: number;
		devices?: number;
		socials?: number;
	}>({});

	useEffect(() => {
		document.title = `后台管理 · ${siteConfig.name}`;
		const token = getAdminToken();
		if (!token) {
			api
				.authMethods()
				.then((m) => setPasskeyAvailable(Boolean(m.passkey_enabled)))
				.catch(() => {});
			setChecking(false);
			return;
		}
		api
			.adminMe()
			.then(() => setAuthed(true))
			.catch(() => {
				setAdminToken(null);
				api
					.authMethods()
					.then((m) => setPasskeyAvailable(Boolean(m.passkey_enabled)))
					.catch(() => {});
			})
			.finally(() => setChecking(false));
	}, [siteConfig.name]);

	const loadSection = useCallback(async (sec: Section) => {
		const seq = ++loadSeqRef.current;
		const cacheKey = sec === 'settings' || sec === 'socials' ? 'settings' : sec;

		setSectionLoading(true);
		try {
			if (sec === 'overview') {
				const [ov, ps] = await Promise.all([api.overview(true), api.adminPosts()]);
				if (loadSeqRef.current !== seq) return;
				setOverview(ov);
				setPosts(ps.items || []);
				loadedRef.current.add('overview');
				loadedRef.current.add('posts');
			} else if (sec === 'posts') {
				const ps = await api.adminPosts();
				if (loadSeqRef.current !== seq) return;
				setPosts(ps.items || []);
				loadedRef.current.add('posts');
			} else if (sec === 'media') {
				const md = await api.adminListMedia();
				if (loadSeqRef.current !== seq) return;
				setR2Configured(Boolean(md.configured));
				setMediaItems(md.items || []);
				loadedRef.current.add('media');
			} else if (sec === 'movies') {
				const mv = await api.movies(true);
				if (loadSeqRef.current !== seq) return;
				setMovies(mv.items || []);
				loadedRef.current.add('movies');
			} else if (sec === 'games') {
				const gm = await api.games(true);
				if (loadSeqRef.current !== seq) return;
				setGames(gm.items || []);
				loadedRef.current.add('games');
			} else if (sec === 'travel') {
				const tr = await api.travel(true);
				if (loadSeqRef.current !== seq) return;
				setRoutes(tr.routes || []);
				loadedRef.current.add('travel');
			} else if (sec === 'friends') {
				const fr = await api.friends(true);
				if (loadSeqRef.current !== seq) return;
				const groups = fr.groups || [];
				setFriendGroups(groups);
				if (groups.length > 0) {
					setFriendForm((f) => (f.group_id ? f : { ...f, group_id: groups[0].id }));
				}
				loadedRef.current.add('friends');
			} else if (sec === 'about') {
				const ab = await api.page('about', true).catch(() => ({
					slug: 'about',
					title: '关于',
					description: '',
					content: '',
				}));
				if (loadSeqRef.current !== seq) return;
				setAboutForm({ title: ab.title, description: ab.description, content: ab.content });
				loadedRef.current.add('about');
			} else if (sec === 'devices') {
				const dv = await api.devices(true);
				if (loadSeqRef.current !== seq) return;
				setDevices(dv.items || []);
				loadedRef.current.add('devices');
			} else if (sec === 'settings' || sec === 'socials') {
				const all = await api.adminAllSettings();
				if (loadSeqRef.current !== seq) return;
				if (all.site) setSiteForm(all.site);
				if (Array.isArray(all.socials)) setSocialsForm(all.socials);
				if (all.auth) {
					setAuthInfo(all.auth);
					setAuthForm({ username: all.auth.username || '', password: '' });
				}
				setTotpEnabled(Boolean(all.totp?.enabled));
				setPasskeys(all.passkeys || []);
				setPasskeyAvailable((all.passkeys || []).length > 0);
				if (all.cap) setCapForm(all.cap);
				loadedRef.current.add(cacheKey);
				// Also ensure posts are loaded if user clicks Kestrel sync on settings page
				if (!loadedRef.current.has('posts')) {
					api.adminPosts()
						.then((ps) => {
							setPosts(ps.items || []);
							loadedRef.current.add('posts');
						})
						.catch(() => {});
				}
			}
		} catch (e: any) {
			if (loadSeqRef.current === seq) {
				notify(`加载数据失败: ${e.message}`);
			}
		} finally {
			if (loadSeqRef.current === seq) {
				setSectionLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		if (!authed) return;
		loadSection(section);
	}, [authed, section, loadSection]);

	useEffect(() => {
		if (!authed) return;
		api.adminCounts().then(setCounts).catch(() => {});
	}, [authed]);

	// Sync URL /admin/posts/new and /admin/posts/:id with PostEditor state
	useEffect(() => {
		if (!authed || section !== 'posts') {
			setEditingPost(null);
			return;
		}
		if (!postSub) {
			setEditingPost(null);
			return;
		}
		if (postSub === 'new') {
			setEditingPost((prev) => (prev && prev.id === 0 ? prev : createEmptyPost()));
			return;
		}
		const id = Number(postSub);
		if (Number.isInteger(id) && id > 0) {
			let cancelled = false;
			api
				.adminGetPost(id)
				.then((p) => {
					if (cancelled) return;
					setEditingPost({
						id: p.id,
						title: p.title,
						permalink: p.permalink,
						description: p.description,
						content: p.content || '',
						category: p.category,
						tags: (p.tags || []).join(', '),
						published_at: formatDateTimeLocalCST(p.published_at),
						draft: p.draft,
						pin: p.pin,
						ai: p.ai,
						ai_note: p.ai_note || '',
						password: '',
						changePassword: false,
					});
				})
				.catch((e: any) => {
					if (cancelled) return;
					notify(`读取文章失败: ${e.message}`);
					navigate('/admin/posts', { replace: true });
				});
			return () => {
				cancelled = true;
			};
		}
	}, [authed, section, postSub]);

	const notify = (text: string) => {
		setToast(text);
		window.setTimeout(() => setToast(''), 3000);
	};

	const toggleTheme = () => {
		const next = theme === 'dark' ? 'light' : 'dark';
		setTheme(next);
		document.documentElement.setAttribute('data-theme', next);
		try {
			localStorage.setItem('aster-theme', next);
		} catch {}
	};

	const refreshAll = async () => {
		await loadSection(section);
		api.adminCounts().then(setCounts).catch(() => {});
	};

	const uploadMediaFiles = async (files: FileList | File[], folder = mediaFolder, onDone?: (url: string) => void) => {
		const list = Array.from(files).filter((f) => f.size > 0);
		if (!list.length) return;
		setUploadingMedia(true);
		try {
			let lastUrl = '';
			for (const file of list) {
				const res = await api.adminUpload(file, folder);
				lastUrl = res.url;
			}
			if (onDone && lastUrl) onDone(lastUrl);
			notify(`已上传 ${list.length} 个文件到 R2`);
			const md = await api.adminListMedia().catch(() => ({ configured: r2Configured, items: mediaItems }));
			setR2Configured(Boolean(md.configured));
			setMediaItems(md.items || []);
		} catch (e: any) {
			notify(`上传失败: ${e.message}`);
		} finally {
			setUploadingMedia(false);
		}
	};

	const handleLogin = async (e: React.FormEvent) => {
		e.preventDefault();
		setLoginError('');
		if (!capToken) {
			setLoginError('请先完成人机验证');
			return;
		}
		try {
			const res = await api.adminLogin(username, password, capToken);
			if (res.requires_totp && res.pending_token) {
				setPendingTotpToken(res.pending_token);
				setLoginTotpCode('');
				setPassword('');
				setCapToken('');
				return;
			}
			if (res.token) {
				setAdminToken(res.token);
				setAuthed(true);
				setPassword('');
				setCapToken('');
			}
		} catch (e: any) {
			setLoginError(e.message || '用户名或密码错误');
			setCapToken('');
			setCapResetKey((k) => k + 1);
		}
	};

	const handleVerifyLoginTOTP = async (e: React.FormEvent) => {
		e.preventDefault();
		setLoginError('');
		try {
			const res = await api.adminLoginTOTP(pendingTotpToken, loginTotpCode);
			setAdminToken(res.token);
			setAuthed(true);
			setPendingTotpToken('');
			setLoginTotpCode('');
		} catch (e: any) {
			setLoginError(e.message || '动态验证码错误');
		}
	};

	const handlePasskeyLogin = async () => {
		setLoginError('');
		setPasskeyBusy(true);
		try {
			const res = await loginWithPasskey();
			setAdminToken(res.token);
			setAuthed(true);
		} catch (e: any) {
			setLoginError(e.message || '通行密钥登录失败');
		} finally {
			setPasskeyBusy(false);
		}
	};

	const handleLogout = () => {
		setAdminToken(null);
		loadedRef.current.clear();
		setAuthed(false);
		setEditingPost(null);
	};

	const openEditPost = (id: number) => {
		navigate(`/admin/posts/${id}`);
		window.scrollTo({ top: 0, behavior: 'smooth' });
	};

	const handleSavePost = async (asDraft?: boolean) => {
		if (!editingPost) return;
		setSavingPost(true);
		const tags = editingPost.tags
			.split(/[,，]/)
			.map((s) => s.trim())
			.filter(Boolean);
		const payload: any = {
			title: editingPost.title.trim(),
			permalink: editingPost.permalink.trim(),
			description: editingPost.description,
			content: editingPost.content,
			category: editingPost.category.trim() || '未分类',
			tags,
			published_at: editingPost.published_at,
			draft: asDraft !== undefined ? asDraft : editingPost.draft,
			pin: Number(editingPost.pin) || 0,
			ai: editingPost.ai,
			ai_note: editingPost.ai_note,
		};
		if (editingPost.id === 0) {
			if (editingPost.password.trim()) payload.password = editingPost.password.trim();
		} else if (editingPost.changePassword) {
			payload.password = editingPost.password.trim();
		}

		try {
			if (editingPost.id === 0) {
				const created = await api.adminCreatePost(payload);
				notify(payload.draft ? '草稿已保存' : `已发布：${created.permalink}`);
			} else {
				await api.adminUpdatePost(editingPost.id, payload);
				notify('文章已更新');
			}
			setEditingPost(null);
			navigate('/admin/posts');
			await refreshAll();
		} catch (e: any) {
			notify(`保存失败: ${e.message}`);
		} finally {
			setSavingPost(false);
		}
	};

	const handleDeletePost = async (post: Post) => {
		if (!window.confirm(`确定永久删除「${post.title}」？`)) return;
		try {
			await api.adminDeletePost(post.id);
			notify('文章已删除');
			await refreshAll();
		} catch (e: any) {
			notify(`删除失败: ${e.message}`);
		}
	};

	const filteredPosts = useMemo(() => {
		const q = postQuery.trim().toLowerCase();
		return posts.filter((p) => {
			if (postFilter === 'published' && p.draft) return false;
			if (postFilter === 'draft' && !p.draft) return false;
			if (postFilter === 'pinned' && p.pin <= 0) return false;
			if (postFilter === 'encrypted' && !p.encrypted) return false;
			if (!q) return true;
			return (
				p.title.toLowerCase().includes(q) ||
				p.category.toLowerCase().includes(q) ||
				p.permalink.toLowerCase().includes(q) ||
				(p.tags || []).some((t) => t.toLowerCase().includes(q))
			);
		});
	}, [posts, postFilter, postQuery]);

	const draftCount = posts.filter((p) => p.draft).length;
	const encryptedCount = posts.filter((p) => p.encrypted).length;
	const totalFriends = friendGroups.reduce((s, g) => s + (g.links?.length || 0), 0);
	const aboutRendered = useMemo(() => renderMarkdown(aboutForm.content), [aboutForm.content]);

	const MEDIA_PAGE_SIZE = 24;
	const filteredMedia = useMemo(() => {
		const q = mediaQuery.trim().toLowerCase();
		return mediaItems.filter((item) => {
			if (mediaFilter !== 'all' && !item.key.startsWith(`${mediaFilter}/`)) return false;
			if (q && !item.key.toLowerCase().includes(q)) return false;
			return true;
		});
	}, [mediaItems, mediaFilter, mediaQuery]);
	const mediaTotalPages = Math.max(1, Math.ceil(filteredMedia.length / MEDIA_PAGE_SIZE));
	const safeMediaPage = Math.min(mediaPage, mediaTotalPages);
	const pagedMedia = useMemo(
		() => filteredMedia.slice((safeMediaPage - 1) * MEDIA_PAGE_SIZE, safeMediaPage * MEDIA_PAGE_SIZE),
		[filteredMedia, safeMediaPage],
	);

	const topPosts = useMemo(
		() => [...posts].filter((p) => !p.draft).sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 10),
		[posts],
	);
	const maxPostViews = Math.max(1, topPosts[0]?.views || 0);

	const categoryStats = useMemo(() => {
		const map = new Map<string, { name: string; count: number; views: number }>();
		for (const p of posts) {
			if (p.draft) continue;
			const name = p.category || '未分类';
			const cur = map.get(name) ?? { name, count: 0, views: 0 };
			cur.count += 1;
			cur.views += p.views || 0;
			map.set(name, cur);
		}
		return [...map.values()].sort((a, b) => b.views - a.views || b.count - a.count).slice(0, 8);
	}, [posts]);
	const maxCatCount = Math.max(1, ...categoryStats.map((c) => c.count));

	if (checking) {
		return (
			<div className="adm-login-wrap">
				<p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', color: 'var(--ink-soft)' }}>
					正在验证会话…
				</p>
			</div>
		);
	}

	if (!authed) {
		return (
			<div className="adm-login-wrap">
				<div className="adm-login-card">
					<p className="adm-login-eyebrow">{siteConfig.name} · STUDIO</p>
					<h1>{pendingTotpToken ? '两步验证 (TOTP)' : '管理后台'}</h1>
					<p className="adm-login-sub">
						{pendingTotpToken
							? '请输入身份验证器（Authenticator / 1Password）中的 6 位动态验证码。'
							: '登录后可撰写文章、管理合集与编辑站点页面。'}
					</p>

					{pendingTotpToken ? (
						<form className="admin-form" onSubmit={handleVerifyLoginTOTP}>
							<div className="admin-field">
								<label htmlFor="adm-totp">6 位动态验证码</label>
								<input
									id="adm-totp"
									inputMode="numeric"
									maxLength={6}
									value={loginTotpCode}
									onChange={(e) => setLoginTotpCode(e.target.value.replace(/\D/g, ''))}
									placeholder="000000"
									autoComplete="one-time-code"
									autoFocus
									required
									style={{ fontFamily: 'var(--font-mono)', fontSize: '1.25rem', letterSpacing: '0.25em', textAlign: 'center' }}
								/>
							</div>
							{loginError && (
								<p className="lock-error" role="alert" style={{ margin: 0 }}>
									{loginError}
								</p>
							)}
							<button type="submit" className="ui-btn btn-primary" disabled={loginTotpCode.length !== 6}>
								验证并登录
							</button>
							<button
								type="button"
								className="ui-btn"
								onClick={() => {
									setPendingTotpToken('');
									setLoginError('');
									setCapResetKey((k) => k + 1);
								}}
							>
								返回密码登录
							</button>
						</form>
					) : (
						<>
							<form className="admin-form" onSubmit={handleLogin}>
								<div className="admin-field">
									<label htmlFor="adm-user">用户名</label>
									<input
										id="adm-user"
										value={username}
										onChange={(e) => setUsername(e.target.value)}
										autoComplete="username"
										required
									/>
								</div>
								<div className="admin-field">
									<label htmlFor="adm-pass">密码</label>
									<input
										id="adm-pass"
										type="password"
										value={password}
										onChange={(e) => setPassword(e.target.value)}
										autoComplete="current-password"
										autoFocus
										required
									/>
								</div>
								<CapWidget
									resetKey={capResetKey}
									onSolve={(tok) => {
										setCapToken(tok);
										setLoginError('');
									}}
									onReset={() => setCapToken('')}
									onError={(m) => {
										setCapToken('');
										setLoginError(m);
									}}
								/>
								{loginError && (
									<p className="lock-error" role="alert" style={{ margin: 0 }}>
										{loginError}
									</p>
								)}
								<button type="submit" className="ui-btn btn-primary" style={{ marginTop: '0.25rem' }} disabled={!capToken}>
									进入后台
								</button>
							</form>

							{passkeyAvailable && isWebAuthnSupported() && (
								<div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--line)' }}>
									<button
										type="button"
										className="ui-btn"
										style={{ width: '100%' }}
										disabled={passkeyBusy}
										onClick={handlePasskeyLogin}
									>
										{passkeyBusy ? '等待验证…' : '通行密钥登录'}
									</button>
								</div>
							)}
						</>
					)}

					<p style={{ marginTop: '1.25rem', marginBottom: 0, textAlign: 'center' }}>
						<Link to="/" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem', color: 'var(--ink-soft)' }}>
							← 返回博客首页
						</Link>
					</p>
				</div>
			</div>
		);
	}

	return (
		<div className="adm-shell">
			<header className="adm-topbar">
				<div className="adm-topbar-left">
					<Link to="/" className="adm-brand">
						{siteConfig.name}
					</Link>
					<span className="adm-brand-tag">Studio</span>
				</div>
				<div className="adm-topbar-right">
					<button
						type="button"
						className="ui-btn btn-primary adm-topbar-new"
						onClick={() => navigate('/admin/posts/new')}
					>
						+ 写文章
					</button>
					<Link to="/" className="adm-act-btn adm-topbar-home">
						前台 ↗
					</Link>
					<button
						type="button"
						className="icon-btn"
						onClick={toggleTheme}
						title={theme === 'dark' ? '浅色模式' : '深色模式'}
						aria-label="切换主题"
					>
						{theme === 'dark' ? (
							<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7">
								<circle cx="12" cy="12" r="4" />
								<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" strokeLinecap="round" />
							</svg>
						) : (
							<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7">
								<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" strokeLinecap="round" strokeLinejoin="round" />
							</svg>
						)}
					</button>
					<button type="button" className="adm-act-btn adm-topbar-logout" onClick={handleLogout}>
						退出
					</button>
				</div>
			</header>

			<div className="adm-body">
				<aside className="adm-sidebar" aria-label="后台导航">
					<div className="adm-nav-group-label">工作台</div>
					<button
						type="button"
						className={`adm-nav-item${section === 'overview' ? ' is-active' : ''}`}
						onClick={() => goSection('overview')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							概览
						</span>
					</button>
					<button
						type="button"
						className={`adm-nav-item${section === 'posts' ? ' is-active' : ''}`}
						onClick={() => goSection('posts')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							文章
						</span>
						<span className="adm-nav-count">
							{loadedRef.current.has('posts') ? posts.length : counts.posts ?? '—'}
						</span>
					</button>
					<button
						type="button"
						className={`adm-nav-item${section === 'media' ? ' is-active' : ''}`}
						onClick={() => goSection('media')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							媒体库
						</span>
						<span className="adm-nav-count">
							{loadedRef.current.has('media') ? mediaItems.length : counts.media ?? '—'}
						</span>
					</button>

					<div className="adm-nav-group-label">合集与页面</div>
					<button
						type="button"
						className={`adm-nav-item${section === 'movies' ? ' is-active' : ''}`}
						onClick={() => goSection('movies')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							观影
						</span>
						<span className="adm-nav-count">
							{loadedRef.current.has('movies') ? movies.length : counts.movies ?? '—'}
						</span>
					</button>
					<button
						type="button"
						className={`adm-nav-item${section === 'games' ? ' is-active' : ''}`}
						onClick={() => goSection('games')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							游戏
						</span>
						<span className="adm-nav-count">
							{loadedRef.current.has('games') ? games.length : counts.games ?? '—'}
						</span>
					</button>
					<button
						type="button"
						className={`adm-nav-item${section === 'travel' ? ' is-active' : ''}`}
						onClick={() => goSection('travel')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							出行
						</span>
						<span className="adm-nav-count">
							{loadedRef.current.has('travel') ? routes.length : counts.travel ?? '—'}
						</span>
					</button>
					<button
						type="button"
						className={`adm-nav-item${section === 'friends' ? ' is-active' : ''}`}
						onClick={() => goSection('friends')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							友链
						</span>
						<span className="adm-nav-count">
							{loadedRef.current.has('friends') ? totalFriends : counts.friends ?? '—'}
						</span>
					</button>
					<button
						type="button"
						className={`adm-nav-item${section === 'about' ? ' is-active' : ''}`}
						onClick={() => goSection('about')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							关于页
						</span>
					</button>

					<div className="adm-nav-group-label">系统配置</div>
					<button
						type="button"
						className={`adm-nav-item${section === 'devices' ? ' is-active' : ''}`}
						onClick={() => goSection('devices')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							设备管理
						</span>
						<span className="adm-nav-count">
							{loadedRef.current.has('devices') ? devices.length : counts.devices ?? '—'}
						</span>
					</button>
					<button
						type="button"
						className={`adm-nav-item${section === 'socials' ? ' is-active' : ''}`}
						onClick={() => goSection('socials')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							联系方式
						</span>
						<span className="adm-nav-count">
							{loadedRef.current.has('settings')
								? socialsForm.filter((s) => s.href.trim()).length
								: counts.socials ?? '—'}
						</span>
					</button>
					<button
						type="button"
						className={`adm-nav-item${section === 'settings' ? ' is-active' : ''}`}
						onClick={() => goSection('settings')}
					>
						<span className="adm-nav-left">
							<span className="adm-nav-dot" />
							站点配置
						</span>
					</button>
				</aside>

				<main className="adm-main">
					{/* 1. OVERVIEW */}
					{section === 'overview' && (
						<div>
							<div className="adm-head">
								<div>
									<h1>概览</h1>
									<p className="adm-head-sub">
										EdgeOne Makers PostgreSQL 实时连接 · 最近更新 {overview?.latest_date || '—'}
									</p>
								</div>
								<div className="adm-head-actions">
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={() => navigate('/admin/posts/new')}
									>
										+ 撰写新文章
									</button>
								</div>
							</div>

							<div className="adm-kpi-grid">
								<div className="adm-kpi">
									<div className="adm-kpi-label">文章总数</div>
									<div className="adm-kpi-value">{posts.length}</div>
									<div className="adm-kpi-sub">
										草稿 {draftCount} · 加密 {encryptedCount}
									</div>
								</div>
								<div className="adm-kpi">
									<div className="adm-kpi-label">全站浏览 (PV)</div>
									<div className="adm-kpi-value">{overview?.site_pv ?? 0}</div>
									<div className="adm-kpi-sub">独立访客 UV {overview?.site_uv ?? 0}</div>
								</div>
								<div className="adm-kpi">
									<div className="adm-kpi-label">分类 / 标签</div>
									<div className="adm-kpi-value">
										{overview?.categories ?? 0} / {overview?.tags ?? 0}
									</div>
									<div className="adm-kpi-sub">自动从已发布文章聚合</div>
								</div>
								<div className="adm-kpi">
									<div className="adm-kpi-label">文章总浏览</div>
									<div className="adm-kpi-value">{posts.reduce((s, p) => s + (p.views || 0), 0)}</div>
									<div className="adm-kpi-sub">
										{sectionLoading ? '正在刷新…' : `已发布 ${posts.length - draftCount} 篇累计`}
									</div>
								</div>
							</div>

							<div className="adm-ov-grid">
								<section className="adm-ov-card">
									<div className="adm-ov-card-head">
										<h2 className="adm-ov-card-title">文章访问量排行 Top 10</h2>
										<span className="adm-nav-count">
											总阅读 {posts.reduce((s, p) => s + (p.views || 0), 0)}
										</span>
									</div>
									{topPosts.length === 0 ? (
										<p style={{ color: 'var(--ink-soft)', fontSize: '0.84rem', margin: '1rem 0' }}>暂无已发布文章</p>
									) : (
										<ul className="adm-rank-list">
											{topPosts.map((p, idx) => (
												<li key={p.id} className="adm-rank-item">
													<div className="adm-rank-row">
														<div className="adm-rank-left">
															<span className={`adm-rank-num${idx < 3 ? ' is-top' : ''}`}>
																{String(idx + 1).padStart(2, '0')}
															</span>
															<span className="adm-rank-name" onClick={() => openEditPost(p.id)} title={p.title}>
																{p.title}
															</span>
														</div>
														<span className="adm-rank-val">{p.views} 次</span>
													</div>
													<div className="adm-rank-bar-track">
														<div
															className="adm-rank-bar-fill"
															style={{ width: `${Math.max(4, Math.round(((p.views || 0) / maxPostViews) * 100))}%` }}
														/>
													</div>
												</li>
											))}
										</ul>
									)}
								</section>

								<section className="adm-ov-card">
									<div className="adm-ov-card-head">
										<h2 className="adm-ov-card-title">分类热度统计</h2>
										<span className="adm-nav-count">{categoryStats.length} 个分类</span>
									</div>
									{categoryStats.length === 0 ? (
										<p style={{ color: 'var(--ink-soft)', fontSize: '0.84rem', margin: '1rem 0' }}>暂无分类数据</p>
									) : (
										<ul className="adm-rank-list">
											{categoryStats.map((c, idx) => (
												<li key={c.name} className="adm-rank-item">
													<div className="adm-rank-row">
														<div className="adm-rank-left">
															<span className={`adm-rank-num${idx < 3 ? ' is-top' : ''}`}>
																{String(idx + 1).padStart(2, '0')}
															</span>
															<span className="adm-rank-name" style={{ cursor: 'default' }}>
																{c.name}
															</span>
														</div>
														<span className="adm-rank-val">
															{c.count} 篇 · {c.views} 浏览
														</span>
													</div>
													<div className="adm-rank-bar-track">
														<div
															className="adm-rank-bar-fill"
															style={{ width: `${Math.max(6, Math.round((c.count / maxCatCount) * 100))}%` }}
														/>
													</div>
												</li>
											))}
										</ul>
									)}
								</section>
							</div>

							<div className="section-head">
								<h2 className="section-title">最近文章</h2>
								<button type="button" className="adm-act-btn" onClick={() => goSection('posts')}>
									查看全部 →
								</button>
							</div>
							<div className="adm-table-wrap" style={{ marginTop: '0.75rem' }}>
								<table className="adm-table">
									<thead>
										<tr>
											<th>标题</th>
											<th>分类</th>
											<th>状态</th>
											<th>日期</th>
											<th>浏览</th>
											<th>操作</th>
										</tr>
									</thead>
									<tbody>
										{posts.slice(0, 8).map((p) => (
											<tr key={p.id}>
												<td>
													<div className="adm-post-title-cell" onClick={() => openEditPost(p.id)}>
														{p.title}
													</div>
													<div className="adm-post-sub">{p.permalink}</div>
												</td>
												<td>{p.category}</td>
												<td>
													<span className="adm-badges">
														{p.draft ? (
															<span className="adm-badge is-draft">草稿</span>
														) : (
															<span className="adm-badge">公开</span>
														)}
														{p.pin > 0 && <span className="adm-badge is-accent">置顶</span>}
														{p.encrypted && <span className="adm-badge">加密</span>}
													</span>
												</td>
												<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: 'var(--ink-soft)' }}>
													{formatDateYMD(p.published_at)}
												</td>
												<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>{p.views}</td>
												<td>
													<div className="adm-row-actions">
														<button type="button" className="adm-act-btn" onClick={() => openEditPost(p.id)}>
															编辑
														</button>
														{!p.draft && (
															<Link to={p.permalink} target="_blank" className="adm-act-btn">
																查看
															</Link>
														)}
													</div>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</div>
					)}

					{/* 2. POSTS (LIST OR WRITING STUDIO) */}
					{section === 'posts' &&
						(editingPost ? (
							<PostEditor
								form={editingPost}
								saving={savingPost}
								onChange={setEditingPost}
								onSubmit={handleSavePost}
								onCancel={() => navigate('/admin/posts')}
								onNotify={notify}
							/>
						) : (
							<div>
								<div className="adm-head">
									<div>
										<h1>文章</h1>
										<p className="adm-head-sub">
											共 {posts.length} 篇 · 已发布 {posts.length - draftCount} · 草稿 {draftCount}
										</p>
									</div>
									<div className="adm-head-actions">
										<button
											type="button"
											className="ui-btn btn-primary"
											onClick={() => navigate('/admin/posts/new')}
										>
											+ 写文章
										</button>
									</div>
								</div>

								<div className="adm-toolbar">
									<div className="adm-pills">
										{(
											[
												['all', `全部 (${posts.length})`],
												['published', `已发布 (${posts.length - draftCount})`],
												['draft', `草稿 (${draftCount})`],
												['pinned', '置顶'],
												['encrypted', `加密 (${encryptedCount})`],
											] as [PostFilter, string][]
										).map(([key, label]) => (
											<button
												key={key}
												type="button"
												className={`adm-pill${postFilter === key ? ' is-active' : ''}`}
												onClick={() => setPostFilter(key)}
											>
												{label}
											</button>
										))}
									</div>
									<input
										type="search"
										className="adm-search"
										value={postQuery}
										onChange={(e) => setPostQuery(e.target.value)}
										placeholder="筛选标题、分类、标签或路径…"
									/>
								</div>

								<div className="adm-table-wrap">
									<table className="adm-table">
										<thead>
											<tr>
												<th>文章</th>
												<th>分类</th>
												<th>状态</th>
												<th>发布日期</th>
												<th>浏览</th>
												<th>操作</th>
											</tr>
										</thead>
										<tbody>
											{filteredPosts.length === 0 ? (
												<tr>
													<td colSpan={6} style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--ink-soft)' }}>
														没有符合条件的文章
													</td>
												</tr>
											) : (
												filteredPosts.map((p) => (
													<tr key={p.id}>
														<td>
															<div className="adm-post-title-cell" onClick={() => openEditPost(p.id)}>
																{p.title}
															</div>
															<div className="adm-post-sub">
																{p.permalink}
																{p.tags && p.tags.length > 0 ? ` · ${p.tags.map((t) => `#${t}`).join(' ')}` : ''}
															</div>
														</td>
														<td>{p.category}</td>
														<td>
															<span className="adm-badges">
																{p.draft ? (
																	<span className="adm-badge is-draft">草稿</span>
																) : (
																	<span className="adm-badge">公开</span>
																)}
																{p.pin > 0 && <span className="adm-badge is-accent">置顶 {p.pin}</span>}
																{p.encrypted && <span className="adm-badge">加密</span>}
																{p.ai && <span className="adm-badge">AI</span>}
															</span>
														</td>
														<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: 'var(--ink-soft)' }}>
															{formatDateYMD(p.published_at)}
														</td>
														<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>{p.views}</td>
														<td>
															<div className="adm-row-actions">
																<button type="button" className="adm-act-btn" onClick={() => openEditPost(p.id)}>
																	编辑
																</button>
																{!p.draft && (
																	<Link to={p.permalink} target="_blank" className="adm-act-btn">
																		查看
																	</Link>
																)}
																<button
																	type="button"
																	className="adm-act-btn is-danger"
																	onClick={() => handleDeletePost(p)}
																>
																	删除
																</button>
															</div>
														</td>
													</tr>
												))
											)}
										</tbody>
									</table>
								</div>
							</div>
						))}

					{/* 2.5 MEDIA LIBRARY (CLOUDFLARE R2) */}
					{section === 'media' && (
						<div>
							<div className="adm-head">
								<div>
									<h1>媒体库 (Cloudflare R2)</h1>
									<p className="adm-head-sub">
										{r2Configured
											? `R2 已连接 · 共 ${mediaItems.length} 个文件`
											: '尚未配置 R2 环境变量（R2_ACCOUNT_ID / R2_BUCKET / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_PUBLIC_URL）'}
									</p>
								</div>
								<div className="adm-head-actions">
									<select
										className="adm-select"
										value={mediaFolder}
										onChange={(e) => setMediaFolder(e.target.value)}
									>
										<option value="posts">目录: posts/</option>
										<option value="movies">目录: movies/</option>
										<option value="games">目录: games/</option>
										<option value="friends">目录: friends/</option>
										<option value="uploads">目录: uploads/</option>
									</select>
									<button type="button" className="ui-btn" onClick={refreshAll}>
										刷新
									</button>
								</div>
							</div>

							<label
								className="adm-dropzone"
								onDragOver={(e) => {
									if (e.dataTransfer.types.includes('Files')) e.preventDefault();
								}}
								onDrop={(e) => {
									if (e.dataTransfer.files?.length) {
										e.preventDefault();
										uploadMediaFiles(e.dataTransfer.files, mediaFolder);
									}
								}}
							>
								<strong style={{ fontSize: '0.92rem' }}>
									{uploadingMedia ? '正在上传到 Cloudflare R2…' : '点击选择或拖拽文件到此处上传'}
								</strong>
								<span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>
									单文件最大 15MB · 自动上传至 {mediaFolder}/YYYY/MM/ 目录
								</span>
								<input
									type="file"
									multiple
									hidden
									disabled={uploadingMedia}
									onChange={(e) => {
										if (e.target.files) uploadMediaFiles(e.target.files, mediaFolder);
										e.target.value = '';
									}}
								/>
							</label>

							<div className="adm-toolbar">
								<div className="adm-pills">
									{(
										[
											['all', `全部 (${mediaItems.length})`],
											['posts', 'posts'],
											['movies', 'movies'],
											['games', 'games'],
											['friends', 'friends'],
											['uploads', 'uploads'],
										] as const
									).map(([key, label]) => (
										<button
											key={key}
											type="button"
											className={`adm-pill${mediaFilter === key ? ' is-active' : ''}`}
											onClick={() => {
												setMediaFilter(key);
												setMediaPage(1);
											}}
										>
											{label}
										</button>
									))}
								</div>
								<input
									type="search"
									className="adm-search"
									value={mediaQuery}
									onChange={(e) => {
										setMediaQuery(e.target.value);
										setMediaPage(1);
									}}
									placeholder="按文件名或路径筛选…"
								/>
							</div>

							{filteredMedia.length === 0 ? (
								<p className="empty">
									{sectionLoading && !loadedRef.current.has('media')
										? '正在加载媒体库…'
										: r2Configured
											? '当前筛选下暂无文件'
											: '配置 R2 环境变量后即可在此管理文件'}
								</p>
							) : (
								<>
									<div className="adm-media-grid">
										{pagedMedia.map((item) => {
											const isImg = /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(item.key);
											return (
												<div key={item.key} className="adm-media-card">
													<a href={item.url} target="_blank" rel="noopener noreferrer" className="adm-media-thumb">
														{isImg ? (
															<img src={item.url} alt={item.key} loading="lazy" />
														) : (
															<span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: 'var(--ink-soft)' }}>
																FILE
															</span>
														)}
													</a>
													<div className="adm-media-info">
														<span className="adm-media-key" title={item.key}>
															{item.key}
														</span>
														<span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.66rem', color: 'var(--ink-faint)' }}>
															{(item.size / 1024).toFixed(1)} KB
														</span>
														<div className="adm-row-actions">
															<button
																type="button"
																className="adm-act-btn"
																onClick={() => {
																	navigator.clipboard?.writeText(item.url);
																	notify('已复制图片链接');
																}}
															>
																链接
															</button>
															<button
																type="button"
																className="adm-act-btn"
																onClick={() => {
																	navigator.clipboard?.writeText(`![](${item.url})`);
																	notify('已复制 Markdown');
																}}
															>
																MD
															</button>
															<button
																type="button"
																className="adm-act-btn is-danger"
																onClick={async () => {
																	if (!window.confirm(`确定从 R2 删除 ${item.key}？`)) return;
																	await api.adminDeleteMedia(item.key);
																	notify('已从 R2 删除');
																	refreshAll();
																}}
															>
																删
															</button>
														</div>
													</div>
												</div>
											);
										})}
									</div>
									<Pagination
										page={safeMediaPage}
										totalPages={mediaTotalPages}
										onChange={(next) => {
											setMediaPage(next);
											window.scrollTo({ top: 0, behavior: 'smooth' });
										}}
									/>
								</>
							)}
						</div>
					)}

					{/* 3. MOVIES */}
					{section === 'movies' && (
						<div>
							<div className="adm-head">
								<div>
									<h1>观影</h1>
									<p className="adm-head-sub">共 {movies.length} 部记录</p>
								</div>
								<div className="adm-head-actions">
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={() => {
											if (showAddMovie && movieForm.id === 0) {
												setShowAddMovie(false);
											} else {
												setMovieForm({
													id: 0,
													slug: '',
													title: '',
													original_title: '',
													year: new Date().getFullYear(),
													watched_date: '',
													rating: 8.0,
													rating_source: '豆瓣',
													poster: '',
													genres: '剧情',
													director: '',
													country: '',
													status: 'watched',
													review: '',
												});
												setShowAddMovie(true);
											}
										}}
									>
										{showAddMovie && movieForm.id === 0 ? '收起表单' : '+ 新增观影'}
									</button>
								</div>
							</div>

							{showAddMovie && (
								<div className="adm-panel">
									<div className="adm-panel-head">
										<h2 className="adm-panel-title">
											{movieForm.id ? `编辑观影 #${movieForm.id}` : '新增观影记录'}
										</h2>
										<button type="button" className="adm-act-btn" onClick={() => setShowAddMovie(false)}>
											取消
										</button>
									</div>
									<div className="admin-row">
										<div className="admin-field">
											<label>Slug（唯一标识）</label>
											<input
												value={movieForm.slug}
												onChange={(e) => setMovieForm({ ...movieForm, slug: e.target.value })}
												placeholder="interstellar"
											/>
										</div>
										<div className="admin-field">
											<label>片名</label>
											<input
												value={movieForm.title}
												onChange={(e) => setMovieForm({ ...movieForm, title: e.target.value })}
											/>
										</div>
										<div className="admin-field">
											<label>原名（可选）</label>
											<input
												value={movieForm.original_title}
												onChange={(e) => setMovieForm({ ...movieForm, original_title: e.target.value })}
											/>
										</div>
										<div className="admin-field">
											<label>年份</label>
											<input
												type="number"
												value={movieForm.year}
												onChange={(e) => setMovieForm({ ...movieForm, year: Number(e.target.value) })}
											/>
										</div>
										<div className="admin-field">
											<label>评分</label>
											<input
												type="number"
												step="0.1"
												value={movieForm.rating}
												onChange={(e) => setMovieForm({ ...movieForm, rating: Number(e.target.value) })}
											/>
										</div>
										<div className="admin-field">
											<label>观看日期</label>
											<input
												type="date"
												value={movieForm.watched_date}
												onChange={(e) => setMovieForm({ ...movieForm, watched_date: e.target.value })}
											/>
										</div>
										<div className="admin-field">
											<label>状态</label>
											<select
												value={movieForm.status}
												onChange={(e) =>
													setMovieForm({
														...movieForm,
														status: e.target.value as 'watched' | 'rewatched' | 'watchlist',
													})
												}
											>
												<option value="watched">已看</option>
												<option value="rewatched">重看</option>
												<option value="watchlist">想看</option>
											</select>
										</div>
										<div className="admin-field">
											<label>类型（逗号分隔）</label>
											<input
												value={movieForm.genres}
												onChange={(e) => setMovieForm({ ...movieForm, genres: e.target.value })}
											/>
										</div>
										<div className="admin-field">
											<label>导演</label>
											<input
												value={movieForm.director}
												onChange={(e) => setMovieForm({ ...movieForm, director: e.target.value })}
											/>
										</div>
										<div className="admin-field">
											<label>国家/地区</label>
											<input
												value={movieForm.country}
												onChange={(e) => setMovieForm({ ...movieForm, country: e.target.value })}
											/>
										</div>
										<div className="admin-field">
											<label>海报路径 / R2 链接</label>
											<div style={{ display: 'flex', gap: '0.4rem' }}>
												<input
													style={{ flex: 1 }}
													value={movieForm.poster}
													onChange={(e) => setMovieForm({ ...movieForm, poster: e.target.value })}
													placeholder="/movies/xxx.jpg 或上传到 R2"
												/>
												<label className="adm-act-btn" style={{ display: 'inline-flex', alignItems: 'center' }}>
													上传
													<input
														type="file"
														accept="image/*"
														hidden
														onChange={(e) => {
															if (e.target.files)
																uploadMediaFiles(e.target.files, 'movies', (url) =>
																	setMovieForm((f) => ({ ...f, poster: url })),
																);
															e.target.value = '';
														}}
													/>
												</label>
											</div>
										</div>
									</div>
									<div style={{ marginTop: '1rem', display: 'flex', gap: '0.5rem' }}>
										<button
											type="button"
											className="ui-btn btn-primary"
											onClick={async () => {
												if (!movieForm.slug || !movieForm.title) return;
												const payload = {
													slug: movieForm.slug.trim(),
													title: movieForm.title.trim(),
													original_title: movieForm.original_title,
													year: Number(movieForm.year),
													watched_date: movieForm.watched_date || null,
													rating: Number(movieForm.rating),
													rating_source: movieForm.rating_source || '豆瓣',
													poster: movieForm.poster,
													genres: movieForm.genres
														.split(/[,，]/)
														.map((s) => s.trim())
														.filter(Boolean),
													director: movieForm.director,
													country: movieForm.country,
													status: movieForm.status,
													tags: [],
													review: movieForm.review,
													draft: false,
												};
												if (movieForm.id) {
													await api.adminUpdateMovie(movieForm.id, payload);
													notify('观影记录已更新');
												} else {
													await api.adminCreateMovie(payload);
													notify('观影记录已添加');
												}
												setShowAddMovie(false);
												refreshAll();
											}}
										>
											{movieForm.id ? '保存修改' : '保存观影'}
										</button>
									</div>
								</div>
							)}

							<div className="adm-table-wrap">
								<table className="adm-table">
									<thead>
										<tr>
											<th>海报</th>
											<th>片名</th>
											<th>年份</th>
											<th>类型</th>
											<th>评分</th>
											<th>观看日期</th>
											<th>操作</th>
										</tr>
									</thead>
									<tbody>
										{movies.map((m) => (
											<tr key={m.id}>
												<td>
													{m.poster ? <img src={m.poster} alt="" className="adm-thumb" loading="lazy" /> : '—'}
												</td>
												<td>
													<strong>{m.title}</strong>
													{m.original_title && <div className="adm-post-sub">{m.original_title}</div>}
												</td>
												<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>{m.year}</td>
												<td>{(m.genres || []).join(' / ')}</td>
												<td>
													<span className="adm-badge is-accent">{Number(m.rating).toFixed(1)}</span>
												</td>
												<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: 'var(--ink-soft)' }}>
													{m.watched_date || '未记日期'}
												</td>
												<td>
													<div className="adm-row-actions">
														<button
															type="button"
															className="adm-act-btn"
															onClick={() => {
																setMovieForm({
																	id: m.id,
																	slug: m.slug,
																	title: m.title,
																	original_title: m.original_title || '',
																	year: m.year,
																	watched_date: m.watched_date || '',
																	rating: Number(m.rating),
																	rating_source: m.rating_source || '豆瓣',
																	poster: m.poster || '',
																	genres: (m.genres || []).join(', '),
																	director: m.director || '',
																	country: m.country || '',
																	status: m.status || 'watched',
																	review: m.review || '',
																});
																setShowAddMovie(true);
																window.scrollTo({ top: 0, behavior: 'smooth' });
															}}
														>
															编辑
														</button>
														<button
															type="button"
															className="adm-act-btn is-danger"
															onClick={async () => {
																if (!window.confirm(`删除「${m.title}」？`)) return;
																await api.adminDeleteMovie(m.id);
																notify('已删除');
																refreshAll();
															}}
														>
															删除
														</button>
													</div>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</div>
					)}

					{/* 4. GAMES */}
					{section === 'games' && (
						<div>
							<div className="adm-head">
								<div>
									<h1>游戏年度总结</h1>
									<p className="adm-head-sub">
										共 {games.length} 份总结 · 覆盖 {new Set(games.map((g) => g.year)).size} 个年份
									</p>
								</div>
								<div className="adm-head-actions">
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={() => {
											if (showAddGame && gameForm.id === 0) {
												setShowAddGame(false);
											} else {
												setGameForm({
													id: 0,
													year: new Date().getFullYear(),
													platform: 'Steam',
													title: '',
													image: '',
													note: '',
													sort_order: 0,
												});
												setShowAddGame(true);
											}
										}}
									>
										{showAddGame && gameForm.id === 0 ? '收起表单' : '+ 新增年度总结'}
									</button>
								</div>
							</div>

							{showAddGame && (
								<div className="adm-panel">
									<div className="adm-panel-head">
										<h2 className="adm-panel-title">
											{gameForm.id ? `编辑年度总结 #${gameForm.id}` : '新增游戏年度总结'}
										</h2>
										<button type="button" className="adm-act-btn" onClick={() => setShowAddGame(false)}>
											取消
										</button>
									</div>

									<div className="adm-pills" style={{ marginBottom: '0.85rem' }}>
										{['Steam', 'PlayStation', 'Nintendo Switch', 'Xbox', 'WeGame', 'Epic', '米游社', '其他'].map(
											(plat) => (
												<button
													key={plat}
													type="button"
													className={`adm-pill${gameForm.platform === plat ? ' is-active' : ''}`}
													onClick={() => setGameForm({ ...gameForm, platform: plat })}
												>
													{plat}
												</button>
											),
										)}
									</div>

									<div className="admin-row">
										<div className="admin-field">
											<label>年份</label>
											<input
												type="number"
												min={2000}
												max={2100}
												value={gameForm.year}
												onChange={(e) =>
													setGameForm({ ...gameForm, year: Number(e.target.value) || new Date().getFullYear() })
												}
											/>
										</div>
										<div className="admin-field">
											<label>平台（可自定义）</label>
											<input
												value={gameForm.platform}
												onChange={(e) => setGameForm({ ...gameForm, platform: e.target.value })}
												placeholder="Steam / PlayStation / Switch..."
											/>
										</div>
										<div className="admin-field">
											<label>标题（留空自动生成）</label>
											<input
												value={gameForm.title}
												onChange={(e) => setGameForm({ ...gameForm, title: e.target.value })}
												placeholder={`${gameForm.year} ${gameForm.platform || 'Steam'} 年度回顾`}
											/>
										</div>
										<div className="admin-field">
											<label>同年排序（越小越靠前）</label>
											<input
												type="number"
												value={gameForm.sort_order}
												onChange={(e) => setGameForm({ ...gameForm, sort_order: Number(e.target.value) || 0 })}
											/>
										</div>
									</div>

									<div className="admin-row" style={{ marginTop: '0.75rem' }}>
										<div className="admin-field" style={{ flex: 2 }}>
											<label>年度总结图片（上传到 R2 games/ 或填链接）</label>
											<div style={{ display: 'flex', gap: '0.4rem' }}>
												<input
													style={{ flex: 1 }}
													value={gameForm.image}
													onChange={(e) => setGameForm({ ...gameForm, image: e.target.value })}
													placeholder="/api/media/games/..."
												/>
												<label className="adm-act-btn" style={{ display: 'inline-flex', alignItems: 'center' }}>
													上传图片
													<input
														type="file"
														accept="image/*"
														hidden
														onChange={(e) => {
															if (e.target.files)
																uploadMediaFiles(e.target.files, 'games', (url) =>
																	setGameForm((f) => ({ ...f, image: url })),
																);
															e.target.value = '';
														}}
													/>
												</label>
											</div>
										</div>
										<div className="admin-field" style={{ flex: 2 }}>
											<label>简短备注（可选）</label>
											<input
												value={gameForm.note}
												onChange={(e) => setGameForm({ ...gameForm, note: e.target.value })}
												placeholder="例如：今年沉迷博德之门 3 和黑神话"
											/>
										</div>
									</div>

									{gameForm.image && (
										<div style={{ marginTop: '0.85rem' }}>
											<img
												src={gameForm.image}
												alt="预览"
												style={{
													maxHeight: '220px',
													maxWidth: '100%',
													borderRadius: 'var(--radius-sm)',
													border: '1px solid var(--line)',
													objectFit: 'contain',
												}}
											/>
										</div>
									)}

									<div style={{ marginTop: '1rem' }}>
										<button
											type="button"
											className="ui-btn btn-primary"
											onClick={async () => {
												if (!gameForm.image.trim()) {
													notify('请先上传或填写年度总结图片');
													return;
												}
												const payload = {
													year: Number(gameForm.year) || new Date().getFullYear(),
													platform: gameForm.platform.trim() || 'Steam',
													title: gameForm.title.trim(),
													image: gameForm.image.trim(),
													note: gameForm.note.trim(),
													sort_order: Number(gameForm.sort_order) || 0,
												};
												if (gameForm.id) {
													await api.adminUpdateGame(gameForm.id, payload);
													notify('年度总结已更新');
												} else {
													await api.adminCreateGame(payload);
													notify('年度总结已添加');
												}
												setShowAddGame(false);
												refreshAll();
											}}
										>
											{gameForm.id ? '保存修改' : '保存年度总结'}
										</button>
									</div>
								</div>
							)}

							<div className="adm-table-wrap">
								<table className="adm-table">
									<thead>
										<tr>
											<th>预览</th>
											<th>年份</th>
											<th>平台</th>
											<th>标题与备注</th>
											<th>操作</th>
										</tr>
									</thead>
									<tbody>
										{games.length === 0 ? (
											<tr>
												<td colSpan={5} style={{ textAlign: 'center', color: 'var(--ink-soft)', padding: '2rem' }}>
													暂无年度总结，点击右上角「+ 新增年度总结」上传 Steam 或其他平台的年度回顾图
												</td>
											</tr>
										) : (
											games.map((g) => (
												<tr key={g.id}>
													<td>
														<img src={g.image} alt="" className="adm-thumb" loading="lazy" />
													</td>
													<td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{g.year}</td>
													<td>
														<span className="adm-badge">{g.platform || 'Steam'}</span>
													</td>
													<td>
														<strong>{g.title || `${g.year} ${g.platform || 'Steam'} 年度总结`}</strong>
														{g.note && (
															<div style={{ fontSize: '0.78rem', color: 'var(--ink-soft)', marginTop: '0.15rem' }}>
																{g.note}
															</div>
														)}
													</td>
													<td>
														<div className="adm-row-actions">
															<button
																type="button"
																className="adm-act-btn"
																onClick={() => {
																	setGameForm({
																		id: g.id,
																		year: g.year || new Date().getFullYear(),
																		platform: g.platform || 'Steam',
																		title: g.title || '',
																		image: g.image || '',
																		note: g.note || '',
																		sort_order: g.sort_order || 0,
																	});
																	setShowAddGame(true);
																	window.scrollTo({ top: 0, behavior: 'smooth' });
																}}
															>
																编辑
															</button>
															<button
																type="button"
																className="adm-act-btn is-danger"
																onClick={async () => {
																	if (!window.confirm(`删除「${g.year} ${g.platform}」年度总结？`)) return;
																	await api.adminDeleteGame(g.id);
																	notify('已删除');
																	refreshAll();
																}}
															>
																删除
															</button>
														</div>
													</td>
												</tr>
											))
										)}
									</tbody>
								</table>
							</div>
						</div>
					)}

					{/* 5. TRAVEL */}
					{section === 'travel' && (
						<div>
							<div className="adm-head">
								<div>
									<h1>出行路线</h1>
									<p className="adm-head-sub">共 {routes.length} 条行程记录</p>
								</div>
								<div className="adm-head-actions">
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={() => {
											if (showAddTravel && travelForm.id === 0) {
												setShowAddTravel(false);
											} else {
												setTravelForm({
													id: 0,
													year: new Date().getFullYear(),
													mode: 'crh',
													from_city: '',
													to_city: '',
													dates: '',
													note: '',
													curve: 0,
												});
												setShowAddTravel(true);
											}
										}}
									>
										{showAddTravel && travelForm.id === 0 ? '收起表单' : '+ 新增路线'}
									</button>
								</div>
							</div>

							{showAddTravel && (
								<div className="adm-panel">
									<div className="adm-panel-head">
										<h2 className="adm-panel-title">
											{travelForm.id ? `编辑路线 #${travelForm.id}` : '新增出行路线'}
										</h2>
										<button type="button" className="adm-act-btn" onClick={() => setShowAddTravel(false)}>
											取消
										</button>
									</div>
									<div className="admin-row">
										<div className="admin-field">
											<label>年份</label>
											<input
												type="number"
												value={travelForm.year}
												onChange={(e) => setTravelForm({ ...travelForm, year: Number(e.target.value) })}
											/>
										</div>
										<div className="admin-field">
											<label>方式</label>
											<select
												value={travelForm.mode}
												onChange={(e) => setTravelForm({ ...travelForm, mode: e.target.value })}
											>
												<option value="crh">高铁</option>
												<option value="train">普速</option>
												<option value="flight">飞机</option>
												<option value="car">汽车</option>
												<option value="motorcycle">摩托</option>
											</select>
										</div>
										<div className="admin-field">
											<label>出发城市</label>
											<input
												value={travelForm.from_city}
												onChange={(e) => setTravelForm({ ...travelForm, from_city: e.target.value })}
												placeholder="杭州"
											/>
										</div>
										<div className="admin-field">
											<label>到达城市</label>
											<input
												value={travelForm.to_city}
												onChange={(e) => setTravelForm({ ...travelForm, to_city: e.target.value })}
												placeholder="北京"
											/>
										</div>
										<div className="admin-field">
											<label>日期（逗号分隔）</label>
											<input
												value={travelForm.dates}
												onChange={(e) => setTravelForm({ ...travelForm, dates: e.target.value })}
												placeholder="2026-10-01"
											/>
										</div>
										<div className="admin-field">
											<label>备注</label>
											<input
												value={travelForm.note}
												onChange={(e) => setTravelForm({ ...travelForm, note: e.target.value })}
											/>
										</div>
									</div>
									<div style={{ marginTop: '1rem' }}>
										<button
											type="button"
											className="ui-btn btn-primary"
											onClick={async () => {
												if (!travelForm.from_city || !travelForm.to_city) return;
												const payload = {
													year: Number(travelForm.year),
													mode: travelForm.mode,
													from_city: travelForm.from_city.trim(),
													to_city: travelForm.to_city.trim(),
													dates: travelForm.dates
														.split(/[,，]/)
														.map((s) => s.trim())
														.filter(Boolean),
													note: travelForm.note,
													curve: Number(travelForm.curve) || 0,
												};
												if (travelForm.id) {
													await api.adminUpdateTravel(travelForm.id, payload);
													notify('路线已更新');
												} else {
													await api.adminCreateTravel(payload);
													notify('路线已保存');
												}
												setShowAddTravel(false);
												refreshAll();
											}}
										>
											{travelForm.id ? '保存修改' : '保存路线'}
										</button>
									</div>
								</div>
							)}

							<div className="adm-table-wrap">
								<table className="adm-table">
									<thead>
										<tr>
											<th>年份</th>
											<th>方式</th>
											<th>路线</th>
											<th>日期</th>
											<th>备注</th>
											<th>操作</th>
										</tr>
									</thead>
									<tbody>
										{routes.map((rt) => {
											const meta = travelModes[rt.mode] ?? travelModes.crh;
											return (
												<tr key={rt.id}>
													<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>{rt.year}</td>
													<td>
														<span className="adm-badge" style={{ borderColor: meta.color, color: meta.color }}>
															{meta.label}
														</span>
													</td>
													<td>
														<strong>
															{rt.from_city} → {rt.to_city}
														</strong>
													</td>
													<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem', color: 'var(--ink-soft)' }}>
														{(rt.dates || []).join('、') || '—'}
													</td>
													<td style={{ color: 'var(--ink-soft)', fontSize: '0.82rem' }}>{rt.note || '—'}</td>
													<td>
														<div className="adm-row-actions">
															<button
																type="button"
																className="adm-act-btn"
																onClick={() => {
																	setTravelForm({
																		id: rt.id,
																		year: rt.year,
																		mode: rt.mode,
																		from_city: rt.from_city,
																		to_city: rt.to_city,
																		dates: (rt.dates || []).join(', '),
																		note: rt.note || '',
																		curve: rt.curve || 0,
																	});
																	setShowAddTravel(true);
																	window.scrollTo({ top: 0, behavior: 'smooth' });
																}}
															>
																编辑
															</button>
															<button
																type="button"
																className="adm-act-btn is-danger"
																onClick={async () => {
																	await api.adminDeleteTravel(rt.id);
																	notify('路线已删除');
																	refreshAll();
																}}
															>
																删除
															</button>
														</div>
													</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							</div>
						</div>
					)}

					{/* 6. FRIENDS */}
					{section === 'friends' && (
						<div>
							<div className="adm-head">
								<div>
									<h1>友链</h1>
									<p className="adm-head-sub">
										{friendGroups.length} 组 · 共 {totalFriends} 个站点
									</p>
								</div>
								<div className="adm-head-actions">
									<button
										type="button"
										className="ui-btn"
										onClick={() => {
											if (showAddGroup && groupForm.id === 0) {
												setShowAddGroup(false);
											} else {
												setGroupForm({ id: 0, name: '', description: '', sort_order: friendGroups.length });
												setShowAddGroup(true);
											}
										}}
									>
										{showAddGroup && groupForm.id === 0 ? '收起' : '+ 新分组'}
									</button>
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={() => {
											if (showAddFriend && friendForm.id === 0) {
												setShowAddFriend(false);
											} else {
												setFriendForm({
													id: 0,
													group_id: friendGroups[0]?.id || 0,
													nickname: '',
													url: '',
													avatar: '',
													description: '',
													sort_order: 0,
												});
												setShowAddFriend(true);
											}
										}}
									>
										{showAddFriend && friendForm.id === 0 ? '收起' : '+ 新友链'}
									</button>
								</div>
							</div>

							{showAddGroup && (
								<div className="adm-panel">
									<div className="adm-panel-head">
										<h2 className="adm-panel-title">
											{groupForm.id ? `编辑分组 #${groupForm.id}` : '新增友链分组'}
										</h2>
										<button type="button" className="adm-act-btn" onClick={() => setShowAddGroup(false)}>
											取消
										</button>
									</div>
									<div className="admin-row">
										<div className="admin-field">
											<label>分组名</label>
											<input
												value={groupForm.name}
												onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })}
											/>
										</div>
										<div className="admin-field">
											<label>简介</label>
											<input
												value={groupForm.description}
												onChange={(e) => setGroupForm({ ...groupForm, description: e.target.value })}
											/>
										</div>
									</div>
									<div style={{ marginTop: '1rem' }}>
										<button
											type="button"
											className="ui-btn btn-primary"
											onClick={async () => {
												if (!groupForm.name.trim()) return;
												const payload = {
													name: groupForm.name.trim(),
													description: groupForm.description,
													sort_order: groupForm.sort_order,
												};
												if (groupForm.id) {
													await api.adminUpdateFriendGroup(groupForm.id, payload);
													notify('分组已更新');
												} else {
													await api.adminCreateFriendGroup(payload);
													notify('分组已创建');
												}
												setShowAddGroup(false);
												refreshAll();
											}}
										>
											{groupForm.id ? '保存修改' : '创建分组'}
										</button>
									</div>
								</div>
							)}

							{showAddFriend && (
								<div className="adm-panel">
									<div className="adm-panel-head">
										<h2 className="adm-panel-title">
											{friendForm.id ? `编辑友链 #${friendForm.id}` : '新增友链'}
										</h2>
										<button type="button" className="adm-act-btn" onClick={() => setShowAddFriend(false)}>
											取消
										</button>
									</div>
									<div className="admin-row">
										<div className="admin-field">
											<label>所属分组</label>
											<select
												value={friendForm.group_id}
												onChange={(e) => setFriendForm({ ...friendForm, group_id: Number(e.target.value) })}
											>
												{friendGroups.map((g) => (
													<option key={g.id} value={g.id}>
														{g.name}
													</option>
												))}
											</select>
										</div>
										<div className="admin-field">
											<label>昵称</label>
											<input
												value={friendForm.nickname}
												onChange={(e) => setFriendForm({ ...friendForm, nickname: e.target.value })}
											/>
										</div>
										<div className="admin-field">
											<label>站点 URL</label>
											<input
												value={friendForm.url}
												onChange={(e) => setFriendForm({ ...friendForm, url: e.target.value })}
											/>
										</div>
										<div className="admin-field">
											<label>头像路径 / 上传 R2</label>
											<div style={{ display: 'flex', gap: '0.4rem' }}>
												<input
													style={{ flex: 1 }}
													value={friendForm.avatar}
													onChange={(e) => setFriendForm({ ...friendForm, avatar: e.target.value })}
													placeholder="/friends/xx.jpg"
												/>
												<label className="adm-act-btn" style={{ display: 'inline-flex', alignItems: 'center' }}>
													上传
													<input
														type="file"
														accept="image/*"
														hidden
														onChange={(e) => {
															if (e.target.files)
																uploadMediaFiles(e.target.files, 'friends', (url) =>
																	setFriendForm((f) => ({ ...f, avatar: url })),
																);
															e.target.value = '';
														}}
													/>
												</label>
											</div>
										</div>
										<div className="admin-field">
											<label>一句话简介</label>
											<input
												value={friendForm.description}
												onChange={(e) => setFriendForm({ ...friendForm, description: e.target.value })}
											/>
										</div>
									</div>
									<div style={{ marginTop: '1rem' }}>
										<button
											type="button"
											className="ui-btn btn-primary"
											onClick={async () => {
												if (!friendForm.nickname || !friendForm.url) return;
												const payload = {
													group_id: Number(friendForm.group_id),
													nickname: friendForm.nickname.trim(),
													url: friendForm.url.trim(),
													avatar: friendForm.avatar,
													description: friendForm.description,
													sort_order: friendForm.sort_order,
												};
												if (friendForm.id) {
													await api.adminUpdateFriend(friendForm.id, payload);
													notify('友链已更新');
												} else {
													await api.adminCreateFriend(payload);
													notify('友链已添加');
												}
												setShowAddFriend(false);
												refreshAll();
											}}
										>
											{friendForm.id ? '保存修改' : '保存友链'}
										</button>
									</div>
								</div>
							)}

							{friendGroups.map((g) => (
								<section key={g.id} style={{ marginBottom: '2rem' }}>
									<div className="section-head">
										<h2 className="section-title">
											{g.name} {g.description ? `· ${g.description}` : ''}
										</h2>
										<div className="adm-row-actions">
											<button
												type="button"
												className="adm-act-btn"
												onClick={() => {
													setGroupForm({
														id: g.id,
														name: g.name,
														description: g.description || '',
														sort_order: g.sort_order || 0,
													});
													setShowAddGroup(true);
													window.scrollTo({ top: 0, behavior: 'smooth' });
												}}
											>
												编辑分组
											</button>
											<button
												type="button"
												className="adm-act-btn is-danger"
												onClick={async () => {
													if (!window.confirm(`删除分组「${g.name}」及其下全部友链？`)) return;
													await api.adminDeleteFriendGroup(g.id);
													notify('分组已删除');
													refreshAll();
												}}
											>
												删除分组
											</button>
										</div>
									</div>
									<div className="adm-table-wrap" style={{ marginTop: '0.6rem' }}>
										<table className="adm-table">
											<tbody>
												{(g.links || []).map((f) => (
													<tr key={f.id}>
														<td style={{ width: '44px' }}>
															{f.avatar ? <img src={f.avatar} alt="" className="adm-avatar" loading="lazy" /> : '—'}
														</td>
														<td>
															<strong>{f.nickname}</strong>
															<div className="adm-post-sub">{f.url}</div>
														</td>
														<td style={{ color: 'var(--ink-soft)', fontSize: '0.84rem' }}>{f.description}</td>
														<td style={{ width: '130px', textAlign: 'right' }}>
															<div className="adm-row-actions">
																<button
																	type="button"
																	className="adm-act-btn"
																	onClick={() => {
																		setFriendForm({
																			id: f.id,
																			group_id: f.group_id,
																			nickname: f.nickname,
																			url: f.url,
																			avatar: f.avatar || '',
																			description: f.description || '',
																			sort_order: f.sort_order || 0,
																		});
																		setShowAddFriend(true);
																		window.scrollTo({ top: 0, behavior: 'smooth' });
																	}}
																>
																	编辑
																</button>
																<button
																	type="button"
																	className="adm-act-btn is-danger"
																	onClick={async () => {
																		await api.adminDeleteFriend(f.id);
																		notify('已删除');
																		refreshAll();
																	}}
																>
																	删除
																</button>
															</div>
														</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								</section>
							))}
						</div>
					)}

					{/* 7. ABOUT PAGE */}
					{section === 'about' && (
						<div className="adm-editor-shell">
							<div className="adm-head" style={{ marginBottom: '0.5rem' }}>
								<div>
									<h1>关于页</h1>
									<p className="adm-head-sub">编辑 /about 页面的自我介绍（设备卡片请在「设备管理」中维护）</p>
								</div>
								<div className="adm-head-actions">
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={async () => {
											await api.adminSavePage('about', aboutForm);
											notify('关于页已保存');
										}}
									>
										保存修改
									</button>
								</div>
							</div>

							<div className="adm-meta-grid">
								<div className="admin-field">
									<label>标题</label>
									<input
										value={aboutForm.title}
										onChange={(e) => setAboutForm({ ...aboutForm, title: e.target.value })}
									/>
								</div>
								<div className="admin-field">
									<label>副标题</label>
									<input
										value={aboutForm.description}
										onChange={(e) => setAboutForm({ ...aboutForm, description: e.target.value })}
									/>
								</div>
							</div>

							<div className="adm-md-panes is-split" style={{ borderRadius: 'var(--radius)' }}>
								<textarea
									className="adm-md-textarea"
									value={aboutForm.content}
									onChange={(e) => setAboutForm({ ...aboutForm, content: e.target.value })}
								/>
								<div
									className="adm-md-preview prose"
									dangerouslySetInnerHTML={{ __html: aboutRendered.html }}
								/>
							</div>
						</div>
					)}

					{/* 8. DEVICES */}
					{section === 'devices' && (
						<div>
							<div className="adm-head">
								<div>
									<h1>设备管理</h1>
									<p className="adm-head-sub">共 {devices.length} 台设备 · 展示于 /about 页面，支持 fastfetch / neofetch ANSI 彩色输出</p>
								</div>
								<div className="adm-head-actions">
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={() => {
											if (showAddDevice && deviceForm.id === 0) {
												setShowAddDevice(false);
											} else {
												setDeviceForm({ id: 0, title: '', note: '', ansi: '', sort_order: devices.length });
												setShowAddDevice(true);
											}
										}}
									>
										{showAddDevice && deviceForm.id === 0 ? '收起表单' : '+ 新增设备'}
									</button>
								</div>
							</div>

							{showAddDevice && (
								<div className="adm-panel">
									<div className="adm-panel-head">
										<h2 className="adm-panel-title">
											{deviceForm.id ? `编辑设备 #${deviceForm.id}` : '新增设备'}
										</h2>
										<button type="button" className="adm-act-btn" onClick={() => setShowAddDevice(false)}>
											取消
										</button>
									</div>
									<div className="admin-row">
										<div className="admin-field">
											<label>设备名称</label>
											<input
												value={deviceForm.title}
												onChange={(e) => setDeviceForm({ ...deviceForm, title: e.target.value })}
												placeholder="主力机"
											/>
										</div>
										<div className="admin-field">
											<label>型号 / 备注</label>
											<input
												value={deviceForm.note}
												onChange={(e) => setDeviceForm({ ...deviceForm, note: e.target.value })}
												placeholder="MacBook Air M4"
											/>
										</div>
										<div className="admin-field">
											<label>排序（越小越靠前）</label>
											<input
												type="number"
												value={deviceForm.sort_order}
												onChange={(e) => setDeviceForm({ ...deviceForm, sort_order: Number(e.target.value) })}
											/>
										</div>
									</div>
									<div className="admin-field" style={{ marginTop: '0.85rem' }}>
										<label>终端 Fetch 输出（支持 ANSI 转义色码，如 \x1b[31m）</label>
										<textarea
											value={deviceForm.ansi}
											onChange={(e) => setDeviceForm({ ...deviceForm, ansi: e.target.value })}
											style={{ minHeight: '160px' }}
											placeholder="粘贴 fastfetch / neofetch 终端文本…"
										/>
									</div>
									{deviceForm.ansi && (
										<div style={{ marginTop: '0.85rem' }}>
											<div className="fetch-card">
												<div className="fetch-head">
													<span>{deviceForm.title || '预览'}</span>
													<span className="fetch-note">{deviceForm.note}</span>
												</div>
												<pre
													className="fetch-pre"
													dangerouslySetInnerHTML={{ __html: renderAnsiToHtml(deviceForm.ansi) }}
												/>
											</div>
										</div>
									)}
									<div style={{ marginTop: '1rem' }}>
										<button
											type="button"
											className="ui-btn btn-primary"
											onClick={async () => {
												if (!deviceForm.title.trim()) return;
												const payload = {
													title: deviceForm.title.trim(),
													note: deviceForm.note,
													ansi: deviceForm.ansi,
													sort_order: Number(deviceForm.sort_order) || 0,
												};
												if (deviceForm.id) {
													await api.adminUpdateDevice(deviceForm.id, payload);
													notify('设备已更新');
												} else {
													await api.adminCreateDevice(payload);
													notify('设备已添加');
												}
												setShowAddDevice(false);
												refreshAll();
											}}
										>
											{deviceForm.id ? '保存修改' : '保存设备'}
										</button>
									</div>
								</div>
							)}

							<div className="adm-table-wrap">
								<table className="adm-table">
									<thead>
										<tr>
											<th>排序</th>
											<th>设备名称</th>
											<th>型号 / 备注</th>
											<th>操作</th>
										</tr>
									</thead>
									<tbody>
										{devices.length === 0 ? (
											<tr>
												<td colSpan={4} style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--ink-soft)' }}>
													暂无设备记录
												</td>
											</tr>
										) : (
											devices.map((d) => (
												<tr key={d.id}>
													<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem', width: '70px' }}>
														{d.sort_order}
													</td>
													<td>
														<strong>{d.title}</strong>
													</td>
													<td style={{ color: 'var(--ink-soft)' }}>{d.note || '—'}</td>
													<td style={{ width: '130px' }}>
														<div className="adm-row-actions">
															<button
																type="button"
																className="adm-act-btn"
																onClick={() => {
																	setDeviceForm({
																		id: d.id,
																		title: d.title,
																		note: d.note || '',
																		ansi: d.ansi || '',
																		sort_order: d.sort_order || 0,
																	});
																	setShowAddDevice(true);
																	window.scrollTo({ top: 0, behavior: 'smooth' });
																}}
															>
																编辑
															</button>
															<button
																type="button"
																className="adm-act-btn is-danger"
																onClick={async () => {
																	if (!window.confirm(`删除设备「${d.title}」？`)) return;
																	await api.adminDeleteDevice(d.id);
																	notify('设备已删除');
																	refreshAll();
																}}
															>
																删除
															</button>
														</div>
													</td>
												</tr>
											))
										)}
									</tbody>
								</table>
							</div>
						</div>
					)}

					{/* 9. SOCIALS / CONTACT CONFIG */}
					{section === 'socials' && (
						<div>
							<div className="adm-head">
								<div>
									<h1>联系方式配置</h1>
									<p className="adm-head-sub">展示于首页的社交图标；链接留空则自动隐藏</p>
								</div>
								<div className="adm-head-actions">
									<button
										type="button"
										className="ui-btn"
										onClick={() =>
											setSocialsForm((list) => [...list, { id: 'link', label: '新链接', href: '' }])
										}
									>
										+ 添加一项
									</button>
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={async () => {
											try {
												await api.adminSaveSocials(socialsForm);
												await refreshSite(true);
												notify('联系方式已保存并即时生效');
											} catch (e: any) {
												notify(`保存失败: ${e.message}`);
											}
										}}
									>
										保存配置
									</button>
								</div>
							</div>

							<div className="adm-table-wrap">
								<table className="adm-table">
									<thead>
										<tr>
											<th style={{ width: '140px' }}>图标类型</th>
											<th style={{ width: '160px' }}>显示名称</th>
											<th>链接地址 (URL / mailto:)</th>
											<th style={{ width: '140px' }}>操作</th>
										</tr>
									</thead>
									<tbody>
										{socialsForm.map((item, idx) => (
											<tr key={idx}>
												<td>
													<select
														className="adm-select"
														style={{ height: '34px', width: '100%' }}
														value={item.id}
														onChange={(e) => {
															const next = [...socialsForm];
															next[idx] = { ...next[idx], id: e.target.value };
															setSocialsForm(next);
														}}
													>
														<option value="github">GitHub</option>
														<option value="bilibili">Bilibili</option>
														<option value="email">Email</option>
														<option value="steam">Steam</option>
														<option value="x">X (Twitter)</option>
														<option value="telegram">Telegram</option>
														<option value="rss">RSS</option>
														<option value="link">通用链接</option>
													</select>
												</td>
												<td>
													<input
														style={{
															width: '100%',
															padding: '0.4rem 0.6rem',
															border: '1px solid var(--line-strong)',
															borderRadius: 'var(--radius)',
															background: 'var(--bg-0)',
															color: 'var(--ink)',
															fontSize: '0.85rem',
														}}
														value={item.label}
														onChange={(e) => {
															const next = [...socialsForm];
															next[idx] = { ...next[idx], label: e.target.value };
															setSocialsForm(next);
														}}
													/>
												</td>
												<td>
													<input
														style={{
															width: '100%',
															padding: '0.4rem 0.6rem',
															border: '1px solid var(--line-strong)',
															borderRadius: 'var(--radius)',
															background: 'var(--bg-0)',
															color: 'var(--ink)',
															fontFamily: 'var(--font-mono)',
															fontSize: '0.8rem',
														}}
														value={item.href}
														placeholder="https://... 或 mailto:me@example.com（留空隐藏）"
														onChange={(e) => {
															const next = [...socialsForm];
															next[idx] = { ...next[idx], href: e.target.value };
															setSocialsForm(next);
														}}
													/>
												</td>
												<td>
													<div className="adm-row-actions">
														<button
															type="button"
															className="adm-act-btn"
															disabled={idx === 0}
															onClick={() => {
																const next = [...socialsForm];
																[next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
																setSocialsForm(next);
															}}
														>
															↑
														</button>
														<button
															type="button"
															className="adm-act-btn"
															disabled={idx === socialsForm.length - 1}
															onClick={() => {
																const next = [...socialsForm];
																[next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
																setSocialsForm(next);
															}}
														>
															↓
														</button>
														<button
															type="button"
															className="adm-act-btn is-danger"
															onClick={() => setSocialsForm(socialsForm.filter((_, i) => i !== idx))}
														>
															删除
														</button>
													</div>
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</div>
					)}

					{/* 10. SITE SETTINGS */}
					{section === 'settings' && (
						<div>
							<div className="adm-head">
								<div>
									<h1>站点配置</h1>
									<p className="adm-head-sub">
										修改站点名称、标语、分页数、许可协议与页脚外链；站点名称 + 标语用于链接预览标题，SEO 简介与关键词用于页面描述和关键词，保存后全站即时生效
									</p>
								</div>
								<div className="adm-head-actions">
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={async () => {
											try {
												await api.adminSaveSiteConfig(siteForm);
												await refreshSite(true);
												notify('站点配置已保存并生效');
											} catch (e: any) {
												notify(`保存失败: ${e.message}`);
											}
										}}
									>
										保存配置
									</button>
								</div>
							</div>

							<div className="adm-panel" style={{ background: 'var(--bg-0)' }}>
								<div className="admin-row">
									<div className="admin-field">
										<label>站点名称</label>
										<input
											value={siteForm.name}
											onChange={(e) => setSiteForm({ ...siteForm, name: e.target.value })}
										/>
									</div>
									<div className="admin-field">
										<label>首页标语 (Tagline)</label>
										<input
											value={siteForm.tagline}
											onChange={(e) => setSiteForm({ ...siteForm, tagline: e.target.value })}
										/>
									</div>
									<div className="admin-field">
										<label>作者名</label>
										<input
											value={siteForm.author}
											onChange={(e) => setSiteForm({ ...siteForm, author: e.target.value })}
										/>
									</div>
									<div className="admin-field">
										<label>联系邮箱</label>
										<input
											value={siteForm.email}
											onChange={(e) => setSiteForm({ ...siteForm, email: e.target.value })}
										/>
									</div>
									<div className="admin-field">
										<label>站点域名 (Site URL)</label>
										<input
											value={siteForm.site_url}
											onChange={(e) => setSiteForm({ ...siteForm, site_url: e.target.value })}
											placeholder="https://blog.crzliang.cn"
										/>
									</div>
									<div className="admin-field">
										<label>首页每页文章数</label>
										<input
											type="number"
											min={1}
											max={50}
											value={siteForm.posts_per_page}
											onChange={(e) =>
												setSiteForm({ ...siteForm, posts_per_page: Number(e.target.value) || 10 })
											}
										/>
									</div>
								</div>

								<div className="admin-field" style={{ marginTop: '0.85rem' }}>
									<label>站点 SEO 简介 (Meta Description)</label>
									<input
										value={siteForm.description}
										onChange={(e) => setSiteForm({ ...siteForm, description: e.target.value })}
									/>
								</div>

								<div className="admin-field" style={{ marginTop: '0.85rem' }}>
									<label>站点关键词 (Meta Keywords)</label>
									<input
										value={siteForm.keywords}
										onChange={(e) => setSiteForm({ ...siteForm, keywords: e.target.value })}
										placeholder="用逗号分隔，例如：crzliang, 个人博客, 记录"
									/>
								</div>

								<div className="admin-row" style={{ marginTop: '0.85rem' }}>
									<div className="admin-field">
										<label>许可协议名称</label>
										<input
											value={siteForm.license_name}
											onChange={(e) => setSiteForm({ ...siteForm, license_name: e.target.value })}
											placeholder="CC BY-NC 4.0"
										/>
									</div>
									<div className="admin-field">
										<label>许可协议链接</label>
										<input
											value={siteForm.license_url}
											onChange={(e) => setSiteForm({ ...siteForm, license_url: e.target.value })}
										/>
									</div>
									<div className="admin-field">
										<label>页脚附加外链名称（可选）</label>
										<input
											value={siteForm.footer_extra_name}
											onChange={(e) => setSiteForm({ ...siteForm, footer_extra_name: e.target.value })}
											placeholder="十年之约"
										/>
									</div>
									<div className="admin-field">
										<label>页脚附加外链地址（可选）</label>
										<input
											value={siteForm.footer_extra_url}
											onChange={(e) => setSiteForm({ ...siteForm, footer_extra_url: e.target.value })}
										/>
									</div>
								</div>
							</div>

							<div className="adm-panel" style={{ background: 'var(--bg-0)', marginTop: '1.5rem' }}>
								<div className="adm-panel-head">
									<h2 className="adm-panel-title">管理员账号与密码</h2>
									<span className={`adm-badge${authInfo.has_custom_password ? ' is-accent' : ''}`}>
										{authInfo.has_custom_password
											? `自定义密码（当前账号: ${authInfo.effective_username}）`
											: `回落 .env 环境变量（当前账号: ${authInfo.effective_username}）`}
									</span>
								</div>
								<div className="admin-row">
									<div className="admin-field">
										<label>管理员用户名（留空则回落 .env 的 ADMIN_USERNAME）</label>
										<input
											value={authForm.username}
											onChange={(e) => setAuthForm({ ...authForm, username: e.target.value })}
											placeholder={authInfo.effective_username}
										/>
									</div>
									<div className="admin-field">
										<label>新管理员密码（留空保存则清除自定义密码，回落 .env）</label>
										<input
											type="password"
											value={authForm.password}
											onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
											placeholder="输入新密码，或留空回落 .env"
											autoComplete="new-password"
										/>
									</div>
								</div>
								<div style={{ marginTop: '1rem', display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={async () => {
											try {
												const res = await api.adminSaveAuthConfig(authForm);
												setAuthInfo(res);
												setAuthForm({ username: res.username || '', password: '' });
												notify(
													res.has_custom_password
														? '管理员账号密码已更新（已写入数据库）'
														: '已清除数据库密码，将回落使用 .env 环境变量',
												);
											} catch (e: any) {
												notify(`保存失败: ${e.message}`);
											}
										}}
									>
										保存账号密码
									</button>
									{authInfo.has_custom_password && (
										<button
											type="button"
											className="ui-btn"
											onClick={async () => {
												if (!window.confirm('清除数据库中的自定义密码并回落到 .env 环境变量？')) return;
												try {
													const res = await api.adminSaveAuthConfig({ username: '', password: '' });
													setAuthInfo(res);
													setAuthForm({ username: '', password: '' });
													notify('已恢复为 .env 环境变量默认账号密码');
												} catch (e: any) {
													notify(`操作失败: ${e.message}`);
												}
											}}
										>
											恢复为 .env 默认
										</button>
									)}
								</div>
							</div>

							{/* TOTP 2FA */}
							<div className="adm-panel" style={{ background: 'var(--bg-0)', marginTop: '1.5rem' }}>
								<div className="adm-panel-head">
									<h2 className="adm-panel-title">两步验证 (TOTP)</h2>
									<span className={`adm-badge${totpEnabled ? ' is-accent' : ''}`}>
										{totpEnabled ? '已启用' : '未启用'}
									</span>
								</div>
								<p style={{ margin: '0 0 1rem', fontSize: '0.84rem', color: 'var(--ink-soft)' }}>
									启用后，使用账号密码登录时需额外输入 Google Authenticator / 1Password / Apple 密码等生成的 6 位动态验证码。
								</p>

								{totpEnabled ? (
									<button
										type="button"
										className="ui-btn"
										onClick={async () => {
											if (!window.confirm('确定关闭 TOTP 两步验证？')) return;
											await api.adminDisableTOTP();
											setTotpEnabled(false);
											setTotpSetup(null);
											notify('已关闭 TOTP 两步验证');
										}}
									>
										关闭两步验证
									</button>
								) : totpSetup ? (
									<div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.5rem', alignItems: 'flex-start' }}>
										<img
											src={totpSetup.qrDataUrl}
											alt="TOTP QR Code"
											width={168}
											height={168}
											style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius)', background: '#fff', padding: '6px' }}
										/>
										<div style={{ flex: 1, minWidth: '220px', display: 'grid', gap: '0.75rem' }}>
											<div className="admin-field">
												<label>手动输入密钥 (Base32)</label>
												<input
													readOnly
													value={totpSetup.secret}
													style={{ fontFamily: 'var(--font-mono)', fontSize: '0.82rem' }}
													onClick={(e) => (e.target as HTMLInputElement).select()}
												/>
											</div>
											<div className="admin-field">
												<label>扫码后输入 6 位验证码以确认启用</label>
												<input
													inputMode="numeric"
													maxLength={6}
													value={totpVerifyCode}
													onChange={(e) => setTotpVerifyCode(e.target.value.replace(/\D/g, ''))}
													placeholder="000000"
													style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.2em' }}
												/>
											</div>
											<div style={{ display: 'flex', gap: '0.5rem' }}>
												<button
													type="button"
													className="ui-btn btn-primary"
													disabled={totpVerifyCode.length !== 6}
													onClick={async () => {
														try {
															await api.adminEnableTOTP(totpSetup.secret, totpVerifyCode);
															setTotpEnabled(true);
															setTotpSetup(null);
															setTotpVerifyCode('');
															notify('TOTP 两步验证已启用');
														} catch (e: any) {
															notify(e.message || '验证失败');
														}
													}}
												>
													验证并启用
												</button>
												<button
													type="button"
													className="ui-btn"
													onClick={() => {
														setTotpSetup(null);
														setTotpVerifyCode('');
													}}
												>
													取消
												</button>
											</div>
										</div>
									</div>
								) : (
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={async () => {
											try {
												const res = await api.adminSetupTOTP();
												const qrDataUrl = await QRCode.toDataURL(res.otpauth_url, { width: 180, margin: 1 });
												setTotpSetup({ secret: res.secret, qrDataUrl });
												setTotpVerifyCode('');
											} catch (e: any) {
												notify(`初始化 TOTP 失败: ${e.message}`);
											}
										}}
									>
										开启两步验证
									</button>
								)}
							</div>

							{/* Passkeys (WebAuthn) */}
							<div className="adm-panel" style={{ background: 'var(--bg-0)', marginTop: '1.5rem' }}>
								<div className="adm-panel-head">
									<h2 className="adm-panel-title">通行密钥 (Passkey / WebAuthn)</h2>
									<span className={`adm-badge${passkeys.length > 0 ? ' is-accent' : ''}`}>
										已注册 {passkeys.length} 个
									</span>
								</div>
								<p style={{ margin: '0 0 1rem', fontSize: '0.84rem', color: 'var(--ink-soft)' }}>
									绑定 Touch ID、Face ID、1Password 或硬件安全密钥后，可在登录页免密码、免验证码一键登录。
								</p>

								<div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
									<input
										style={{
											flex: 1,
											minWidth: '200px',
											padding: '0.45rem 0.7rem',
											border: '1px solid var(--line-strong)',
											borderRadius: 'var(--radius)',
											background: 'var(--bg-0)',
											color: 'var(--ink)',
											fontSize: '0.88rem',
										}}
										value={newPasskeyName}
										onChange={(e) => setNewPasskeyName(e.target.value)}
										placeholder="为新密钥命名，如 MacBook Touch ID"
									/>
									<button
										type="button"
										className="ui-btn btn-primary"
										disabled={!isWebAuthnSupported()}
										onClick={async () => {
											try {
												await registerPasskey(newPasskeyName || '通行密钥');
												setNewPasskeyName('');
												notify('通行密钥已注册');
												refreshAll();
											} catch (e: any) {
												notify(`注册失败: ${e.message}`);
											}
										}}
									>
										+ 注册新通行密钥
									</button>
								</div>

								{passkeys.length > 0 && (
									<div className="adm-table-wrap">
										<table className="adm-table">
											<thead>
												<tr>
													<th>名称</th>
													<th>创建时间</th>
													<th>最近使用</th>
													<th>操作</th>
												</tr>
											</thead>
											<tbody>
												{passkeys.map((pk) => (
													<tr key={pk.id}>
														<td>
															<strong>{pk.name}</strong>
														</td>
														<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: 'var(--ink-soft)' }}>
															{formatDateYMD(pk.created_at)}
														</td>
														<td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', color: 'var(--ink-soft)' }}>
															{pk.last_used_at ? formatDateYMD(pk.last_used_at) : '尚未使用'}
														</td>
														<td style={{ width: '80px' }}>
															<button
																type="button"
																className="adm-act-btn is-danger"
																onClick={async () => {
																	if (!window.confirm(`确定移除通行密钥「${pk.name}」？`)) return;
																	await api.adminDeletePasskey(pk.id);
																	notify('通行密钥已移除');
																	refreshAll();
																}}
															>
																删除
															</button>
														</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								)}
							</div>

							{/* Cap.js PoW Complexity */}
							<div className="adm-panel" style={{ background: 'var(--bg-0)', marginTop: '1.5rem' }}>
								<div className="adm-panel-head">
									<h2 className="adm-panel-title">人机验证 (Cap.js) 复杂度</h2>
									<span className="adm-badge">
										{capForm.count} 题 · 难度 {capForm.difficulty}
									</span>
								</div>
								<p style={{ margin: '0 0 0.85rem', fontSize: '0.84rem', color: 'var(--ink-soft)' }}>
									调整后台登录工作量证明（SHA-256 PoW）的题数与哈希前缀难度。难度每 +1，单题平均计算量约 ×16。
								</p>
								<div className="adm-pills" style={{ marginBottom: '1rem' }}>
									{(
										[
											['轻量（~0.1s）', 16, 32, 3],
											['标准（~0.5s）', 32, 32, 4],
											['高强度（~1.5s）', 64, 32, 4],
											['极严（~5s+）', 16, 32, 5],
										] as const
									).map(([label, c, s, d]) => (
										<button
											key={label}
											type="button"
											className={`adm-pill${capForm.count === c && capForm.difficulty === d ? ' is-active' : ''}`}
											onClick={() => setCapForm({ count: c, salt_size: s, difficulty: d })}
										>
											{label}
										</button>
									))}
								</div>
								<div className="admin-row">
									<div className="admin-field">
										<label>题目数量 count (1 ~ 200)</label>
										<input
											type="number"
											min={1}
											max={200}
											value={capForm.count}
											onChange={(e) => setCapForm({ ...capForm, count: Number(e.target.value) || 1 })}
										/>
									</div>
									<div className="admin-field">
										<label>哈希前缀难度 difficulty (1 ~ 6)</label>
										<input
											type="number"
											min={1}
											max={6}
											value={capForm.difficulty}
											onChange={(e) => setCapForm({ ...capForm, difficulty: Number(e.target.value) || 1 })}
										/>
									</div>
									<div className="admin-field">
										<label>盐长度 salt_size (16 ~ 64)</label>
										<input
											type="number"
											min={16}
											max={64}
											value={capForm.salt_size}
											onChange={(e) => setCapForm({ ...capForm, salt_size: Number(e.target.value) || 32 })}
										/>
									</div>
								</div>
								<div style={{ marginTop: '1rem' }}>
									<button
										type="button"
										className="ui-btn btn-primary"
										onClick={async () => {
											try {
												const saved = await api.adminSaveCapConfig(capForm);
												setCapForm(saved);
												notify(`Cap.js 复杂度已保存（${saved.count} 题 / 难度 ${saved.difficulty}）`);
											} catch (e: any) {
												notify(`保存失败: ${e.message}`);
											}
										}}
									>
										保存验证配置
									</button>
								</div>
							</div>

							{/* Kestrel PV/UV Sync */}
							<div className="adm-panel" style={{ background: 'var(--bg-0)', marginTop: '1.5rem' }}>
								<div className="adm-panel-head">
									<h2 className="adm-panel-title">从 Kestrel 同步历史 PV / UV</h2>
									{kestrelProgress && <span className="adm-badge is-accent">{kestrelProgress}</span>}
								</div>
								<p style={{ margin: '0 0 0.85rem', fontSize: '0.84rem', color: 'var(--ink-soft)' }}>
									在白名单域名（如 https://blog.crzliang.cn）下点击同步，浏览器会从 Kestrel 只读接口拉取全站与每篇文章的历史 PV/UV 并写入数据库。
								</p>
								<div className="admin-row">
									<div className="admin-field">
										<label>Kestrel 只读接口</label>
										<input
											value={kestrelUrl}
											onChange={(e) => setKestrelUrl(e.target.value)}
											placeholder="https://kestrel.crzliang.cn/v1/track"
										/>
									</div>
									<div className="admin-field">
										<label>Site ID</label>
										<input
											value={kestrelSiteId}
											onChange={(e) => setKestrelSiteId(e.target.value)}
											placeholder="blog"
										/>
									</div>
								</div>
								<div style={{ marginTop: '1rem' }}>
									<button
										type="button"
										className="ui-btn btn-primary"
										disabled={kestrelSyncing}
										onClick={async () => {
											setKestrelSyncing(true);
											setKestrelProgress('正在读取全站统计…');
											try {
												const fetchOne = async (p: string) => {
													const u = new URL(kestrelUrl);
													u.searchParams.set('siteId', kestrelSiteId);
													u.searchParams.set('path', p);
													const res = await fetch(u.toString(), { method: 'GET', credentials: 'omit' });
													if (!res.ok) throw new Error(`Kestrel 返回 ${res.status}（请确认当前在白名单域名下访问）`);
													return (await res.json()) as {
														site_pv?: number;
														site_uv?: number;
														page_pv?: number;
														page_uv?: number;
													};
												};

												const rootData = await fetchOne('/');
												let sitePV = Number(rootData.site_pv || 0);
												let siteUV = Number(rootData.site_uv || 0);
												const pages: Array<{ path: string; pv: number; uv: number }> = [
													{ path: '/', pv: Number(rootData.page_pv || 0), uv: Number(rootData.page_uv || 0) },
												];

												for (let i = 0; i < posts.length; i++) {
													const post = posts[i];
													setKestrelProgress(`读取文章 ${i + 1} / ${posts.length}`);
													try {
														const d = await fetchOne(post.permalink);
														if (Number(d.site_pv || 0) > sitePV) sitePV = Number(d.site_pv || 0);
														if (Number(d.site_uv || 0) > siteUV) siteUV = Number(d.site_uv || 0);
														pages.push({
															path: post.permalink,
															pv: Number(d.page_pv || 0),
															uv: Number(d.page_uv || 0),
														});
													} catch {}
												}

												setKestrelProgress('正在写入数据库…');
												const imported = await api.adminImportViews({
													site_pv: sitePV,
													site_uv: siteUV,
													pages,
												});
												setKestrelProgress(`完成 · PV ${imported.site_pv} / UV ${imported.site_uv}`);
												notify(`已同步全站 PV ${imported.site_pv} / UV ${imported.site_uv} 及 ${imported.posts_updated} 篇文章浏览量`);
												await refreshAll();
											} catch (e: any) {
												setKestrelProgress('');
												notify(`同步失败: ${e.message}`);
											} finally {
												setKestrelSyncing(false);
											}
										}}
									>
										{kestrelSyncing ? '同步中…' : '立即从 Kestrel 同步'}
									</button>
								</div>
							</div>
						</div>
					)}
				</main>
			</div>

			{toast && <div className="adm-toast">{toast}</div>}
		</div>
	);
}
