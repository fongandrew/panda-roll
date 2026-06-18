/// <reference lib="webworker" />

// VERSION and PRECACHE are regenerated from the shipped bundle by
// scripts/prepare-sw.js (run from `npm run build` against dist/). Don't hand
// edit the list — touch any other file to force a fresh hash.
const VERSION = 'dev';
const CACHE = `panda-roll-${VERSION}`;

const PRECACHE = [
	'./',
	'./index.html',
];

self.addEventListener('install', (event) => {
	// `cache: 'reload'` bypasses the browser HTTP cache during install so the
	// SW always precaches fresh bytes — defends against stale assets sneaking
	// in via long-lived HTTP cache headers.
	const requests = PRECACHE.map((url) => new Request(url, { cache: 'reload' }));
	event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
	self.skipWaiting();
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
			)
			.then(() => self.clients.claim()),
	);
});

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;

	event.respondWith(
		caches.match(request).then((cached) => {
			if (cached) return cached;
			return fetch(request)
				.then((response) => {
					if (response && (response.ok || response.type === 'opaque')) {
						const copy = response.clone();
						caches.open(CACHE).then((cache) => cache.put(request, copy));
					}
					return response;
				})
				.catch(() => {
					if (request.mode === 'navigate') return caches.match('./index.html');
					return Response.error();
				});
		}),
	);
});
