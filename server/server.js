require('dotenv').config();
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const { Pool } = require('pg');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const cors = require('cors');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false });
const uploadsDir = path.join(__dirname, 'private-uploads');
fs.mkdirSync(uploadsDir, { recursive: true });
const frontend = process.env.FRONTEND_URL || 'http://localhost:8000';
const production = process.env.NODE_ENV === 'production';

if (!process.env.SESSION_SECRET) throw new Error('SESSION_SECRET is required');
if (production && (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET)) console.warn('Google OAuth is not configured.');

app.set('trust proxy', production ? 1 : 0);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: frontend, credentials: true }));
app.use(express.json({ limit: '100kb' }));
app.use(session({
  store: new PgSession({ pool, tableName: 'user_sessions', createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: production, sameSite: 'lax', maxAge: 7 * 24 * 60 * 60 * 1000 }
}));
app.use(passport.initialize());
app.use(passport.session());

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser(async (id, done) => {
  try { const r = await pool.query('SELECT id,email,display_name FROM users WHERE id=$1', [id]); done(null, r.rows[0] || false); }
  catch (e) { done(e); }
});

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  passport.use(new GoogleStrategy({
    clientID: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL: process.env.GOOGLE_CALLBACK_URL
  }, async (_access, _refresh, profile, done) => {
    try {
      const email = profile.emails?.[0]?.value?.toLowerCase();
      if (!email) return done(new Error('Google account did not provide an email'));
      const result = await pool.query(
        `INSERT INTO users(email,display_name,google_id) VALUES($1,$2,$3)
         ON CONFLICT(email) DO UPDATE SET google_id=COALESCE(users.google_id,EXCLUDED.google_id)
         RETURNING id,email,display_name`,
        [email, profile.displayName || '', profile.id]
      );
      done(null, result.rows[0]);
    } catch (e) { done(e); }
  }));
}

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });
const requireAuth = (req, res, next) => req.isAuthenticated() ? next() : res.status(401).json({ error: 'Please sign in first.' });
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => cb(null, crypto.randomUUID() + '.pdf')
});
const upload = multer({
  storage,
  limits: { fileSize: (Number(process.env.MAX_UPLOAD_MB) || 30) * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype === 'application/pdf')
});

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'BookVision auth API' }));
app.get('/api/me', (req, res) => res.json({ user: req.user || null }));
app.post('/api/auth/register', authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const name = String(req.body.name || '').trim().slice(0, 80);
    if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 10) return res.status(400).json({ error: 'Enter a valid email and a password of at least 10 characters.' });
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query('INSERT INTO users(email,password_hash,display_name) VALUES($1,$2,$3) RETURNING id,email,display_name', [email, hash, name]);
    req.login(result.rows[0], err => err ? next(err) : res.status(201).json({ user: result.rows[0] }));
  } catch (e) { if (e.code === '23505') return res.status(409).json({ error: 'An account with this email already exists.' }); next(e); }
});
app.post('/api/auth/login', authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const result = await pool.query('SELECT * FROM users WHERE email=$1', [email]);
    const user = result.rows[0];
    if (!user?.password_hash || !await bcrypt.compare(String(req.body.password || ''), user.password_hash)) return res.status(401).json({ error: 'Incorrect email or password.' });
    req.login({ id: user.id, email: user.email, display_name: user.display_name }, err => err ? next(err) : res.json({ user: { id: user.id, email: user.email, display_name: user.display_name } }));
  } catch (e) { next(e); }
});
app.get('/auth/google', (req, res, next) => {
  if (!process.env.GOOGLE_CLIENT_ID) return res.status(503).send('Google sign-in is not configured yet.');
  passport.authenticate('google', { scope: ['profile', 'email'], state: true })(req, res, next);
});
app.get('/auth/google/callback', (req, res, next) => passport.authenticate('google', { failureRedirect: frontend + '/?auth=failed' }, (err, user) => {
  if (err || !user) return res.redirect(frontend + '/?auth=failed');
  req.logIn(user, loginErr => loginErr ? next(loginErr) : res.redirect(frontend + '/?auth=success'));
})(req, res, next));
app.post('/api/auth/logout', requireAuth, (req, res, next) => req.logout(err => {
  if (err) return next(err);
  req.session.destroy(e => e ? next(e) : res.clearCookie('connect.sid').json({ ok: true }));
}));

// Publishing is authenticated. Files stay private; never expose the upload directory as static content.
app.post('/api/books', requireAuth, upload.single('pdf'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Upload a valid PDF file.' });
    const title = String(req.body.title || '').trim().slice(0, 180);
    if (!title) { fs.unlinkSync(req.file.path); return res.status(400).json({ error: 'Book title is required.' }); }
    const id = crypto.randomUUID();
    const result = await pool.query(
      'INSERT INTO books(id,owner_id,title,file_path,visibility,price_paise) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,title,visibility,price_paise,created_at',
      [id, req.user.id, title, req.file.filename, ['public','private','paid'].includes(req.body.visibility) ? req.body.visibility : 'public', Math.max(0, Math.round(Number(req.body.price || 0) * 100))]
    );
    res.status(201).json({ book: result.rows[0] });
  } catch (e) { if (req.file?.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); next(e); }
});
app.get('/api/books/mine', requireAuth, async (req, res, next) => {
  try { const r = await pool.query('SELECT id,title,visibility,price_paise,created_at FROM books WHERE owner_id=$1 ORDER BY created_at DESC', [req.user.id]); res.json({ books: r.rows }); }
  catch (e) { next(e); }
});
// Public share page metadata and PDF access. Paid/private files are never exposed by a public URL.
app.delete('/api/books/:id', requireAuth, async (req, res, next) => {
  try {
    const found = await pool.query('SELECT id,file_path,owner_id FROM books WHERE id=$1', [req.params.id]);
    const book = found.rows[0];
    if (!book) return res.status(404).json({ error: 'Book not found.' });
    if (String(book.owner_id) !== String(req.user.id)) return res.status(403).json({ error: 'Only the book owner can delete it.' });
    await pool.query('DELETE FROM books WHERE id=$1 AND owner_id=$2', [book.id, req.user.id]);
    const file = path.join(uploadsDir, path.basename(book.file_path));
    if (fs.existsSync(file)) fs.unlinkSync(file);
    res.json({ ok: true, deleted: book.id });
  } catch (e) { next(e); }
});
app.get('/api/books/:id', async (req, res, next) => {
  try {
    const r = await pool.query('SELECT id,title,visibility,price_paise,created_at,owner_id FROM books WHERE id=$1', [req.params.id]);
    const book = r.rows[0];
    if (!book) return res.status(404).json({ error: 'Book not found.' });
    if (book.visibility === 'private' && (!req.isAuthenticated() || req.user.id !== book.owner_id)) return res.status(403).json({ error: 'This book is private.' });
    res.json({ book: { id: book.id, title: book.title, visibility: book.visibility, price_paise: book.price_paise, created_at: book.created_at } });
  } catch (e) { next(e); }
});
app.get('/api/books/:id/pdf', async (req, res, next) => {
  try {
    const r = await pool.query('SELECT id,title,visibility,file_path,owner_id FROM books WHERE id=$1', [req.params.id]);
    const book = r.rows[0];
    if (!book) return res.status(404).json({ error: 'Book not found.' });
    if (book.visibility === 'paid') return res.status(402).json({ error: 'This book requires a verified purchase. Paid checkout is not enabled yet.' });
    if (book.visibility === 'private' && (!req.isAuthenticated() || req.user.id !== book.owner_id)) return res.status(403).json({ error: 'This book is private.' });
    const file = path.join(uploadsDir, path.basename(book.file_path));
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'Book file is unavailable.' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="book.pdf"');
    fs.createReadStream(file).pipe(res);
  } catch (e) { next(e); }
});
app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ error: 'Server error. Please try again.' }); });
const port = Number(process.env.PORT) || 4000;
app.listen(port, () => console.log('BookVision API listening on ' + port));
