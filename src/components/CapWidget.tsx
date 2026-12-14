import React, { useEffect, useRef } from 'react';
import '@cap.js/widget';

interface Props {
	endpoint?: string;
	resetKey?: number;
	onSolve: (token: string) => void;
	onReset?: () => void;
	onError?: (message: string) => void;
}

export function CapWidget({
	endpoint = '/api/cap/',
	resetKey = 0,
	onSolve,
	onReset,
	onError,
}: Props) {
	const hostRef = useRef<HTMLDivElement>(null);
	const widgetRef = useRef<HTMLElement | null>(null);

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		host.innerHTML = '';

		const el = document.createElement('cap-widget');
		el.setAttribute('data-cap-api-endpoint', endpoint);
		el.setAttribute('data-cap-i18n-initial-state', '点击完成人机验证');
		el.setAttribute('data-cap-i18n-verifying-label', '正在验证…');
		el.setAttribute('data-cap-i18n-solved-label', '验证通过');
		el.setAttribute('data-cap-i18n-error-label', '验证失败，请重试');

		const handleSolve = (e: Event) => {
			const detail = (e as CustomEvent<{ token?: string }>).detail;
			if (detail?.token) onSolve(detail.token);
		};
		const handleReset = () => onReset?.();
		const handleError = (e: Event) => {
			const detail = (e as CustomEvent<{ message?: string }>).detail;
			onError?.(detail?.message || '验证出错，请重试');
		};

		el.addEventListener('solve', handleSolve);
		el.addEventListener('reset', handleReset);
		el.addEventListener('error', handleError);

		host.appendChild(el);
		widgetRef.current = el;

		return () => {
			el.removeEventListener('solve', handleSolve);
			el.removeEventListener('reset', handleReset);
			el.removeEventListener('error', handleError);
			host.innerHTML = '';
			widgetRef.current = null;
		};
	}, [endpoint, resetKey]);

	return <div ref={hostRef} className="adm-cap-wrap" />;
}
