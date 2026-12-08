// Inline SVG icons (white silhouettes, fill = currentColor). Weapon icons use a 92x28 box.
const svg = (vb, body) => `<svg viewBox="${vb}" fill="currentColor" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  // Assault rifle, muzzle to the right.
  mg: svg('0 0 92 28',
    '<path d="M1 8h17v8H9l-4 5H1z"/>' +
    '<path d="M17 7h31v9H17z"/>' +
    '<path d="M21 4h12v3H21z"/>' +
    '<path d="M24 16h7l-3 9h-7z"/>' +
    '<path d="M36 16h7l3 10h-7z"/>' +
    '<path d="M48 8.5h21v7H48z"/>' +
    '<path d="M69 10.5h22v3H69z"/>' +
    '<path d="M85 7h2.5v4H85z"/>'),
  // Rocket, nose to the left.
  rocket: svg('0 0 92 28',
    '<path d="M3 14 19 7.5h52v13H19z"/>' +
    '<path d="M64 7.5 76 2h6l-5 5.5zM64 20.5 76 26h6l-5-5.5z"/>' +
    '<path d="M71 9.5h12v9H71z"/>' +
    '<path d="M84 11h5v6h-5z"/>'),
  // Spiked land mine.
  mine: svg('0 0 92 28',
    '<circle cx="46" cy="16" r="9.5"/>' +
    '<path d="M42.5 2.5h7v5h-7z"/>' +
    '<path d="M28 14h9v4h-9zM55 14h9v4h-9z"/>'),
  // Shuriken (spikes), centre hole.
  spikes: svg('0 0 92 28',
    '<path fill-rule="evenodd" d="M46.0 1.0L48.5 11.5L59.0 14.0L48.5 16.5L46.0 27.0L43.5 16.5L33.0 14.0L43.5 11.5zM48.6 14a2.6 2.6 0 1 0-5.2 0a2.6 2.6 0 1 0 5.2 0z"/>'),
  // Nitro bottle, nozzle to the right.
  nitro: svg('0 0 92 28',
    '<path d="M2 9h4v10H2z"/>' +
    '<path d="M9 6h46a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/>' +
    '<path d="M57 6.5 74 14 57 21.5z"/>'),
  warning: svg('0 0 24 24',
    '<path d="M12 2.5 23 21.5H1z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>' +
    '<path d="M10.8 9h2.4l-.4 6.5h-1.6zM10.7 17.2h2.6v2.4h-2.6z"/>'),
  repair: svg('0 0 24 24',
    '<path d="M21.5 6.2a5.5 5.5 0 0 1-7.4 6.3L6.4 20.2a2.3 2.3 0 0 1-3.2-3.2l7.7-7.7a5.5 5.5 0 0 1 6.3-7.4l-3.3 3.3.8 3.1 3.1.8z"/>'),
  ammo: svg('0 0 24 24',
    '<path d="M4 9c0-3 1.5-6 2.5-6S9 6 9 9v12H4zM9.75 9c0-3 1.5-6 2.5-6s2.5 3 2.5 6v12h-5zM15.5 9c0-3 1.5-6 2.5-6s2.5 3 2.5 6v12h-5z"/>'),
};
