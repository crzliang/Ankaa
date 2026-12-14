import citiesData from '../data/travel/cities.json';
import chinaGeoData from '../data/travel/china.json';
import type { TravelMode, TravelRoute, TravelYearGroup } from './api';

export const MAP_WIDTH = 760;
export const MAP_HEIGHT = 580;
const MIN_LNG = 73.5;
const MAX_LNG = 135.0;
const MIN_LAT = 17.5;
const MAX_LAT = 53.8;
const MAP_PADDING = 18;
const ROUTE_BEND_RATIO = 0.18;
const ROUTE_BEND_MAX = Math.min(MAP_WIDTH, MAP_HEIGHT) * 0.24;

export interface City {
	name: string;
	lng: number;
	lat: number;
	province: string;
}

export const cities = citiesData as Record<string, City>;

export const travelModes: Record<TravelMode, { label: string; color: string; dash?: string }> = {
	crh: { label: '高铁', color: '#4f86c6' },
	train: { label: '普速', color: '#8a6cb0' },
	flight: { label: '飞机', color: '#c96a57', dash: '7 5' },
	car: { label: '汽车', color: '#619f68', dash: '1 6' },
	motorcycle: { label: '摩托', color: '#cb973f' },
};

export interface GeoJsonFeatureCollection {
	type: 'FeatureCollection';
	features: Array<{
		properties?: { name?: string; adcode?: number };
		geometry: {
			type: 'Polygon' | 'MultiPolygon';
			coordinates: number[][][] | number[][][][];
		};
	}>;
}

const chinaGeo = chinaGeoData as unknown as GeoJsonFeatureCollection;

export interface GeoBounds {
	minLng: number;
	maxLng: number;
	minLat: number;
	maxLat: number;
}

export type Projector = (lng: number, lat: number) => [number, number];

export interface ProjectedCity {
	name: string;
	province: string;
	x: number;
	y: number;
}

export interface ProjectedSegment {
	id: string;
	from: string;
	to: string;
	mode: TravelMode;
	modeLabel: string;
	color: string;
	dash?: string;
	dates: string[];
	note: string;
	path: string;
}

export interface TravelScopeView {
	id: string;
	label: string;
	segments: ProjectedSegment[];
	cities: ProjectedCity[];
	mapPaths: string[];
}

export interface TravelYearView {
	year: number;
	scopes: TravelScopeView[];
}

function projectCountry(lng: number, lat: number): [number, number] {
	const innerW = MAP_WIDTH - MAP_PADDING * 2;
	const innerH = MAP_HEIGHT - MAP_PADDING * 2;
	const x = MAP_PADDING + ((lng - MIN_LNG) / (MAX_LNG - MIN_LNG)) * innerW;
	const y = MAP_PADDING + ((MAX_LAT - lat) / (MAX_LAT - MIN_LAT)) * innerH;
	return [x, y];
}

function makeProjector(bounds: GeoBounds): Projector {
	const innerW = MAP_WIDTH - MAP_PADDING * 2;
	const innerH = MAP_HEIGHT - MAP_PADDING * 2;
	const spanLng = Math.max(bounds.maxLng - bounds.minLng, 1e-6);
	const spanLat = Math.max(bounds.maxLat - bounds.minLat, 1e-6);
	const scale = Math.min(innerW / spanLng, innerH / spanLat);
	const offsetX = (MAP_WIDTH - spanLng * scale) / 2;
	const offsetY = (MAP_HEIGHT - spanLat * scale) / 2;
	return (lng, lat) => [
		offsetX + (lng - bounds.minLng) * scale,
		offsetY + (bounds.maxLat - lat) * scale,
	];
}

function ringToPath(ring: number[][], project: Projector): string {
	return (
		ring
			.map(([lng, lat], idx) => {
				const [x, y] = project(lng, lat);
				return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
			})
			.join('') + 'Z'
	);
}

function eachRing(
	geometry: GeoJsonFeatureCollection['features'][number]['geometry'],
	visit: (ring: number[][]) => void,
) {
	if (geometry.type === 'Polygon') {
		for (const ring of geometry.coordinates as number[][][]) visit(ring);
	} else {
		for (const poly of geometry.coordinates as number[][][][]) {
			for (const ring of poly) visit(ring);
		}
	}
}

let cachedChinaPaths: string[] | null = null;
export function getChinaPaths(): string[] {
	if (cachedChinaPaths) return cachedChinaPaths;
	const paths: string[] = [];
	for (const f of chinaGeo.features) {
		eachRing(f.geometry, (ring) => {
			paths.push(ringToPath(ring, projectCountry));
		});
	}
	cachedChinaPaths = paths;
	return paths;
}

function getProvinceFeature(province: string) {
	return chinaGeo.features.find((f) => f.properties?.name?.startsWith(province));
}

function getProvinceBoundsAndPaths(province: string): { projector: Projector; paths: string[] } | null {
	const feat = getProvinceFeature(province);
	if (!feat) return null;
	const box: GeoBounds = { minLng: Infinity, maxLng: -Infinity, minLat: Infinity, maxLat: -Infinity };
	eachRing(feat.geometry, (ring) => {
		for (const [lng, lat] of ring) {
			box.minLng = Math.min(box.minLng, lng);
			box.maxLng = Math.max(box.maxLng, lng);
			box.minLat = Math.min(box.minLat, lat);
			box.maxLat = Math.max(box.maxLat, lat);
		}
	});
	const projector = makeProjector(box);
	const paths: string[] = [];
	eachRing(feat.geometry, (ring) => {
		paths.push(ringToPath(ring, projector));
	});
	return { projector, paths };
}

function projectSegments(routes: TravelRoute[], projector: Projector): {
	segments: ProjectedSegment[];
	cities: ProjectedCity[];
} {
	const cityMap = new Map<string, ProjectedCity>();
	const pairCount = new Map<string, number>();
	const segments: ProjectedSegment[] = [];

	for (const rt of routes) {
		const fromC = cities[rt.from_city];
		const toC = cities[rt.to_city];
		if (!fromC || !toC) continue;

		const [x1, y1] = projector(fromC.lng, fromC.lat);
		const [x2, y2] = projector(toC.lng, toC.lat);
		cityMap.set(fromC.name, { name: fromC.name, province: fromC.province, x: x1, y: y1 });
		cityMap.set(toC.name, { name: toC.name, province: toC.province, x: x2, y: y2 });

		const key = [rt.from_city, rt.to_city].sort().join('::');
		const idx = pairCount.get(key) ?? 0;
		pairCount.set(key, idx + 1);

		const dx = x2 - x1;
		const dy = y2 - y1;
		const dist = Math.hypot(dx, dy) || 1;
		const dir = rt.curve === -1 ? -1 : idx % 2 === 0 ? 1 : -1;
		const bend = Math.min(dist * ROUTE_BEND_RATIO * (1 + Math.floor(idx / 2) * 0.45), ROUTE_BEND_MAX);
		const cx = (x1 + x2) / 2 - (dy / dist) * bend * dir;
		const cy = (y1 + y2) / 2 + (dx / dist) * bend * dir;

		const meta = travelModes[rt.mode] ?? travelModes.crh;
		segments.push({
			id: `${rt.year}-${rt.mode}-${rt.from_city}-${rt.to_city}-${idx}`,
			from: rt.from_city,
			to: rt.to_city,
			mode: rt.mode,
			modeLabel: meta.label,
			color: meta.color,
			dash: meta.dash,
			dates: rt.dates ?? [],
			note: rt.note ?? '',
			path: `M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`,
		});
	}

	return { segments, cities: [...cityMap.values()] };
}

export function buildTravelViews(years: TravelYearGroup[]): TravelYearView[] {
	const chinaPaths = getChinaPaths();

	return years.map(({ year, segments }) => {
		const crossProvince: TravelRoute[] = [];
		const byProvince = new Map<string, TravelRoute[]>();

		for (const seg of segments) {
			const c1 = cities[seg.from_city];
			const c2 = cities[seg.to_city];
			if (!c1 || !c2) continue;
			if (c1.province === c2.province) {
				const list = byProvince.get(c1.province) ?? [];
				list.push(seg);
				byProvince.set(c1.province, list);
			} else {
				crossProvince.push(seg);
			}
		}

		const scopes: TravelScopeView[] = [];
		const countryProj = projectSegments(crossProvince.length > 0 ? crossProvince : segments, projectCountry);
		scopes.push({
			id: 'china',
			label: '全国',
			segments: countryProj.segments,
			cities: countryProj.cities,
			mapPaths: chinaPaths,
		});

		for (const [prov, provRoutes] of byProvince.entries()) {
			const provGeo = getProvinceBoundsAndPaths(prov);
			if (!provGeo) continue;
			const p = projectSegments(provRoutes, provGeo.projector);
			scopes.push({
				id: prov,
				label: `${prov}省内`,
				segments: p.segments,
				cities: p.cities,
				mapPaths: provGeo.paths,
			});
		}

		return { year, scopes };
	});
}
