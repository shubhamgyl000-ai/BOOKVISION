import os
import hmac
import fitz
from fastapi import FastAPI, UploadFile, File, Header, HTTPException, Query
from fastapi.responses import Response

app = FastAPI(title="BookVerse PDF Engine", version="1.0.0")
API_KEY = os.getenv("BOOKVERSE_PDF_API_KEY", "")

def authorize(key: str | None):
    if not API_KEY:
        raise HTTPException(status_code=503, detail="PDF service API key is not configured")
    if not key or not hmac.compare_digest(key, API_KEY):
        raise HTTPException(status_code=401, detail="Unauthorized")

@app.get("/health")
def health():
    return {"ok": True, "service": "BookVerse PDF Engine"}

async def read_pdf(file: UploadFile) -> bytes:
    data = await file.read(30 * 1024 * 1024 + 1)
    if len(data) > 30 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="PDF must be 30 MB or smaller")
    try:
        doc = fitz.open(stream=data, filetype="pdf")
        if doc.is_encrypted:
            doc.close()
            raise HTTPException(status_code=422, detail="Password-protected PDFs are not supported")
        doc.close()
        return data
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=422, detail="The uploaded file is not a readable PDF")

@app.post("/inspect")
async def inspect_pdf(file: UploadFile = File(...), x_api_key: str | None = Header(default=None)):
    authorize(x_api_key)
    if file.content_type != "application/pdf" and not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Upload a PDF file")
    data = await read_pdf(file)
    doc = fitz.open(stream=data, filetype="pdf")
    meta = doc.metadata or {}
    result = {
        "filename": file.filename,
        "pages": len(doc),
        "title": meta.get("title") or "",
        "author": meta.get("author") or "",
        "subject": meta.get("subject") or "",
        "page_sizes": [
            {"page": i + 1, "width": round(p.rect.width, 2), "height": round(p.rect.height, 2)}
            for i, p in enumerate(doc)
        ]
    }
    doc.close()
    return result

@app.post("/preview")
async def preview_pdf(
    file: UploadFile = File(...),
    page: int = Query(default=1, ge=1),
    scale: float = Query(default=1.5, ge=0.5, le=3.0),
    x_api_key: str | None = Header(default=None)
):
    authorize(x_api_key)
    data = await read_pdf(file)
    doc = fitz.open(stream=data, filetype="pdf")
    if page > len(doc):
        doc.close()
        raise HTTPException(status_code=404, detail="Page does not exist")
    pix = doc[page - 1].get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
    png = pix.tobytes("png")
    doc.close()
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "no-store"})
