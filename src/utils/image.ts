/**
 * Client-side PNG/JPEG -> WebP compression before uploading to R2.
 * - Preserves GIF/SVG/WebP/AVIF and non-image files as-is.
 * - Caps max edge at 2560px (never upscales).
 * - Only replaces original if the WebP result is actually smaller.
 */

const MAX_EDGE = 2560;
const MAX_LONG_HEIGHT = 12000;
const WEBP_QUALITY = 0.85;

export async function compressImageToWebP(file: File): Promise<File> {
	if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
		return file;
	}
	if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
		return file;
	}

	try {
		const bitmap = await createImageBitmap(file);
		let width = bitmap.width;
		let height = bitmap.height;
		// For tall long screenshots (e.g. Steam annual recap), only cap width so text stays sharp.
		const isTallScreenshot = height > width * 2;
		if (isTallScreenshot) {
			if (width > MAX_EDGE) {
				const scale = MAX_EDGE / width;
				width = Math.round(width * scale);
				height = Math.round(height * scale);
			}
			if (height > MAX_LONG_HEIGHT) {
				bitmap.close();
				return file;
			}
		} else if (width > MAX_EDGE || height > MAX_EDGE) {
			const scale = MAX_EDGE / Math.max(width, height);
			width = Math.round(width * scale);
			height = Math.round(height * scale);
		}

		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) {
			bitmap.close();
			return file;
		}
		ctx.drawImage(bitmap, 0, 0, width, height);
		bitmap.close();

		const blob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, 'image/webp', WEBP_QUALITY),
		);
		if (!blob || blob.type !== 'image/webp' || blob.size >= file.size) {
			return file;
		}

		const baseName = file.name.replace(/\.(png|jpe?g)$/i, '') || 'image';
		return new File([blob], `${baseName}.webp`, {
			type: 'image/webp',
			lastModified: file.lastModified,
		});
	} catch {
		return file;
	}
}
