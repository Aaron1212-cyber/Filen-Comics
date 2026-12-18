# Filen Comics

A mobile-first web comic reader prototype for browsing CBZ and CBR comics stored in Filen.

## Features
- Filen sign-in through the official SDK in the browser
- Folder browsing and CBZ/CBR filtering
- In-browser archive extraction and page reader
- Touch navigation, page scrubber, responsive iPhone/iPad layout
- PWA metadata for Home Screen installation

## Status
Prototype 0.1. Authentication, SDK browser compatibility, archive worker/WASM loading, and iOS Safari behavior still require build and device testing. Large archives are currently read into browser memory before extraction; this is not yet a streaming reader.

## Local development
Requires Node.js 20+.

```sh
npm install
npm run dev
npm run build
```

Use a trusted HTTPS deployment. No custom backend is included; credentials are handled in the browser and are not intentionally sent to an application server. Do not enter Filen credentials on an untrusted deployment.
