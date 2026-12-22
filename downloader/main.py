import ipaddress
import os
import re
import socket
import time
from collections import defaultdict, deque
from pathlib import PurePosixPath
from urllib.parse import quote_plus, unquote, urljoin, urlparse

import requests
from bs4 import BeautifulSoup
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from playwright.sync_api import sync_playwright

BASE_URL = "https://getcomics.org"
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; FilenComicsDownloader/1.0)"}
ALLOWED_ORIGINS = {
    "https://filen-comics.vercel.app",
    "https://filen-comics-git-feature-rail-793894-aaronruppe7-2516s-projects.vercel.app",
    "https://filen-comics-di5jvnf6b-aaronruppe7-2516s-projects.vercel.app",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
}
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(ALLOWED_ORIGINS),
    allow_origin_regex=r"https://filen-comics-[a-z0-9-]+-aaronruppe7-2516s-projects\\.vercel\\.app",
    allow_methods=["GET"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

# Small in-memory limits keep the public browser-facing worker from being abused.
requests_by_ip = defaultdict(deque)
def rate_limit(request: Request, bucket: str, limit: int, window: int = 3600):
    ip = request.client.host if request.client else "unknown"
    now = time.time()
    q = requests_by_ip[f"{ip}:{bucket}"]
    while q and now - q[0] > window:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(429, "Too many requests. Please try again later.")
    q.append(now)

def clean(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()

def validate_getcomics_url(value: str) -> str:
    parsed = urlparse(value)
    if parsed.scheme != "https" or parsed.hostname not in {"getcomics.org", "www.getcomics.org"}:
        raise HTTPException(400, "Only GetComics post links are accepted.")
    return value

def public_host(url: str) -> bool:
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    try:
        addresses = socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)
        return bool(addresses) and all(
            ipaddress.ip_address(item[4][0]).is_global for item in addresses
        )
    except Exception:
        return False

def safe_get(session: requests.Session, url: str, stream: bool = False):
    # Follow redirects manually so a redirect cannot make the worker fetch private
    # network addresses or local services.
    current = url
    for _ in range(8):
        if not public_host(current):
            raise HTTPException(400, "The download host is not allowed.")
        response = session.get(current, stream=stream, timeout=(15, 60), allow_redirects=False)
        if response.is_redirect or response.is_permanent_redirect:
            location = response.headers.get("location")
            response.close()
            if not location:
                raise HTTPException(502, "The download host returned an invalid redirect.")
            current = urljoin(current, location)
            continue
        response.raise_for_status()
        return response
    raise HTTPException(502, "Too many redirects while resolving the download.")

def search_posts(query: str, page: int = 1):
    session = requests.Session()
    session.headers.update(HEADERS)
    url = f"{BASE_URL}/page/{page}/?s={quote_plus(query)}"
    response = safe_get(session, url)
    soup = BeautifulSoup(response.text, "html.parser")
    results = []
    for article in soup.select("article"):
        anchor = article.select_one("h1 a, h2 a")
        if not anchor or not anchor.get("href"):
            continue
        post_url = urljoin(BASE_URL, anchor["href"])
        if urlparse(post_url).hostname not in {"getcomics.org", "www.getcomics.org"}:
            continue
        results.append({"title": clean(anchor.get_text(" ", strip=True)), "url": post_url})
    return results

def extract_download_links(post_url: str):
    session = requests.Session()
    session.headers.update(HEADERS)
    response = safe_get(session, validate_getcomics_url(post_url))
    soup = BeautifulSoup(response.text, "html.parser")
    preferred, fallback = [], []
    for anchor in soup.find_all("a", href=True):
        href = urljoin(post_url, anchor["href"])
        text = clean(anchor.get_text(" ", strip=True)).upper()
        if "/dls/" not in href and "/dlds/" not in href:
            continue
        if any(mirror in text for mirror in ("PIXELDRAIN", "MEDIAFIRE")):
            preferred.append(href)
        elif text in ("DOWNLOAD NOW", "DIRECT DOWNLOAD"):
            fallback.append(href)
    return preferred + fallback

def resolve_download_url(url: str):
    session = requests.Session()
    session.headers.update(HEADERS)
    try:
        response = safe_get(session, url, stream=True)
        final_url = response.url
        content_type = response.headers.get("content-type", "").lower()
        disposition = response.headers.get("content-disposition", "").lower()
        if "pixeldrain.com/u/" in final_url:
            file_id = final_url.rstrip("/").split("/")[-1]
            response.close()
            return f"https://pixeldrain.com/api/file/{file_id}"
        is_file = (
            "attachment" in disposition
            or any(t in content_type for t in (
                "application/octet-stream", "application/x-cb",
                "application/zip", "application/vnd.rar"
            ))
            or urlparse(final_url).path.lower().endswith((".cbz", ".cbr", ".zip", ".rar"))
        )
        response.close()
        if is_file:
            return final_url
    except Exception:
        pass

    # Some GetComics mirrors only expose their real download URL after JS runs.
    if not public_host(url):
        return None
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            context = browser.new_context(accept_downloads=True)
            page = context.new_page()
            def guard_route(route):
                if public_host(route.request.url):
                    route.continue_()
                else:
                    route.abort()
            page.route("**/*", guard_route)
            captured = {"url": None}
            page.on("download", lambda download: captured.update(url=download.url))
            page.goto(url, wait_until="domcontentloaded", timeout=45000)
            for _ in range(24):
                if captured["url"]:
                    break
                if "pixeldrain.com/u/" in page.url:
                    file_id = page.url.rstrip("/").split("/")[-1]
                    captured["url"] = f"https://pixeldrain.com/api/file/{file_id}"
                    break
                page.wait_for_timeout(500)
            resolved = captured["url"]
            browser.close()
            if resolved and public_host(resolved):
                return resolved
    except Exception:
        return None
    return None

@app.get("/health")
def health():
    return {"ok": True}

@app.get("/api/search")
def search(request: Request, q: str = Query(min_length=2, max_length=120), page: int = Query(1, ge=1, le=20)):
    rate_limit(request, "search", 40)
    try:
        return {"results": search_posts(q, page)}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(502, "Search is temporarily unavailable.")

@app.get("/api/download")
def download(request: Request, post_url: str = Query(min_length=12, max_length=1000)):
    rate_limit(request, "download", 8)
    post_url = validate_getcomics_url(post_url)
    links = extract_download_links(post_url)
    if not links:
        raise HTTPException(404, "No download links were found for this post.")

    resolved = None
    for link in links[:6]:
        resolved = resolve_download_url(link)
        if resolved:
            break
    if not resolved:
        raise HTTPException(502, "Could not resolve a working download link. Try another result or mirror.")

    session = requests.Session()
    session.headers.update(HEADERS)
    upstream = safe_get(session, resolved, stream=True)
    disposition = upstream.headers.get("content-disposition", "")
    match = re.search(r'filename="?([^";]+)', disposition, re.I)
    filename = unquote(match.group(1)).strip('"') if match else PurePosixPath(urlparse(upstream.url).path).name
    filename = re.sub(r'[\\/:*?"<>|\r\n]', "", filename).strip(" .")
    if not filename or not filename.lower().endswith((".cbz", ".cbr")):
        filename = (filename or "comic") + ".cbz"
    headers = {
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    }
    if upstream.headers.get("content-length"):
        headers["Content-Length"] = upstream.headers["content-length"]

    def stream():
        try:
            for chunk in upstream.iter_content(chunk_size=1024 * 512):
                if chunk:
                    yield chunk
        finally:
            upstream.close()

    return StreamingResponse(stream(), media_type="application/octet-stream", headers=headers)
