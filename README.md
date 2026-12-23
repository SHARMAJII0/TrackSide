# TrackSide

> Your private pit wall for every drive, litre and kilometre.

[![Deploy to GitHub Pages](https://github.com/SHARMAJII0/trackside/actions/workflows/deploy.yml/badge.svg)](https://github.com/SHARMAJII0/trackside/actions/workflows/deploy.yml)
[![Live app](https://img.shields.io/badge/Live%20app-TrackSide-d9261f?logo=googlechrome&logoColor=white)](https://sharmajii0.github.io/trackside/)
[![PWA](https://img.shields.io/badge/Installable-PWA-34d399?logo=pwa&logoColor=white)](https://sharmajii0.github.io/trackside/)

**[Open TrackSide](https://sharmajii0.github.io/trackside/)** · Add it to your phone’s home screen for an app-like experience.

TrackSide is a local-first vehicle logbook. Record GPS drives, save fuel fill-ups, scan receipts and odometers, and see the mileage and running costs that matter—without an account or a server.

## Why TrackSide?

- **Private by design** — trips, photos and fuel data stay in your browser on your device.
- **Built for the road** — record routes with live GPS status and clear signal diagnostics.
- **Fuel data that earns its keep** — track full and partial fills, mileage, cost per kilometre and estimated range.
- **Scan, then confirm** — use on-device OCR to pull details from odometer and receipt photos before saving.
- **Installable and resilient** — works as a Progressive Web App with offline support for saved data.
- **Own your history** — export and import a full local backup whenever you need it.

## What you can do

| Area | Highlights |
| --- | --- |
| Garage | Manage cars, bikes and other vehicles independently. |
| Drives | GPS route recording, distance, top speed, stops and trip history. |
| Fuel | Receipt and odometer scanning, fill-up history and mileage calculations. |
| Insights | Mileage trends, fuel spend, price history, range and cost per kilometre. |
| Settings | Switch mileage units, install the app, and export/import your data. |

## Use it on your phone

1. Open **[sharmajii0.github.io/trackside](https://sharmajii0.github.io/trackside/)** in Chrome, Safari, or another modern browser.
2. Create your first vehicle.
3. Use your browser’s **Add to Home Screen** / **Install app** action.
4. Allow location access only when you choose to record a drive.

> **Data note:** browser storage can be cleared by the operating system or browser. Export a backup from Settings regularly, especially before switching phones or clearing browser data.

## Run locally

**Prerequisites:** Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open the address Vite prints, usually `http://localhost:5173`.

### Production build

```bash
npm run build
```

### GitHub Pages build

```bash
npm run build:pages
```

Pushes to `main` deploy through GitHub Actions. The Pages build uses `/trackside/` as its base path.

## Technology

- React + TypeScript + Vite
- Dexie / IndexedDB for local storage
- Leaflet and OpenStreetMap for route maps
- Browser Geolocation API for drive recording
- Tesseract.js loaded on demand for receipt and odometer OCR
- `vite-plugin-pwa` for installation and offline caching

## Privacy and permissions

TrackSide has no sign-in, analytics, or application server. Your logbook is stored locally in IndexedDB. Location is requested only when starting a drive. Receipt and odometer photos are stored locally with your fill-up record. Map tiles and the initial OCR engine download require a connection; saved records and calculations remain available offline.

## Contributing

Ideas and fixes are welcome. Please open an issue describing the change before submitting a substantial pull request, and make sure `npm run build` passes.

## License

No license has been selected yet. Until one is added, the repository code is not automatically licensed for reuse.
