export function formatDateYMD(input: string | Date): string {
	const d = typeof input === 'string' ? new Date(input) : input;
	if (Number.isNaN(d.getTime())) return '';
	const parts = new Intl.DateTimeFormat('zh-CN', {
		timeZone: 'Asia/Shanghai',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
	}).formatToParts(d);
	const y = parts.find((p) => p.type === 'year')?.value ?? '';
	const m = parts.find((p) => p.type === 'month')?.value ?? '';
	const day = parts.find((p) => p.type === 'day')?.value ?? '';
	return `${y}-${m}-${day}`;
}

export function formatDateTimeLocalCST(input: string | Date): string {
	const d = typeof input === 'string' ? new Date(input) : input;
	if (Number.isNaN(d.getTime())) return '';
	const parts = new Intl.DateTimeFormat('zh-CN', {
		timeZone: 'Asia/Shanghai',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
	}).formatToParts(d);
	const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
	return `${pick('year')}-${pick('month')}-${pick('day')}T${pick('hour')}:${pick('minute')}`;
}

export function formatDateMD(input: string | Date): string {
	const ymd = formatDateYMD(input);
	return ymd ? ymd.slice(5) : '';
}

export function getYearCST(input: string | Date): number {
	const ymd = formatDateYMD(input);
	return Number(ymd.slice(0, 4)) || new Date().getFullYear();
}

export function estimateReading(content: string): { words: number; minutes: number } {
	const clean = (content || '')
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/`[^`]*`/g, ' ')
		.replace(/[#>*_\-\[\]()]/g, ' ');
	const cjk = (clean.match(/[\u4e00-\u9fff]/g) || []).length;
	const latin = (clean.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
	const words = cjk + latin;
	const minutes = Math.max(1, Math.round(cjk / 350 + latin / 200));
	return { words, minutes };
}
