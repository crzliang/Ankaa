import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = process.env.API_PORT || '9090';

export default defineConfig({
	plugins: [react()],
	server: {
		port: 5173,
		proxy: {
			'/api': {
				target: `http://localhost:${apiPort}`,
				changeOrigin: true,
			},
			'/media': {
				target: `http://localhost:${apiPort}`,
				changeOrigin: true,
				rewrite: (p) => `/api${p}`,
			},
			'/rss.xml': {
				target: `http://localhost:${apiPort}/api/rss.xml`,
				changeOrigin: true,
				rewrite: () => '',
			},
		},
	},
	build: {
		outDir: 'dist',
		sourcemap: false,
	},
});
