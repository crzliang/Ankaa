import React from 'react';
import { useSite } from '../context/SiteContext';

export function PinBadge() {
	return <span className="pin-badge">置顶</span>;
}

export function AiBadge() {
	return <span className="ai-badge">✦ 含 AI 生成内容</span>;
}

export function LicenseNotice() {
	const { siteConfig } = useSite();
	if (!siteConfig.license_name) return null;
	return (
		<span className="license-notice">
			{siteConfig.license_url ? (
				<a href={siteConfig.license_url} target="_blank" rel="noopener noreferrer">
					{siteConfig.license_name}
				</a>
			) : (
				siteConfig.license_name
			)}
		</span>
	);
}
