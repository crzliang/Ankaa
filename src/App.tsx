import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { SiteProvider } from './context/SiteContext';
import { HomePage } from './pages/HomePage';

const TimelinePage = lazy(() => import('./pages/TimelinePage').then((m) => ({ default: m.TimelinePage })));
const CategoriesPage = lazy(() => import('./pages/TaxonomyPages').then((m) => ({ default: m.CategoriesPage })));
const TagsPage = lazy(() => import('./pages/TaxonomyPages').then((m) => ({ default: m.TagsPage })));
const MoviesPage = lazy(() => import('./pages/MoviesPage').then((m) => ({ default: m.MoviesPage })));
const GamesPage = lazy(() => import('./pages/GamesPage').then((m) => ({ default: m.GamesPage })));
const TravelPage = lazy(() => import('./pages/TravelPage').then((m) => ({ default: m.TravelPage })));
const FriendsPage = lazy(() => import('./pages/FriendsPage').then((m) => ({ default: m.FriendsPage })));
const AboutPage = lazy(() => import('./pages/AboutPage').then((m) => ({ default: m.AboutPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const PostDetailPage = lazy(() => import('./pages/PostDetailPage').then((m) => ({ default: m.PostDetailPage })));

function RouteFallback() {
	return (
		<div className="site">
			<main className="site-main page">
				<p className="empty">加载中…</p>
			</main>
		</div>
	);
}

export function App() {
	return (
		<SiteProvider>
			<BrowserRouter>
				<Suspense fallback={<RouteFallback />}>
					<Routes>
						<Route path="/" element={<HomePage />} />
						<Route path="/timeline" element={<TimelinePage />} />
						<Route path="/categories" element={<CategoriesPage />} />
						<Route path="/categories/:category" element={<CategoriesPage />} />
						<Route path="/tags" element={<TagsPage />} />
						<Route path="/tags/:tag" element={<TagsPage />} />
						<Route path="/movies" element={<MoviesPage />} />
						<Route path="/games" element={<GamesPage />} />
						<Route path="/travel" element={<TravelPage />} />
						<Route path="/travel/:year" element={<TravelPage />} />
						<Route path="/friends" element={<FriendsPage />} />
						<Route path="/about" element={<AboutPage />} />
						<Route path="/admin/*" element={<AdminPage />} />
						<Route path="*" element={<PostDetailPage />} />
					</Routes>
				</Suspense>
			</BrowserRouter>
		</SiteProvider>
	);
}
