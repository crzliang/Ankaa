import React from 'react';

interface Props {
	page: number;
	totalPages: number;
	onChange: (page: number) => void;
}

export function Pagination({ page, totalPages, onChange }: Props) {
	if (totalPages <= 1) return null;
	return (
		<nav className="pagination" aria-label="分页">
			<button
				type="button"
				className="ui-btn"
				disabled={page <= 1}
				onClick={() => onChange(page - 1)}
			>
				← 上一页
			</button>
			<span>
				第 {page} / {totalPages} 页
			</span>
			<button
				type="button"
				className="ui-btn"
				disabled={page >= totalPages}
				onClick={() => onChange(page + 1)}
			>
				下一页 →
			</button>
		</nav>
	);
}
