import { Marked } from 'marked';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import http from 'highlight.js/lib/languages/http';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdown from 'highlight.js/lib/languages/markdown';
import nginx from 'highlight.js/lib/languages/nginx';
import php from 'highlight.js/lib/languages/php';
import plaintext from 'highlight.js/lib/languages/plaintext';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import { renderAnsiToHtml } from './ansi';

hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sh', bash);
hljs.registerLanguage('zsh', bash);
hljs.registerLanguage('shell', shell);
hljs.registerLanguage('c', c);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('css', css);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('docker', dockerfile);
hljs.registerLanguage('go', go);
hljs.registerLanguage('golang', go);
hljs.registerLanguage('http', http);
hljs.registerLanguage('ini', ini);
hljs.registerLanguage('toml', ini);
hljs.registerLanguage('conf', ini);
hljs.registerLanguage('java', java);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('js', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('md', markdown);
hljs.registerLanguage('nginx', nginx);
hljs.registerLanguage('php', php);
hljs.registerLanguage('plaintext', plaintext);
hljs.registerLanguage('text', plaintext);
hljs.registerLanguage('txt', plaintext);
hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('ps1', powershell);
hljs.registerLanguage('python', python);
hljs.registerLanguage('py', python);
hljs.registerLanguage('ruby', ruby);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('rs', rust);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('ts', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('html', xml);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('yml', yaml);

export interface HeadingItem {
	depth: number;
	slug: string;
	text: string;
}

const ADMONITION_LABELS: Record<string, string> = {
	note: 'NOTE',
	tip: 'TIP',
	info: 'INFO',
	warning: 'WARNING',
	danger: 'DANGER',
};

function slugifyHeading(text: string, seen: Map<string, number>): string {
	const plain = text
		.replace(/<[^>]+>/g, '')
		.trim()
		.toLowerCase()
		.replace(/[\s]+/g, '-')
		.replace(/[^\w\u4e00-\u9fff-]/g, '');
	const base = plain || 'section';
	const count = seen.get(base) ?? 0;
	seen.set(base, count + 1);
	return count === 0 ? base : `${base}-${count}`;
}

/**
 * Preprocess Aster-style container directives:
 *   :::note[Optional Title]
 *   body...
 *   :::
 */
function preprocessAdmonitions(md: string): string {
	const lines = md.split('\n');
	const out: string[] = [];
	const stack: string[] = [];

	for (const line of lines) {
		const openMatch = line.match(/^(:{3,})(note|tip|info|warning|danger)(?:\[([^\]]+)\])?\s*$/i);
		if (openMatch) {
			const kind = openMatch[2].toLowerCase();
			const title = (openMatch[3] || ADMONITION_LABELS[kind] || kind.toUpperCase()).trim();
			stack.push(openMatch[1]);
			out.push(
				`<div class="admonition admonition-${kind}"><p class="admonition-title">${title}</p><div class="admonition-body">\n`,
			);
			continue;
		}
		const closeMatch = line.match(/^(:{3,})\s*$/);
		if (closeMatch && stack.length > 0 && closeMatch[1].length >= stack[stack.length - 1].length) {
			stack.pop();
			out.push(`\n</div></div>`);
			continue;
		}
		out.push(line);
	}
	while (stack.length > 0) {
		stack.pop();
		out.push(`\n</div></div>`);
	}
	return out.join('\n');
}

export function renderMarkdown(raw: string): { html: string; headings: HeadingItem[] } {
	const headings: HeadingItem[] = [];
	const seenSlugs = new Map<string, number>();

	const marked = new Marked({
		gfm: true,
		breaks: false,
	});

	marked.use({
		renderer: {
			heading({ tokens, depth }) {
				const inner = this.parser.parseInline(tokens);
				const plain = inner.replace(/<[^>]+>/g, '').trim();
				const slug = slugifyHeading(plain, seenSlugs);
				if (depth >= 2 && depth <= 3) {
					headings.push({ depth, slug, text: plain });
				}
				return `<h${depth} id="${slug}">${inner}</h${depth}>\n`;
			},
			code({ text, lang }) {
				const rawLang = (lang || '').trim();
				const normLang = rawLang.toLowerCase();
				if (normLang === 'ansi' || normLang === 'terminal') {
					return `<pre class="astro-code" data-language="ansi"><code>${renderAnsiToHtml(text)}</code></pre>\n`;
				}
				let highlighted = '';
				if (normLang && hljs.getLanguage(normLang)) {
					highlighted = hljs.highlight(text, { language: normLang }).value;
				} else {
					highlighted = hljs.highlightAuto(text).value;
				}
				const langAttr = rawLang ? ` data-language="${rawLang}"` : '';
				return `<div class="code-block"><button type="button" class="code-copy-btn" data-copy>复制</button><pre class="hljs"${langAttr}><code>${highlighted}</code></pre></div>\n`;
			},
			table(token) {
				const header = this.tablerow({
					text: token.header.map((cell) => this.tablecell(cell)).join(''),
				});
				const body = token.rows
					.map((row) => this.tablerow({ text: row.map((cell) => this.tablecell(cell)).join('') }))
					.join('');
				return `<div class="table-scroll"><table><thead>${header}</thead><tbody>${body}</tbody></table></div>\n`;
			},
		},
	});

	const preprocessed = preprocessAdmonitions(raw || '');
	const html = marked.parse(preprocessed) as string;
	return { html, headings };
}
