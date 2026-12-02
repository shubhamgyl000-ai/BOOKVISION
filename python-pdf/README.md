# BookVerse Python PDF Engine

Private FastAPI microservice for PDF inspection and page preview rendering.

## Run locally

```bash
cd python-pdf
python -m venv .venv
# Windows: .venv\\Scripts\\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
# Set BOOKVERSE_PDF_API_KEY to a long random secret
uvicorn main:app --reload --port 8001
```

## Endpoints

- `GET /health` — service health (no secret required).
- `POST /inspect` — multipart field `file`; requires `X-API-Key`. Returns page count, metadata and page dimensions.
- `POST /preview?page=1&scale=1.5` — multipart field `file`; requires `X-API-Key`. Returns a PNG preview of the requested original page.

Set `BOOKVERSE_PDF_API_KEY` on the host to a long random value. Keep this service private and call it only from the Node.js API. Never put this key in browser JavaScript. This service is not yet wired into the Node API; configure and integrate it server-to-server before using these endpoints in production.
