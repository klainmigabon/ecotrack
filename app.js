const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieSession = require('cookie-session');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const ejs = require('ejs');

const app = express();
app.engine('ejs', ejs.__express);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1);
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(cookieSession({
  name: 'ecotrack',
  keys: [process.env.SESSION_SECRET || 'dev-secret-change-me'],
  maxAge: 24 * 60 * 60 * 1000,
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
}));

// ---------- Database ----------
let pool;
function db() {
  if (!pool) {
    pool = mysql.createPool({
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'ecotrack',
      waitForConnections: true,
      connectionLimit: 3,
      decimalNumbers: true,
      ssl: process.env.DB_SSL === 'false' ? undefined : { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    });
  }
  return pool;
}

const WASTE_TYPES = ['general', 'recyclable', 'organic', 'hazardous'];
const BIN_STATUSES = ['active', 'full', 'maintenance'];
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Per-request setup: user, flash, CSRF ----------
app.use(ah(async (req, res, next) => {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(16).toString('hex');
  res.locals.csrf = req.session.csrf;
  res.locals.flash = req.session.flash || null;
  req.session.flash = null;
  res.locals.user = null;
  res.locals.title = 'EcoTrack';
  res.locals.errors = [];
  res.locals.fmtDate = (d) => new Date(d).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  if (req.method === 'POST' && req.body.csrf !== req.session.csrf) {
    return res.status(400).send('Invalid form token. Go back, refresh the page and try again.');
  }
  if (req.session.uid) {
    const [rows] = await db().query(
      'SELECT id, full_name, email, role, eco_points, total_collected_kg FROM users WHERE id = ?', [req.session.uid]);
    if (rows[0]) { req.user = rows[0]; res.locals.user = rows[0]; } else { req.session.uid = null; }
  }
  next();
}));

const flash = (req, msg, type = 'ok') => { req.session.flash = { msg, type }; };
const requireLogin = (role) => (req, res, next) => {
  if (!req.user) return res.redirect('/login');
  if (role && req.user.role !== role) { flash(req, `That page is only for ${role}s.`, 'err'); return res.redirect('/dashboard'); }
  next();
};

// ---------- Registration / Login / Logout ----------
app.get('/', (req, res) => res.redirect(req.user ? '/dashboard' : '/login'));

app.get('/register', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  res.render('register', { title: 'Create account', f: { full_name: '', email: '', role: 'resident' } });
});

app.post('/register', ah(async (req, res) => {
  const f = {
    full_name: (req.body.full_name || '').trim(),
    email: (req.body.email || '').trim().toLowerCase(),
    role: req.body.role,
  };
  const pass = req.body.password || '';
  const errors = [];
  if (!f.full_name) errors.push('Enter your full name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) errors.push('Enter a valid email address.');
  if (pass.length < 8) errors.push('Use a password with at least 8 characters.');
  if (!['resident', 'collector'].includes(f.role)) errors.push('Choose a role.');
  if (!errors.length) {
    const [dup] = await db().query('SELECT id FROM users WHERE email = ?', [f.email]);
    if (dup.length) errors.push('That email is already registered. Log in instead.');
  }
  if (errors.length) return res.render('register', { title: 'Create account', f, errors });

  await db().query('INSERT INTO users (full_name, email, password_hash, role) VALUES (?,?,?,?)',
    [f.full_name, f.email, await bcrypt.hash(pass, 10), f.role]);
  flash(req, 'Account created. You can log in now.');
  res.redirect('/login');
}));

app.get('/login', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  res.render('login', { title: 'Log in', email: '' });
});

app.post('/login', ah(async (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  const [rows] = await db().query('SELECT id, password_hash FROM users WHERE email = ?', [email]);
  if (rows[0] && await bcrypt.compare(req.body.password || '', rows[0].password_hash)) {
    req.session.uid = rows[0].id;
    return res.redirect('/dashboard');
  }
  res.render('login', { title: 'Log in', email, errors: ['Email or password is incorrect.'] });
}));

app.post('/logout', (req, res) => { req.session = null; res.redirect('/login'); });

// ---------- DISPLAY: bins ----------
app.get('/dashboard', requireLogin(), ah(async (req, res) => {
  const base = `SELECT b.*, u.full_name AS owner,
      (SELECT COUNT(*) FROM pickup_requests r WHERE r.bin_id = b.id AND r.status = 'pending') AS pending
      FROM bins b JOIN users u ON u.id = b.owner_id`;
  const [bins] = req.user.role === 'resident'
    ? await db().query(`${base} WHERE b.owner_id = ? ORDER BY b.id DESC`, [req.user.id])
    : await db().query(`${base} ORDER BY (b.current_fill_kg / b.capacity_kg) DESC`);
  res.render('dashboard', { title: 'Bins', bins });
}));

// ---------- DATA ENTRY: add bin ----------
function readBin(body) {
  const f = {
    location: (body.location || '').trim(),
    waste_type: body.waste_type,
    capacity_kg: (body.capacity_kg || '').trim(),
    current_fill_kg: (body.current_fill_kg || '').trim(),
    status: body.status,
  };
  const errors = [];
  const cap = Number(f.capacity_kg), fill = Number(f.current_fill_kg);
  if (!f.location) errors.push('Enter where the bin is located.');
  if (!WASTE_TYPES.includes(f.waste_type)) errors.push('Choose a waste type.');
  if (f.capacity_kg === '' || !(cap > 0)) errors.push('Capacity must be more than 0 kg.');
  if (f.current_fill_kg === '' || !(fill >= 0)) errors.push('Current fill cannot be negative.');
  if (cap > 0 && fill > cap) errors.push('Current fill cannot be higher than capacity.');
  if (!BIN_STATUSES.includes(f.status)) errors.push('Choose a status.');
  return { f, errors };
}
const binForm = (res, extra) => res.render('bin_form', { WASTE_TYPES, BIN_STATUSES, errors: [], ...extra });

app.get('/bins/new', requireLogin('resident'), (req, res) =>
  binForm(res, { title: 'Add bin', heading: 'Add a bin', action: '/bins/new', submit: 'Save bin',
    f: { location: '', waste_type: 'general', capacity_kg: '', current_fill_kg: '0', status: 'active' } }));

app.post('/bins/new', requireLogin('resident'), ah(async (req, res) => {
  const { f, errors } = readBin(req.body);
  if (errors.length) return binForm(res, { title: 'Add bin', heading: 'Add a bin', action: '/bins/new', submit: 'Save bin', f, errors });
  await db().query(
    'INSERT INTO bins (owner_id, location, waste_type, capacity_kg, current_fill_kg, status) VALUES (?,?,?,?,?,?)',
    [req.user.id, f.location, f.waste_type, f.capacity_kg, f.current_fill_kg, f.status]);
  flash(req, 'Bin added.');
  res.redirect('/dashboard');
}));

// ---------- UPDATE: edit bin ----------
async function ownedBin(req) {
  const [rows] = await db().query('SELECT * FROM bins WHERE id = ? AND owner_id = ?', [Number(req.params.id) || 0, req.user.id]);
  return rows[0];
}

app.get('/bins/:id/edit', requireLogin('resident'), ah(async (req, res) => {
  const bin = await ownedBin(req);
  if (!bin) { flash(req, 'Bin not found.', 'err'); return res.redirect('/dashboard'); }
  binForm(res, { title: 'Update bin', heading: 'Update bin', action: `/bins/${bin.id}/edit`, submit: 'Save changes', f: bin });
}));

app.post('/bins/:id/edit', requireLogin('resident'), ah(async (req, res) => {
  const bin = await ownedBin(req);
  if (!bin) { flash(req, 'Bin not found.', 'err'); return res.redirect('/dashboard'); }
  const { f, errors } = readBin(req.body);
  if (errors.length) return binForm(res, { title: 'Update bin', heading: 'Update bin', action: `/bins/${bin.id}/edit`, submit: 'Save changes', f, errors });
  await db().query(
    'UPDATE bins SET location=?, waste_type=?, capacity_kg=?, current_fill_kg=?, status=? WHERE id=? AND owner_id=?',
    [f.location, f.waste_type, f.capacity_kg, f.current_fill_kg, f.status, bin.id, req.user.id]);
  flash(req, 'Bin updated.');
  res.redirect('/dashboard');
}));

// ---------- DELETE ----------
app.post('/bins/:id/delete', requireLogin('resident'), ah(async (req, res) => {
  const [r] = await db().query('DELETE FROM bins WHERE id = ? AND owner_id = ?', [Number(req.params.id) || 0, req.user.id]);
  if (r.affectedRows) flash(req, 'Bin deleted.'); else flash(req, 'Bin not found.', 'err');
  res.redirect('/dashboard');
}));

// ---------- Pickups: list + resident request ----------
app.get('/requests', requireLogin(), ah(async (req, res) => {
  let rows, myBins = [];
  if (req.user.role === 'resident') {
    [myBins] = await db().query('SELECT id, location, waste_type FROM bins WHERE owner_id = ? ORDER BY location', [req.user.id]);
    [rows] = await db().query(
      `SELECT r.*, b.location, c.weight_kg, c.points_awarded, u.full_name AS collector
       FROM pickup_requests r JOIN bins b ON b.id = r.bin_id
       LEFT JOIN collections c ON c.request_id = r.id
       LEFT JOIN users u ON u.id = c.collector_id
       WHERE r.resident_id = ? ORDER BY r.requested_at DESC`, [req.user.id]);
  } else {
    [rows] = await db().query(
      `SELECT r.*, b.location, b.waste_type, b.current_fill_kg, u.full_name AS resident, c.weight_kg, c.points_awarded
       FROM pickup_requests r JOIN bins b ON b.id = r.bin_id
       JOIN users u ON u.id = r.resident_id
       LEFT JOIN collections c ON c.request_id = r.id
       ORDER BY r.status = 'pending' DESC, r.requested_at DESC`);
  }
  res.render('requests', { title: 'Pickups', rows, myBins });
}));

app.post('/requests', requireLogin('resident'), ah(async (req, res) => {
  const binId = Number(req.body.bin_id) || 0;
  const notes = (req.body.notes || '').trim().slice(0, 255);
  const [own] = await db().query('SELECT id FROM bins WHERE id = ? AND owner_id = ?', [binId, req.user.id]);
  const [dup] = await db().query("SELECT id FROM pickup_requests WHERE bin_id = ? AND status = 'pending'", [binId]);
  if (!own.length) flash(req, 'Choose one of your own bins.', 'err');
  else if (dup.length) flash(req, 'That bin already has a pending pickup.', 'err');
  else {
    await db().query('INSERT INTO pickup_requests (bin_id, resident_id, notes) VALUES (?,?,?)', [binId, req.user.id, notes || null]);
    flash(req, 'Pickup requested. A collector will see it now.');
  }
  res.redirect('/requests');
}));

// ---------- TRANSACTION: collector completes a resident's pickup ----------
// Two actors (collector + resident). Four tables change atomically:
//   pickup_requests (-> completed), collections (new row), bins (fill reset),
//   users (resident eco_points up, collector total_collected_kg up).
app.post('/requests/:id/complete', requireLogin('collector'), ah(async (req, res) => {
  const requestId = Number(req.params.id) || 0;
  const weight = Math.round(Number(req.body.weight_kg) * 100) / 100;
  if (!(weight > 0)) { flash(req, 'Enter the weight collected in kg.', 'err'); return res.redirect('/requests'); }
  const points = Math.floor(weight * 2); // 2 eco points per kg

  const conn = await db().getConnection();
  try {
    await conn.beginTransaction();
    const [reqs] = await conn.query(
      'SELECT id, bin_id, resident_id, status FROM pickup_requests WHERE id = ? FOR UPDATE', [requestId]);
    const pr = reqs[0];
    if (!pr) throw Object.assign(new Error('Request not found.'), { friendly: true });
    if (pr.status !== 'pending') throw Object.assign(new Error('This pickup was already completed.'), { friendly: true });

    await conn.query("UPDATE pickup_requests SET status = 'completed' WHERE id = ?", [requestId]);
    await conn.query('INSERT INTO collections (request_id, collector_id, weight_kg, points_awarded) VALUES (?,?,?,?)',
      [requestId, req.user.id, weight, points]);
    await conn.query("UPDATE bins SET current_fill_kg = 0, status = 'active' WHERE id = ?", [pr.bin_id]);
    await conn.query('UPDATE users SET eco_points = eco_points + ? WHERE id = ?', [points, pr.resident_id]);
    await conn.query('UPDATE users SET total_collected_kg = total_collected_kg + ? WHERE id = ?', [weight, req.user.id]);

    await conn.commit();
    flash(req, `Pickup completed: ${weight} kg collected, ${points} eco points awarded to the resident.`);
  } catch (err) {
    await conn.rollback();
    flash(req, err.friendly ? err.message : 'Could not complete the pickup. Nothing was changed.', 'err');
    if (!err.friendly) console.error(err);
  } finally {
    conn.release();
  }
  res.redirect('/requests');
}));

// ---------- Errors ----------
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send('Something went wrong. Check that the database settings (environment variables) are correct and that database.sql was imported.');
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`EcoTrack running at http://localhost:${port}`));
}
module.exports = app;
