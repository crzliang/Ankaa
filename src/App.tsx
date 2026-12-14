import React from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { SiteProvider } from './context/SiteContext';
import { HomePage } from './pages/HomePage';
import { TimelinePage } from './pages/TimelinePage';
import { CategoriesPage, TagsPage } from './pages/TaxonomyPages';
import { MoviesPage } from './pages/MoviesPage';
import { GamesPage } from './pages/GamesPage';
import { TravelPage } from './pages/TravelPage';
import { FriendsPage } from './pages/FriendsPage';
import { AboutPage } from './pages/AboutPage';
import { AdminPage } from './pages/AdminPage';
import { PostDetailPage } from './pages/PostDetailPage';

export function App() {
	return (
		<SiteProvider>
			<BrowserRouter>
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
			</BrowserRouter>
		</SiteProvider>
	);
}
