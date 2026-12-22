# Filen Comics download worker

This service runs separately from the Vercel frontend.

## Railway setup

- Deploy this repository to a dedicated Railway service.
- Set the service root directory to `/downloader`.
- Use the included Dockerfile.
- Generate a public Railway domain. The service listens on Railway's `PORT`.
- Set `VITE_DOWNLOADER_URL` in the Vercel project to that domain, then redeploy the frontend.

## Data flow

1. The browser searches through the Railway worker.
2. The browser requests the selected archive directly from Railway.
3. Railway streams the archive to the browser without saving it to disk.
4. The browser uploads the resulting File directly to Filen using the user's existing Filen session.

The Vercel frontend does not proxy archive bytes. Uvicorn access logging is disabled and the worker does not intentionally log search terms, post URLs, filenames, or archive contents. Railway infrastructure, GetComics, and external file hosts may still keep their own operational logs.

The worker only accepts GetComics post URLs for downloads, limits request rates, follows redirects with public-host checks, and exposes CORS only to the Filen Comics site and local development.
