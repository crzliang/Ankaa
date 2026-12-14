#!/usr/bin/env node
/**
 * Aster -> Ankaa (EdgeOne Makers PostgreSQL) 数据迁移脚本
 *
 * 用法：
 *   1. 直接通过 EdgeOne Makers PG Data API 导入（需配置 .env 中的 EDGEONE_PG_URL 与 EDGEONE_PG_SECRET_KEY）：
 *      node scripts/import-aster.mjs --api
 *   2. 生成幂等 SQL 文件（db/migrations/002_seed_aster.sql，可在 EdgeOne Makers PG 控制台执行）：
 *      node scripts/import-aster.mjs --sql
 *
 * 可选环境变量：
 *   ASTER_DIR=/Users/liang/Workspace/Aster
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ASTER_DIR = process.env.ASTER_DIR || '/Users/liang/Workspace/Aster';
const ROOT_DIR = process.cwd();

function loadEnv() {
	for (const envPath of [path.join(ROOT_DIR, '.env'), path.join(ROOT_DIR, 'cloud-functions/.env')]) {
		if (!fs.existsSync(envPath)) continue;
		for (const rawLine of fs.readFileSync(envPath, 'utf8').split('\n')) {
			const line = rawLine.trim();
			if (!line || line.startsWith('#')) continue;
			const eq = line.indexOf('=');
			if (eq < 0) continue;
			const k = line.slice(0, eq).trim();
			const v = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
			if (k && !process.env[k]) process.env[k] = v;
		}
	}
}

loadEnv();

// Same salted iterated SHA-256 algorithm as cloud-functions/internal/auth/auth.go
function hashPostPassword(plain) {
	if (!plain) return '';
	const saltHex = crypto.randomBytes(16).toString('hex');
	let buf = Buffer.from(`${saltHex}:${plain}`, 'utf8');
	for (let i = 0; i < 10000; i++) {
		buf = crypto.createHash('sha256').update(buf).digest();
	}
	return `s256$${saltHex}$${buf.toString('hex')}`;
}

function walkMarkdown(dir) {
	const out = [];
	if (!fs.existsSync(dir)) return out;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walkMarkdown(full));
		else if (entry.name.endsWith('.md')) out.push(full);
	}
	return out;
}

function parseFrontmatter(raw) {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) return { data: {}, content: raw };
	const yaml = match[1];
	const content = match[2];
	const data = {};
	let currentArrayKey = null;

	for (const line of yaml.split(/\r?\n/)) {
		if (!line.trim() || line.trim().startsWith('#')) continue;
		const arrItem = line.match(/^\s+-\s+(.*)$/);
		if (arrItem && currentArrayKey) {
			data[currentArrayKey].push(unquote(arrItem[1].trim()));
			continue;
		}
		currentArrayKey = null;
		const kv = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
		if (!kv) continue;
		const key = kv[1];
		const val = kv[2].trim();
		if (val === '') {
			data[key] = [];
			currentArrayKey = key;
		} else if (val.startsWith('[') && val.endsWith(']')) {
			data[key] = val
				.slice(1, -1)
				.split(',')
				.map((s) => unquote(s.trim()))
				.filter(Boolean);
		} else if (val === 'true') {
			data[key] = true;
		} else if (val === 'false') {
			data[key] = false;
		} else if (/^-?\d+(\.\d+)?$/.test(val) && key !== 'published' && key !== 'watchedDate') {
			data[key] = Number(val);
		} else {
			data[key] = unquote(val);
		}
	}
	return { data, content: content.trim() };
}

function unquote(s) {
	if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
		return s.slice(1, -1);
	}
	return s;
}

function parseCstIso(val) {
	if (!val) return new Date().toISOString();
	const s = String(val).trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T00:00:00+08:00`;
	if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(s)) return `${s.replace(' ', 'T')}+08:00`;
	const d = new Date(s);
	return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function normalizePermalink(p, fallbackSlug) {
	let s = String(p || `/archives/${fallbackSlug}/`).trim();
	if (!s.startsWith('/')) s = `/${s}`;
	if (!s.endsWith('/')) s = `${s}/`;
	return s;
}

function collectPosts() {
	const files = walkMarkdown(path.join(ASTER_DIR, 'src/content/posts'));
	const posts = [];
	const seen = new Set();
	for (const file of files) {
		const raw = fs.readFileSync(file, 'utf8');
		const { data, content } = parseFrontmatter(raw);
		if (!data.title) continue;
		const slug = path.basename(file, '.md');
		const permalink = normalizePermalink(data.permalink, slug);
		if (seen.has(permalink)) continue;
		seen.add(permalink);
		const pinVal = data.pin === true ? 1 : Number(data.pin) || 0;
		posts.push({
			title: String(data.title),
			permalink,
			description: String(data.description || ''),
			content,
			category: String(data.category || '未分类'),
			tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
			published_at: parseCstIso(data.published),
			draft: Boolean(data.draft),
			pin: pinVal,
			ai: Boolean(data.ai),
			ai_note: String(data.aiNote || ''),
			password_hash: data.password ? hashPostPassword(String(data.password)) : '',
		});
	}
	return posts;
}

function collectMovies() {
	const files = walkMarkdown(path.join(ASTER_DIR, 'src/content/movies'));
	return files
		.map((file) => {
			const { data, content } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
			if (!data.title) return null;
			const slug = path.basename(file, '.md');
			const wd = data.watchedDate ? String(data.watchedDate).slice(0, 10) : null;
			return {
				slug,
				title: String(data.title),
				original_title: String(data.originalTitle || ''),
				year: Number(data.year) || 2026,
				watched_date: wd && /^\d{4}-\d{2}-\d{2}$/.test(wd) ? wd : null,
				rating: Number(data.rating) || 0,
				rating_source: String(data.ratingSource || '豆瓣'),
				poster: String(data.poster || ''),
				genres: Array.isArray(data.genres) ? data.genres.map(String) : [],
				country: String(data.country || ''),
				director: String(data.director || ''),
				status: String(data.status || 'watched'),
				tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
				review: content,
				draft: Boolean(data.draft),
			};
		})
		.filter(Boolean);
}

function collectGames() {
	const p = path.join(ASTER_DIR, 'src/data/games.json');
	if (!fs.existsSync(p)) return [];
	const arr = JSON.parse(fs.readFileSync(p, 'utf8'));
	return arr.map((g, idx) => ({
		title: String(g.title),
		appid: Number(g.appid),
		hours: Number(g.hours || 0),
		cover: String(g.cover || ''),
		sort_order: idx,
	}));
}

function collectFriends() {
	const p = path.join(ASTER_DIR, 'src/data/friends.json');
	if (!fs.existsSync(p)) return [];
	return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function collectTravel() {
	const p = path.join(ASTER_DIR, 'src/data/travel/years.ts');
	if (!fs.existsSync(p)) return [];
	const src = fs.readFileSync(p, 'utf8');
	// Extract the array literal after `travelYears: TravelYearInput[] =`
	const m = src.match(/export\s+const\s+travelYears[^=]*=\s*(\[[\s\S]*\]);?/);
	if (!m) return [];
	// Evaluate pure JS object literal safely in isolated Function
	const yearsInput = new Function(`return (${m[1]});`)();
	const routes = [];
	for (const y of yearsInput) {
		for (const [mode, entries] of Object.entries(y.routes || {})) {
			for (const entry of entries || []) {
				if (Array.isArray(entry)) {
					routes.push({
						year: y.year,
						mode,
						from_city: entry[0],
						to_city: entry[1],
						dates: [],
						note: '',
						curve: 0,
					});
				} else {
					const dates = entry.date ? (Array.isArray(entry.date) ? entry.date : [entry.date]) : [];
					routes.push({
						year: y.year,
						mode,
						from_city: entry.from,
						to_city: entry.to,
						dates,
						note: entry.note || '',
						curve: entry.curve || 0,
					});
				}
			}
		}
	}
	return routes;
}

function collectAbout() {
	const p = path.join(ASTER_DIR, 'src/content/pages/about.md');
	if (!fs.existsSync(p)) return null;
	const { data, content } = parseFrontmatter(fs.readFileSync(p, 'utf8'));
	return {
		slug: 'about',
		title: String(data.title || '关于'),
		description: String(data.description || ''),
		content,
	};
}

function collectDevices() {
	const defs = [
		{ id: 'mba', title: '主力机', note: 'MacBook Air M4', file: 'mba.txt' },
		{ id: 'debian', title: '备用机', note: 'Debian-13', file: 'debian.txt' },
		{ id: 'android', title: '手机', note: '小米 14', file: 'android.txt' },
		{ id: 'pve', title: 'PVE 服务器', note: '家里云', file: 'pve.txt' },
	];
	const out = [];
	defs.forEach((d, idx) => {
		const p = path.join(ASTER_DIR, 'src/data/fetch', d.file);
		if (!fs.existsSync(p)) return;
		out.push({
			title: d.title,
			note: d.note,
			ansi: fs.readFileSync(p, 'utf8'),
			sort_order: idx,
		});
	});
	return out;
}

function sqlStr(v) {
	if (v === null || v === undefined) return 'NULL';
	return `'${String(v).replace(/'/g, "''")}'`;
}

function sqlArr(arr) {
	if (!arr || arr.length === 0) return `'{}'::text[]`;
	return `ARRAY[${arr.map(sqlStr).join(', ')}]::text[]`;
}

function generateSQL({ posts, movies, games, friendGroups, travel, about }) {
	const lines = [
		'-- Generated by scripts/import-aster.mjs',
		'-- Idempotent seed script for Ankaa (EdgeOne Makers PostgreSQL)',
		'',
	];

	for (const p of posts) {
		lines.push(
			`INSERT INTO public.posts (title, permalink, description, content, category, tags, published_at, draft, pin, ai, ai_note, password_hash) VALUES (${sqlStr(p.title)}, ${sqlStr(p.permalink)}, ${sqlStr(p.description)}, ${sqlStr(p.content)}, ${sqlStr(p.category)}, ${sqlArr(p.tags)}, ${sqlStr(p.published_at)}, ${p.draft}, ${p.pin}, ${p.ai}, ${sqlStr(p.ai_note)}, ${sqlStr(p.password_hash)}) ON CONFLICT (permalink) DO NOTHING;`,
		);
	}
	lines.push('');
	for (const m of movies) {
		lines.push(
			`INSERT INTO public.movies (slug, title, original_title, year, watched_date, rating, rating_source, poster, genres, country, director, status, tags, review, draft) VALUES (${sqlStr(m.slug)}, ${sqlStr(m.title)}, ${sqlStr(m.original_title)}, ${m.year}, ${m.watched_date ? sqlStr(m.watched_date) : 'NULL'}, ${m.rating}, ${sqlStr(m.rating_source)}, ${sqlStr(m.poster)}, ${sqlArr(m.genres)}, ${sqlStr(m.country)}, ${sqlStr(m.director)}, ${sqlStr(m.status)}, ${sqlArr(m.tags)}, ${sqlStr(m.review)}, ${m.draft}) ON CONFLICT (slug) DO NOTHING;`,
		);
	}
	lines.push('');
	for (const g of games) {
		lines.push(
			`INSERT INTO public.games (title, appid, hours, cover, sort_order) VALUES (${sqlStr(g.title)}, ${g.appid}, ${g.hours}, ${sqlStr(g.cover)}, ${g.sort_order}) ON CONFLICT (appid) DO NOTHING;`,
		);
	}
	lines.push('');
	friendGroups.forEach((g, gIdx) => {
		lines.push(
			`INSERT INTO public.friend_groups (name, description, sort_order) VALUES (${sqlStr(g.name)}, ${sqlStr(g.description || '')}, ${gIdx}) ON CONFLICT (name) DO NOTHING;`,
		);
		(g.links || []).forEach((f, fIdx) => {
			lines.push(
				`INSERT INTO public.friends (group_id, nickname, url, avatar, description, sort_order) SELECT id, ${sqlStr(f.nickname)}, ${sqlStr(f.url)}, ${sqlStr(f.avatar || '')}, ${sqlStr(f.description || '')}, ${fIdx} FROM public.friend_groups WHERE name = ${sqlStr(g.name)} ON CONFLICT (url) DO NOTHING;`,
			);
		});
	});
	lines.push('');
	for (const rt of travel) {
		lines.push(
			`INSERT INTO public.travel_routes (year, mode, from_city, to_city, dates, note, curve) VALUES (${rt.year}, ${sqlStr(rt.mode)}, ${sqlStr(rt.from_city)}, ${sqlStr(rt.to_city)}, ${sqlArr(rt.dates)}, ${sqlStr(rt.note)}, ${rt.curve}) ON CONFLICT (year, mode, from_city, to_city) DO NOTHING;`,
		);
	}
	lines.push('');
	if (about) {
		lines.push(
			`INSERT INTO public.pages (slug, title, description, content) VALUES (${sqlStr(about.slug)}, ${sqlStr(about.title)}, ${sqlStr(about.description)}, ${sqlStr(about.content)}) ON CONFLICT (slug) DO NOTHING;`,
		);
	}
	return lines.join('\n') + '\n';
}

async function pgUpsert(baseUrl, secretKey, table, onConflict, rows) {
	if (!rows.length) return [];
	const url = `${baseUrl.replace(/\/$/, '')}/${table}?on_conflict=${encodeURIComponent(onConflict)}`;
	const res = await fetch(url, {
		method: 'POST',
		headers: {
			apikey: secretKey,
			Authorization: `Bearer ${secretKey}`,
			'Content-Type': 'application/json',
			Prefer: 'resolution=merge-duplicates,return=representation',
		},
		body: JSON.stringify(rows),
	});
	if (!res.ok) {
		throw new Error(`Upsert ${table} failed (${res.status}): ${await res.text()}`);
	}
	return res.json();
}

async function main() {
	if (!fs.existsSync(ASTER_DIR)) {
		console.error(`找不到 Aster 目录: ${ASTER_DIR}`);
		process.exit(1);
	}

	const data = {
		posts: collectPosts(),
		movies: collectMovies(),
		games: collectGames(),
		friendGroups: collectFriends(),
		travel: collectTravel(),
		about: collectAbout(),
		devices: collectDevices(),
	};

	console.log(
		`已从 ${ASTER_DIR} 读取：${data.posts.length} 篇文章，${data.movies.length} 部观影，${data.games.length} 款游戏，${data.friendGroups.length} 组友链，${data.travel.length} 条出行路线，${data.devices.length} 台设备。`,
	);

	const modeApi = process.argv.includes('--api');
	if (!modeApi) {
		const outPath = path.join(ROOT_DIR, 'db/migrations/002_seed_aster.sql');
		fs.writeFileSync(outPath, generateSQL(data), 'utf8');
		console.log(`已生成 SQL 迁移文件: ${outPath}`);
		return;
	}

	const rawUrl =
		process.env.EDGEONE_PG_URL ||
		process.env.PG_DATA_API_URL ||
		process.env.MY_PG_URL ||
		process.env.SUPABASE_URL ||
		'';
	const secretKey =
		process.env.EDGEONE_PG_SECRET_KEY ||
		process.env.PG_SECRET_KEY ||
		process.env.MY_PG_SECRET_KEY ||
		process.env.SUPABASE_SERVICE_ROLE_KEY ||
		'';
	if (!rawUrl || !secretKey) {
		console.error('请先在 .env 中配置 EDGEONE_PG_URL 和 EDGEONE_PG_SECRET_KEY，或使用 --sql 生成 SQL 文件。');
		process.exit(1);
	}
	const baseUrl = rawUrl.endsWith('/rest/v1') ? rawUrl : `${rawUrl.replace(/\/$/, '')}/rest/v1`;

	// Upsert in batches
	for (let i = 0; i < data.posts.length; i += 20) {
		await pgUpsert(baseUrl, secretKey, 'posts', 'permalink', data.posts.slice(i, i + 20));
	}
	await pgUpsert(baseUrl, secretKey, 'movies', 'slug', data.movies);
	await pgUpsert(baseUrl, secretKey, 'games', 'appid', data.games);
	for (let gIdx = 0; gIdx < data.friendGroups.length; gIdx++) {
		const g = data.friendGroups[gIdx];
		const [createdGroup] = await pgUpsert(baseUrl, secretKey, 'friend_groups', 'name', [
			{ name: g.name, description: g.description || '', sort_order: gIdx },
		]);
		const links = (g.links || []).map((f, fIdx) => ({
			group_id: createdGroup.id,
			nickname: f.nickname,
			url: f.url,
			avatar: f.avatar || '',
			description: f.description || '',
			sort_order: fIdx,
		}));
		await pgUpsert(baseUrl, secretKey, 'friends', 'url', links);
	}
	for (let i = 0; i < data.travel.length; i += 50) {
		await pgUpsert(baseUrl, secretKey, 'travel_routes', 'year,mode,from_city,to_city', data.travel.slice(i, i + 50));
	}
	if (data.about) {
		await pgUpsert(baseUrl, secretKey, 'pages', 'slug', [data.about]);
	}
	if (data.devices.length > 0) {
		// Check existing devices to avoid duplicates
		const existingRes = await fetch(`${baseUrl.replace(/\/$/, '')}/devices?select=title`, {
			headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` },
		});
		if (existingRes.ok) {
			const existing = await existingRes.json();
			const existingTitles = new Set(existing.map((d) => d.title));
			const toInsert = data.devices.filter((d) => !existingTitles.has(d.title));
			if (toInsert.length > 0) {
				const ins = await fetch(`${baseUrl.replace(/\/$/, '')}/devices`, {
					method: 'POST',
					headers: {
						apikey: secretKey,
						Authorization: `Bearer ${secretKey}`,
						'Content-Type': 'application/json',
						Prefer: 'return=minimal',
					},
					body: JSON.stringify(toInsert),
				});
				if (!ins.ok) throw new Error(`Insert devices failed (${ins.status}): ${await ins.text()}`);
			}
		}
	}
	console.log('全部数据已成功导入 EdgeOne Makers PostgreSQL！');
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
