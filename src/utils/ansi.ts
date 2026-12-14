/**
 * Lightweight ANSI SGR to HTML renderer for terminal fetch cards & ANSI code blocks.
 * Uses Debian brand red (#CE0C48) for ANSI red, matching Aster's FetchCard palette.
 */

const ANSI_COLORS: Record<number, string> = {
	30: '#555555',
	31: '#CE0C48',
	32: '#3f7d5c',
	33: '#a8722a',
	34: '#3f6a95',
	35: '#8a5ca8',
	36: '#2e8b8b',
	37: '#aaaaaa',
	90: '#767676',
	91: '#CE0C48',
	92: '#5ea878',
	93: '#d0a05c',
	94: '#6b9fd4',
	95: '#b685d6',
	96: '#4fb3b3',
	97: '#e8e8e6',
};

function escapeHtml(s: string): string {
	return s
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

export function unescapeAnsi(value: string): string {
	return value
		.replace(/\\x1[bB]/g, '\x1b')
		.replace(/\\u001[bB]/g, '\x1b')
		.replace(/\\033/g, '\x1b')
		.replace(/\\e(?=\[)/g, '\x1b')
		.replace(/\x1b\[m/g, '\x1b[0m');
}

export function renderAnsiToHtml(raw: string): string {
	const text = unescapeAnsi(raw).replace(/(?:\r\n|\r|\n)$/, '');
	const re = /\x1b\[([0-9;]*)m/g;
	let out = '';
	let lastIndex = 0;
	let fg = '';
	let bold = false;
	let dim = false;
	let open = false;

	const closeSpan = () => {
		if (open) {
			out += '</span>';
			open = false;
		}
	};

	const openSpan = () => {
		const styles: string[] = [];
		if (fg) styles.push(`color:${fg}`);
		if (bold) styles.push('font-weight:600');
		if (dim) styles.push('opacity:0.7');
		if (styles.length > 0) {
			out += `<span style="${styles.join(';')}">`;
			open = true;
		}
	};

	let match: RegExpExecArray | null;
	while ((match = re.exec(text)) !== null) {
		if (match.index > lastIndex) {
			out += escapeHtml(text.slice(lastIndex, match.index));
		}
		lastIndex = re.lastIndex;

		const codes = match[1] ? match[1].split(';').map(Number) : [0];
		closeSpan();
		for (let i = 0; i < codes.length; i++) {
			const c = codes[i];
			if (c === 0) {
				fg = '';
				bold = false;
				dim = false;
			} else if (c === 1) {
				bold = true;
			} else if (c === 2) {
				dim = true;
			} else if (c === 22) {
				bold = false;
				dim = false;
			} else if (c === 39) {
				fg = '';
			} else if (ANSI_COLORS[c]) {
				fg = ANSI_COLORS[c];
			} else if (c === 38 && codes[i + 1] === 2 && i + 4 < codes.length) {
				fg = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`;
				i += 4;
			}
		}
		openSpan();
	}

	if (lastIndex < text.length) {
		out += escapeHtml(text.slice(lastIndex));
	}
	closeSpan();
	return out;
}
