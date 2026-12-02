# BookVerse

**Your books. Your world.** A responsive digital-book publishing interface inspired by modern flipbook platforms.

## Features in this starter
- Upload a PDF (up to 30 MB) and add a title, price and visibility.
- Local library with search, reader panel, PDF download and share-link copy.
- Reader controls for hardcover styling, page shadow, page-turn sound, and three backgrounds.
- Lightweight local analytics for book opens, page turns and downloads.
- Responsive black/white/grey design with a theme toggle.

## Run locally
No build step is required.

1. Clone this repository.
2. Open `index.html` in a modern browser, or run a local static server:
   ```bash
   python -m http.server 8000
   ```
3. Visit `http://localhost:8000`.

## Important implementation limits
This repository currently contains a **front-end starter/demo**, not a production publishing/payment service:
- Books and analytics are stored in the current browser's `localStorage`; they are not shared across devices or users.
- Share links are local demo links and will not retrieve another visitor's book until a backend and file storage are connected.
- UPI checkout is not enabled. For real payments, integrate an RBI-compliant payment provider that supports UPI and verify signed payment webhooks on the server before granting access. Never unlock a paid book based only on a screenshot or client-side flag.
- Login, admin roles, server-side access control, cloud storage, PDF.js page rendering, and production DRM/watermarking still need backend implementation.
- The current reader is a visual prototype; it does not yet render each uploaded PDF page as a true two-page flipbook. Add PDF.js (or a dedicated page-flip library) for that stage.

## Suggested production architecture
- Frontend: HTML/CSS/JavaScript (or React).
- API: Node.js + Express.
- Database: PostgreSQL.
- File storage: private object storage with signed URLs.
- Authentication: secure sessions, password hashing, optional 2FA.
- Payments: UPI-enabled provider + server-side webhook verification.
- Analytics: consent-aware, aggregated event collection.

## Security
Do not commit API keys, payment secrets, passwords, or private customer data. Configure secrets through environment variables on the server. A static GitHub Pages deployment cannot safely process payments or protect paid PDFs by itself.

## Deploy
The static interface can be hosted with GitHub Pages. Enable it in **Settings → Pages → Deploy from a branch → main → /(root)**. This publishes only the front-end demo, not the production backend features above.
