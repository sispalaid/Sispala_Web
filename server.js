const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http);
const fs = require('fs');
const path = require('path');
const { exec, execFile, spawn } = require('child_process');
const net = require('net');
const crypto = require('crypto');

// Load environment variables from .env file manually
const dotenvPath = path.join(__dirname, '.env');
if (fs.existsSync(dotenvPath)) {
    const envConfig = fs.readFileSync(dotenvPath, 'utf8');
    envConfig.split('\n').forEach(line => {
        const match = line.trim().match(/^([\w.-]+)\s*=\s*(.*)?\s*$/);
        if (match) {
            const key = match[1];
            let value = match[2] ? match[2].trim() : '';
            if (value.startsWith('"') && value.endsWith('"')) {
                value = value.substring(1, value.length - 1);
            } else if (value.startsWith("'") && value.endsWith("'")) {
                value = value.substring(1, value.length - 1);
            }
            process.env[key] = value;
        }
    });
}

const session = require('express-session');
const bodyParser = require('body-parser');
const { createDataStore } = require('./data_store');

const SESSION_MAX_AGE_MS = 30 * 60 * 1000;

const Store = session.Store;
class FileSessionStore extends Store {
    constructor(options = {}) {
        super(options);
        this.dir = options.dir || path.join(__dirname, 'sessions');
        this.cache = new Map();
        this.lastWriteAt = new Map();
        this.lastFingerprint = new Map();
        if (!fs.existsSync(this.dir)) {
            fs.mkdirSync(this.dir, { recursive: true });
        }
        // Remove abandoned session files so the store cannot grow without bound.
        this.cleanupTimer = setInterval(() => this.cleanupStale(), 10 * 60 * 1000);
        if (this.cleanupTimer.unref) this.cleanupTimer.unref();
        this.cleanupStale();
    }
    sessionPath(sid) {
        if (!sid || !/^[A-Za-z0-9_-]+$/.test(sid)) return null;
        return path.join(this.dir, `${sid}.json`);
    }
    isExpired(sessionData) {
        const expires = sessionData && sessionData.cookie && sessionData.cookie.expires;
        return Boolean(expires && new Date(expires).getTime() < Date.now());
    }
    cleanupStale() {
        const maxAgeMs = (this.cookie && this.cookie.maxAge) || SESSION_MAX_AGE_MS;
        const cutoff = Date.now() - Math.max(maxAgeMs, 60 * 60 * 1000);
        for (const [sid, entry] of this.cache) {
            if (this.isExpired(entry.session)) {
                this.cache.delete(sid);
                this.lastWriteAt.delete(sid);
                this.lastFingerprint.delete(sid);
            }
        }
        fs.readdir(this.dir, (err, files) => {
            if (err) return;
            for (const file of files) {
                if (!file.endsWith('.json') && !file.endsWith('.tmp')) continue;
                const filePath = path.join(this.dir, file);
                fs.stat(filePath, (statErr, stat) => {
                    if (statErr) return;
                    if (stat.mtimeMs < cutoff) {
                        fs.unlink(filePath, () => {});
                    }
                });
            }
        });
    }
    get(sid, cb) {
        const filePath = this.sessionPath(sid);
        if (!filePath) return cb(null, null);
        const cached = this.cache.get(sid);
        if (cached) {
            if (this.isExpired(cached.session)) {
                this.cache.delete(sid);
                this.lastWriteAt.delete(sid);
                this.lastFingerprint.delete(sid);
                fs.unlink(filePath, () => {});
                return cb(null, null);
            }
            return cb(null, cached.session);
        }
        fs.readFile(filePath, 'utf8', (err, data) => {
            if (err) {
                if (err.code === 'ENOENT') return cb(null, null);
                return cb(err);
            }
            try {
                this.cache.set(sid, { session: JSON.parse(data) });
                const parsed = this.cache.get(sid).session;
                if (this.isExpired(parsed)) {
                    this.cache.delete(sid);
                    fs.unlink(filePath, () => {});
                    return cb(null, null);
                }
                cb(null, parsed);
            } catch (parseErr) {
                // Delete corrupted/empty session file to heal the store gracefully
                this.cache.delete(sid);
                fs.unlink(filePath, () => {});
                cb(null, null);
            }
        });
    }
    set(sid, sessionData, cb) {
        const filePath = this.sessionPath(sid);
        if (!filePath) return cb && cb(new Error('Invalid session id'));
        this.cache.set(sid, { session: sessionData });
        // Rolling cookies refresh `cookie.expires` on every request (including HLS
        // segments). Keep the live session in memory, but only rewrite the disk file
        // at most once every 30 seconds unless the authenticated user changes.
        const now = Date.now();
        const fingerprint = `${sessionData && sessionData.user ? sessionData.user.username + ':' + sessionData.user.role : 'anon'}`;
        const lastAt = this.lastWriteAt.get(sid) || 0;
        const lastFp = this.lastFingerprint.get(sid);
        if (lastFp === fingerprint && now - lastAt < 30000) {
            return cb && cb(null);
        }
        this.lastWriteAt.set(sid, now);
        this.lastFingerprint.set(sid, fingerprint);
        const tmpPath = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
        fs.writeFile(tmpPath, JSON.stringify(sessionData), (err) => {
            if (err) {
                fs.unlink(tmpPath, () => {});
                if (cb) cb(err);
                return;
            }
            fs.rename(tmpPath, filePath, (renameErr) => {
                if (renameErr) fs.unlink(tmpPath, () => {});
                if (cb) cb(renameErr || null);
            });
        });
    }
    destroy(sid, cb) {
        const filePath = this.sessionPath(sid);
        this.cache.delete(sid);
        this.lastWriteAt.delete(sid);
        this.lastFingerprint.delete(sid);
        if (!filePath) return cb && cb(null);
        fs.unlink(filePath, (err) => {
            if (err && err.code !== 'ENOENT') return cb && cb(err);
            if (cb) cb(null);
        });
    }
}

app.set('trust proxy', 'loopback');

// SQLite-backed activity audit log and recordings metadata index.
const dataStore = createDataStore({
    dbPath: path.join(__dirname, 'sispala.db'),
    legacyLogPath: path.join(__dirname, 'login_logs.json'),
    getRecordingRoots: () => getRecordingRoots(),
    logger: console
});

app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

app.use(session({
    store: new FileSessionStore(),
    secret: process.env.SESSION_SECRET || 'sispala-secret-key-fallback',
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: 'auto',
        maxAge: SESSION_MAX_AGE_MS // Sesi dibatasi aktif selama 30 menit tanpa aktivitas
    }
}));

// File penyimpanan data Akun secara permanen
const USERS_FILE = path.join(__dirname, 'users.json');

// Helper internal untuk membaca data users dari file JSON secara real-time
function readUsers() {
    if (!fs.existsSync(USERS_FILE)) {
        const defaultUsers = [
            {
                username: process.env.DEFAULT_ADMIN_USER || 'admin',
                password: process.env.DEFAULT_ADMIN_PASSWORD || 'admin_password_change_me',
                role: 'superadmin'
            }
        ];
        fs.writeFileSync(USERS_FILE, JSON.stringify(defaultUsers, null, 2));
        return defaultUsers;
    }
    try {
        return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    } catch (e) {
        return [];
    }
}

// Password hashes use Node's built-in scrypt. Legacy Base64/plain values are
// accepted only to migrate existing accounts on successful login.
function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const derived = crypto.scryptSync(String(password), salt, 64);
    return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function decryptPassword(encryptedPassword) {
    try {
        return Buffer.from(encryptedPassword, 'base64').toString('utf-8');
    } catch (e) {
        return null;
    }
}

function verifyPassword(storedPassword, password) {
    if (typeof storedPassword !== 'string' || typeof password !== 'string') return false;
    if (storedPassword.startsWith('scrypt$')) {
        const parts = storedPassword.split('$');
        if (parts.length !== 3) return false;
        try {
            const salt = Buffer.from(parts[1], 'hex');
            const expected = Buffer.from(parts[2], 'hex');
            const actual = crypto.scryptSync(password, salt, expected.length);
            return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
        } catch (e) {
            return false;
        }
    }
    if (storedPassword === password) return true;
    const decoded = decryptPassword(storedPassword);
    return decoded === password;
}

// Rate limiting for login attempts (per IP).
const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 15;
function isLoginRateLimited(ip) {
    const now = Date.now();
    const entry = loginAttempts.get(ip);
    if (!entry || now - entry.startedAt > LOGIN_WINDOW_MS) {
        loginAttempts.set(ip, { count: 0, startedAt: now });
        return false;
    }
    return entry.count >= LOGIN_MAX_ATTEMPTS;
}
function recordLoginFailure(ip) {
    const now = Date.now();
    const entry = loginAttempts.get(ip);
    if (!entry || now - entry.startedAt > LOGIN_WINDOW_MS) {
        loginAttempts.set(ip, { count: 1, startedAt: now });
    } else {
        entry.count += 1;
    }
}

// Helper internal untuk menulis kembali/menyimpan data users ke file JSON
function saveUsers(usersData) {
    try {
        const tmpFile = `${USERS_FILE}.${process.pid}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(usersData, null, 2));
        fs.renameSync(tmpFile, USERS_FILE);
    } catch (err) {
        console.error("Gagal menyimpan data pengguna ke file users.json:", err.message);
    }
}

// Detailed, append-only activity history stored in SQLite (sispala.db).
// Existing login_logs.json records are imported once and kept untouched.
function clientMeta(req) {
    return {
        ip: (req && (req.ip || (req.socket && req.socket.remoteAddress))) || '',
        userAgent: req && typeof req.get === 'function' ? (req.get('user-agent') || '') : '',
        path: req && (req.originalUrl || req.url) || '',
        method: req && req.method || ''
    };
}

function writeLog(username, role, action, detail = '', meta = {}) {
    return dataStore.logActivity({
        username: username || 'system',
        role: role || 'system',
        action,
        detail,
        ip: meta.ip || '',
        userAgent: meta.userAgent || '',
        path: meta.path || '',
        method: meta.method || ''
    });
}

function logReq(req, action, detail = '', extra = {}) {
    const user = (req && req.session && req.session.user) || {};
    const meta = clientMeta(req);
    return writeLog(
        extra.username || user.username || 'system',
        extra.role || user.role || 'system',
        action,
        detail,
        {
            ...meta,
            ...(extra.ip !== undefined ? { ip: extra.ip } : {}),
            ...(extra.userAgent !== undefined ? { userAgent: extra.userAgent } : {}),
            ...(extra.path !== undefined ? { path: extra.path } : {}),
            ...(extra.method !== undefined ? { method: extra.method } : {})
        }
    );
}

// --- COMPRESSION & SETUP STATIC FILES ---
async function readLastLines(filePath, maxLines, maxBytes = 1024 * 1024) {
    const handle = await fs.promises.open(filePath, 'r');
    try {
        const stat = await handle.stat();
        if (stat.size === 0) return { lines: '', truncated: false };
        const bytesToRead = Math.min(stat.size, maxBytes);
        const start = stat.size - bytesToRead;
        const buffer = Buffer.alloc(bytesToRead);
        await handle.read(buffer, 0, bytesToRead, start);
        let text = buffer.toString('utf8');
        if (start > 0) {
            const nl = text.indexOf('\n');
            if (nl >= 0) text = text.slice(nl + 1);
        }
        const lines = text.split(/\r?\n/);
        if (lines.length && lines[lines.length - 1] === '') lines.pop();
        return { lines: lines.slice(-maxLines).join('\n'), truncated: start > 0 };
    } finally {
        await handle.close();
    }
}

app.disable('x-powered-by');

// Security headers for every response.
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
});

// Only the browser bundle and live HLS segments are public. Everything else
// (users.json, login_logs.json, .env, server.js, sessions/, logs) stays blocked.
const PUBLIC_ROOT_FILES = new Set([
    '/',
    '/index.html',
    '/style.css',
    '/script.js',
    '/i18n.js',
    '/hls.min.js',
    '/Logo_Sispala.png',
    '/Logo_UNS.png'
]);
app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const p = req.path;
    if (p.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
        return next();
    }
    if (PUBLIC_ROOT_FILES.has(p)) return next();
    if (/^\/Streams\/cam[1-4]\/(index\.m3u8|seg\d+\.ts)$/.test(p)) {
        if (!req.session || !req.session.user) return res.status(401).type('text/plain').send('Login required');
        try {
            const st = fs.statSync(path.join(__dirname, p));
            const maxAgeMs = p.endsWith('.m3u8') ? 15000 : 5 * 60 * 1000;
            if (Date.now() - st.mtimeMs > maxAgeMs) {
                return res.status(404).type('text/plain').send('Stream offline');
            }
        } catch (e) {
            return res.status(404).type('text/plain').send('Stream not available');
        }
        return next();
    }
    if (p.startsWith('/recordings/')) return next(); // handled only by the authenticated route below
    if (p === '/favicon.ico') return res.status(204).end();
    return res.status(404).type('text/plain').send('Not found');
});
try {
    const compression = require('compression');
    app.use(compression({
        filter: (req, res) => {
            if (req.headers['x-no-compression']) return false;
            // Do not compress video files or streaming media chunks
            const contentType = res.getHeader('Content-Type') || '';
            if (contentType.includes('video') || req.path.endsWith('.ts') || req.path.endsWith('.mp4') || req.path.endsWith('.m3u8')) {
                return false;
            }
            return compression.filter(req, res);
        }
    }));
} catch (e) {
    console.warn('[Server] Module compression not loaded, proceeding without gzip compression.');
}

const staticMiddleware = express.static(__dirname, {
    index: 'index.html',
    maxAge: '1h',
    setHeaders: (res, filePath) => {
        // Live streams must not be cached; static JS, CSS, and logos can be cached safely
        if (filePath.endsWith('.m3u8') || filePath.endsWith('.ts') || filePath.includes('Streams')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
        } else if (filePath.endsWith('.js') || filePath.endsWith('.css') || filePath.endsWith('.png')) {
            res.setHeader('Cache-Control', 'public, max-age=3600');
        }
    }
});
app.use((req, res, next) => {
    const p = req.path;
    if (PUBLIC_ROOT_FILES.has(p) || /^\/Streams\/cam[1-4]\/(index\.m3u8|seg\d+\.ts)$/.test(p)) {
        return staticMiddleware(req, res, next);
    }
    return next();
});

const recordingsDirName = 'Recordings';
const recordingsRoot = path.join(__dirname, recordingsDirName);

app.get('/recordings/:cam/:file', requireAdminOrSuperadmin, (req, res) => {
    const { cam, file } = req.params;
    if (!/^cam[1-4]$/.test(cam) || !/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.mp4$/.test(file)) {
        return res.status(400).send('Parameter rekaman tidak valid.');
    }
    const roots = getRecordingRoots();
    for (const root of roots) {
        if (root.isMounted) {
            const baseDir = path.resolve(root.basePath, cam);
            const filePath = path.resolve(baseDir, file);
            if (!filePath.startsWith(baseDir + path.sep)) continue;
            if (fs.existsSync(filePath)) {
                try {
                    const stat = fs.statSync(filePath);
                    if (stat.size < 200 * 1024) {
                        // File too small on this drive, check if a complete copy exists on another drive
                        continue;
                    }
                    // Prevent demuxer crash on actively recorded file missing moov atom
                    if (Date.now() - stat.mtimeMs < 65000) {
                        return res.status(425).send('Rekaman sedang berlangsung (belum selesai ditulis).');
                    }
                } catch (e) {
                    continue;
                }
                if (req.query.download === 'true') {
                    logReq(req, 'RECORDING_DOWNLOAD', `Download rekaman ${cam}/${file}`);
                    return res.download(filePath, file);
                }
                res.setHeader('Accept-Ranges', 'bytes');
                res.setHeader('Cache-Control', 'private, max-age=3600');
                return res.sendFile(filePath, { maxAge: '1h', acceptRanges: true }, (err) => {
                    if (err) {
                        if (err.code === 'ECONNRESET' || err.code === 'EPIPE' || (err.message && err.message.includes('aborted'))) {
                            // Client disconnected, standard browser behavior
                            return;
                        }
                        console.error(`Gagal mengirim file rekaman (${file}): ${err.message}`);
                        if (!res.headersSent) {
                            res.status(err.status || 500).send('Gagal mengirim file rekaman.');
                        }
                    }
                });
            }
        }
    }
    res.status(404).send('File rekaman tidak ditemukan atau rusak di drive manapun.');
});

// DIUBAH: Login sekarang membaca data akun dari file JSON lokal
// app.post('/api/login', (req, res) => {
//     const { username, password } = req.body;

//     // Mengambil data user terbaru dari database file JSON
//     const users = readUsers();
//     const user = users.find(u => u.username === username && u.password === password);

//     if (user) {
//         req.session.user = { username: user.username, role: user.role };

//         // CATAT LOG LOGIN
//         writeLog(user.username, user.role, 'LOGIN');

//         res.json({ success: true, role: user.role });
//     } else {
//         res.status(401).json({ success: false, message: 'Username atau Password salah' });
//     }
// });

app.post('/api/login', (req, res) => {
    const { username, password } = req.body || {};
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';

    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim()) {
        return res.status(400).json({ success: false, message: 'Username dan Password wajib diisi.' });
    }
    if (isLoginRateLimited(clientIp)) {
        writeLog(String(username || 'unknown').slice(0, 64), 'guest', 'LOGIN_RATE_LIMITED', 'Percobaan login diblokir sementara karena terlalu sering gagal', clientMeta(req));
        return res.status(429).json({ success: false, message: 'Terlalu banyak percobaan login. Coba lagi dalam beberapa menit.' });
    }

    console.log(`[LOGIN TRY] Username: ${username}`);

    const users = readUsers();
    const user = users.find(u => u.username.toLowerCase() === username.trim().toLowerCase());

    if (user && verifyPassword(user.password, password)) {
        // Upgrade legacy plaintext/Base64 passwords to scrypt on successful login.
        if (!user.password.startsWith('scrypt$')) {
            user.password = hashPassword(password);
            saveUsers(users);
        }
        req.session.user = { username: user.username, role: user.role };
        logReq(req, 'LOGIN', 'Login successful as ' + user.role);
        console.log(`[LOGIN SUCCESS] ${user.username} berhasil masuk.`);
        return res.json({ success: true, role: user.role });
    }

    recordLoginFailure(clientIp);
    writeLog(
        String(username || 'unknown').slice(0, 64),
        'guest',
        'LOGIN_FAILED',
        user ? 'Wrong password for account ' + user.username : 'Username not found: ' + String(username || '').slice(0, 64),
        clientMeta(req)
    );
    if (user) {
        console.log(`[LOGIN FAILED] Password salah untuk user: ${username}`);
    } else {
        console.log(`[LOGIN FAILED] Username tidak ditemukan di database: ${username}`);
    }
    res.status(401).json({ success: false, message: 'Username atau Password salah' });
});

// Guest login avoids shipping hardcoded guest credentials in the browser bundle.
app.post('/api/guest-login', (req, res) => {
    const users = readUsers();
    const guest = users.find(u => (u.username || '').toLowerCase() === 'warga' && u.role === 'guest')
        || users.find(u => u.role === 'guest');
    if (!guest) {
        return res.status(404).json({ success: false, message: 'Akun guest belum tersedia.' });
    }
    req.session.user = { username: guest.username, role: 'guest' };
    logReq(req, 'GUEST_LOGIN', 'Logged in as guest using account ' + guest.username);
    return res.json({ success: true, role: 'guest' });
});

app.get('/api/check-session', (req, res) => {
    if (req.session.user) {
        res.json({ loggedIn: true, user: req.session.user });
    } else {
        res.json({ loggedIn: false });
    }
});

// DIUBAH: Logout sekarang mencatat Log Aktivitas sebelum session dihapus
app.post('/api/logout', (req, res) => {
    if (req.session && req.session.user) {
        // CATAT LOG LOGOUT
        logReq(req, 'LOGOUT', 'Logged out of session');
    }
    req.session.destroy(() => {
        res.json({ success: true });
    });
});

// BARU: API untuk Membuat Akun Baru (Hanya untuk Superadmin) -> Disimpan ke JSON
app.post('/api/create-account', requireSuperadmin, (req, res) => {
    const { newUsername, newPassword, newRole } = req.body || {};

    if (typeof newUsername !== 'string' || typeof newPassword !== 'string' || !newUsername.trim() || !newPassword) {
        return res.json({ success: false, message: 'Data tidak lengkap.' });
    }

    if (!['admin', 'guest'].includes(newRole)) {
        return res.json({ success: false, message: 'Role tidak valid! Harus admin atau guest.' });
    }

    const username = newUsername.trim();
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
        return res.json({ success: false, message: 'Username harus 3-32 karakter (huruf, angka, titik, garis bawah, atau strip).' });
    }
    const users = readUsers();

    if (users.find(u => u.username.toLowerCase() === username.toLowerCase())) {
        return res.json({ success: false, message: 'Username sudah terdaftar!' });
    }

    users.push({
        username,
        password: hashPassword(newPassword),
        role: newRole
    });

    saveUsers(users);

    logReq(req, 'CREATE_ACCOUNT', `Membuat akun "${username}" dengan role ${newRole}`);

    res.json({ success: true, message: `Akun ${username} dengan role [${newRole}] berhasil dibuat!` });
});

// API: Mengambil Daftar Pengguna (Sesama Superadmin tidak saling melihat)
// Password hashes are intentionally never returned to the browser.
app.get('/api/users-list', requireSuperadmin, (req, res) => {
    try {
        const users = readUsers();
        const currentUsername = req.session.user.username;
        const filteredUsers = users
            .filter(u => u.role !== 'superadmin' || u.username === currentUsername)
            .map(u => ({ username: u.username, role: u.role }));
        res.json({ success: true, users: filteredUsers });
    } catch (e) {
        res.status(500).json({ success: false, error: 'Gagal mengambil daftar pengguna' });
    }
});

// BARU: API untuk Memodifikasi/Mengubah Password dan Role Akun yang Sudah Ada (Hanya untuk Superadmin) -> Diperbarui ke JSON
app.post('/api/modify-account', requireSuperadmin, (req, res) => {
    const { username, newPassword, newRole } = req.body || {};

    if (typeof username !== 'string' || !username.trim()) {
        return res.json({ success: false, message: 'Target username harus diisi.' });
    }

    // Ambil data users saat ini dari file JSON
    const users = readUsers();

    // Cari akun berdasarkan username target
    const targetUser = users.find(u => u.username.toLowerCase() === username.trim().toLowerCase());

    if (!targetUser) {
        return res.json({ success: false, message: `Akun dengan username "${username}" tidak ditemukan.` });
    }

    const changes = [];
    // Ambil password baru dari parameter newPassword atau password (mencegah mismatch parameter frontend)
    const passwordVal = newPassword || req.body.password;
    if (passwordVal !== undefined && passwordVal !== null && String(passwordVal).trim() !== "") {
        targetUser.password = hashPassword(String(passwordVal));
        changes.push('password diubah');
    }

    // Jika role baru dipilih/diisi, perbarui role akun target
    if (newRole !== undefined && newRole !== null && String(newRole).trim() !== "") {
        if (!['superadmin', 'admin', 'guest'].includes(newRole)) {
            return res.json({ success: false, message: 'Role tidak valid!' });
        }
        if (targetUser.role === 'superadmin' && newRole !== 'superadmin') {
            const remainingSuperadmins = users.filter(u => u.role === 'superadmin' && u.username !== targetUser.username).length;
            if (remainingSuperadmins === 0) {
                return res.json({ success: false, message: 'Tidak dapat menurunkan superadmin terakhir.' });
            }
        }
        if (targetUser.role !== newRole) changes.push(`role ${targetUser.role} -> ${newRole}`);
        targetUser.role = newRole;
    }

    // Simpan seluruh perubahan kembali ke file users.json secara aman
    saveUsers(users);

    logReq(req, 'MODIFY_ACCOUNT', `Mengubah akun "${targetUser.username}": ${changes.length ? changes.join(', ') : 'tanpa perubahan'}${newRole ? '' : ''}`);

    res.json({
        success: true,
        message: `Akun "${targetUser.username}" berhasil dimodifikasi secara permanen!`
    });
});

// API BARU: Menghapus Akun Terdaftar (Hanya bisa diakses oleh Superadmin)
app.post('/api/delete-account', requireSuperadmin, (req, res) => {
    const { username } = req.body || {};
    if (typeof username !== 'string' || !username.trim()) {
        return res.status(400).json({ success: false, error: 'Username tidak boleh kosong' });
    }
    const targetName = username.trim();

    // Mencegah superadmin menghapus akun dirinya sendiri secara tidak sengaja
    if (targetName.toLowerCase() === String(req.session.user.username).toLowerCase()) {
        return res.status(400).json({ success: false, error: 'Anda tidak dapat menghapus akun Anda sendiri yang sedang aktif!' });
    }

    try {
        let users = readUsers();
        const targetUser = users.find(u => u.username.toLowerCase() === targetName.toLowerCase());
        if (!targetUser) {
            return res.status(404).json({ success: false, error: 'Akun tidak ditemukan' });
        }
        if (targetUser.role === 'superadmin' && users.filter(u => u.role === 'superadmin').length <= 1) {
            return res.status(400).json({ success: false, error: 'Superadmin terakhir tidak dapat dihapus.' });
        }
        users = users.filter(u => u !== targetUser);
        saveUsers(users);

        logReq(req, 'DELETE_ACCOUNT', `Menghapus akun "${targetUser.username}" (role ${targetUser.role})`);

        res.json({ success: true, message: `Akun "${targetUser.username}" berhasil dihapus.` });
    } catch (e) {
        res.status(500).json({ success: false, error: 'Gagal memproses penghapusan akun di server' });
    }
});

// BARU: API untuk Mengambil Log Aktivitas (Hanya untuk Superadmin)
// History is never deleted; results are paginated and searchable.
app.get('/api/logs', requireSuperadmin, (req, res) => {
    try {
        const result = dataStore.queryLogs({
            limit: req.query.limit,
            offset: req.query.offset,
            q: req.query.q || '',
            actionGroup: req.query.action || 'all'
        });
        res.json({ success: true, ...result });
    } catch (err) {
        console.error('Gagal membaca activity log:', err.message);
        res.status(500).json({ success: false, error: 'Gagal membaca log aktivitas.' });
    }
});

// Client-side interaction log endpoint. Username/role/IP always come from the server session.
const activityRateBuckets = new Map();
function isActivityRateLimited(key) {
    const now = Date.now();
    const bucket = activityRateBuckets.get(key);
    if (!bucket || now - bucket.startedAt > 60000) {
        activityRateBuckets.set(key, { count: 1, startedAt: now });
        return false;
    }
    bucket.count++;
    return bucket.count > 300;
}
app.post('/api/activity', (req, res) => {
    if (!req.session || !req.session.user) {
        return res.status(401).json({ success: false, error: 'Sesi berakhir.' });
    }
    const rawAction = req.body && req.body.action;
    const rawDetail = req.body && req.body.detail;
    if (typeof rawAction !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{1,39}$/.test(rawAction.trim())) {
        return res.status(400).json({ success: false, error: 'Action tidak valid.' });
    }
    const detail = typeof rawDetail === 'string' ? rawDetail.trim().slice(0, 500) : '';
    const bucketKey = `${req.sessionID || ''}:${req.session.user.username}`;
    if (isActivityRateLimited(bucketKey)) {
        return res.status(429).json({ success: false, error: 'Terlalu banyak aksi tercatat dalam waktu singkat.' });
    }
    logReq(req, rawAction.trim().toUpperCase(), detail);
    res.json({ success: true });
});

// Helper internal untuk memfilter baris log berdasarkan rentang tanggal sejak/sampai
function filterLinesByDate(lines, since, until) {
    const sinceDate = since ? new Date(since + 'T00:00:00') : null;
    const untilDate = until ? new Date(until + 'T23:59:59') : null;

    if (!sinceDate && !untilDate) return lines;

    let lastKeep = true;
    const filtered = [];
    const dateRegex = /(\d{4})-(\d{2})-(\d{2})/;

    for (const line of lines) {
        const match = line.match(dateRegex);
        if (match) {
            const lineDateStr = `${match[1]}-${match[2]}-${match[3]}`;
            const lineDate = new Date(lineDateStr + 'T12:00:00'); // set ke siang hari untuk menghindari pergeseran zona waktu

            let keep = true;
            if (sinceDate && lineDate < sinceDate) keep = false;
            if (untilDate && lineDate > untilDate) keep = false;

            lastKeep = keep;
        }
        if (lastKeep) {
            filtered.push(line);
        }
    }
    return filtered;
}

// BARU: API untuk Mengambil Log System/Proses (Hanya untuk Superadmin)
app.get('/api/system-logs', requireSuperadmin, (req, res) => {
    const source = req.query.source || 'journalctl';
    const isDownload = req.query.download === 'true';

    // Batasi baris log untuk mencegah load berlebih:
    // - UI dibatasi max 5.000 baris agar browser tidak lag/freeze saat merender
    // - Download dibatasi max 500.000 baris (default 100.000) agar log sejarah yang diunduh lengkap
    const UI_MAX_LIMIT = 5000;
    const DOWNLOAD_MAX_LIMIT = 500000;
    const requestedLimit = parseInt(req.query.limit, 10) || (isDownload ? 100000 : 500);
    const limit = isDownload
        ? Math.max(1, Math.min(requestedLimit, DOWNLOAD_MAX_LIMIT))
        : Math.max(1, Math.min(requestedLimit, UI_MAX_LIMIT));

    const since = req.query.since;
    const until = req.query.until;

    if (source === 'journalctl') {
        const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
        const args = ['-u', 'sispala-stack.service'];
        if (since && dateRegex.test(since)) {
            args.push('--since', since);
        }
        if (until && dateRegex.test(until)) {
            args.push('--until', until);
        }
        args.push('-n', String(limit), '--no-pager');

        execFile('journalctl', args, { maxBuffer: 1024 * 1024 * 100 }, (err, stdout, stderr) => {
            if (err) {
                // Fallback jika journalctl gagal / tidak tersedia
                try {
                    const serverLogPath = path.join(__dirname, 'server.log');
                    if (fs.existsSync(serverLogPath)) {
                        let lines = fs.readFileSync(serverLogPath, 'utf8').split('\n');
                        lines = filterLinesByDate(lines, since, until);
                        const lastLines = lines.slice(-limit).join('\n');
                        if (isDownload) {
                            res.setHeader('Content-Disposition', 'attachment; filename=server_fallback.log');
                            res.setHeader('Content-Type', 'text/plain');
                            return res.send(lastLines);
                        } else {
                            return res.json({
                                success: true,
                                logs: `[Fallback server.log karena journalctl gagal: ${err.message}]\n\n` + lastLines
                            });
                        }
                    }
                } catch (e) {}
                return res.status(500).json({ success: false, error: 'Gagal membaca log sistem.' });
            }
            if (isDownload) {
                logReq(req, 'EXPORT_LOG', `Export journalctl limit=${limit} since=${since || '-'} until=${until || '-'}`);
                res.setHeader('Content-Disposition', 'attachment; filename=journalctl_sispala_stack.log');
                res.setHeader('Content-Type', 'text/plain');
                res.send(stdout);
            } else {
                res.json({ success: true, logs: stdout });
            }
        });
    } else {
        let logFile = '';
        if (source === 'server') {
            logFile = 'server.log';
        } else if (source === 'cleanup') {
            logFile = 'cleanup.log';
        } else if (source === 'cam1') {
            logFile = 'cam1.log';
        } else if (source === 'cam2') {
            logFile = 'cam2.log';
        } else if (source === 'cam3') {
            logFile = 'cam3.log';
        } else if (source === 'cam4') {
            logFile = 'cam4.log';
        } else {
            return res.status(400).json({ success: false, message: 'Source log tidak valid.' });
        }

        const logPath = path.join(__dirname, logFile);
        if (!fs.existsSync(logPath)) {
            if (isDownload) {
                return res.status(404).send(`File log ${logFile} tidak ditemukan.`);
            }
            return res.json({ success: true, logs: `File log ${logFile} belum ada atau masih kosong.` });
        }

        if (!isDownload) {
            // Tail only the needed bytes instead of loading a 50 MB+ log on every UI poll.
            readLastLines(logPath, limit, 4 * 1024 * 1024).then((tail) => {
                let lines = tail.lines;
                if (since || until) lines = filterLinesByDate(lines.split('\n'), since, until).join('\n');
                res.json({ success: true, logs: lines });
            }).catch((err) => {
                res.status(500).json({ success: false, error: 'Gagal membaca file log.' });
            });
            return;
        }

        fs.readFile(logPath, 'utf8', (err, data) => {
            if (err) {
                return res.status(500).json({ success: false, error: 'Gagal membaca file log.' });
            }
            let lines = data.split('\n');
            lines = filterLinesByDate(lines, since, until);
            const lastLines = lines.slice(-limit).join('\n');
            logReq(req, 'EXPORT_LOG', `Export ${source} limit=${limit} since=${since || '-'} until=${until || '-'}`);
            res.setHeader('Content-Disposition', `attachment; filename=filtered_${logFile}`);
            res.setHeader('Content-Type', 'text/plain');
            res.send(lastLines);
        });
    }
});

// BARU: API untuk Mengambil Log Auto-Cleanup untuk Storage Panel (khusus superadmin)
app.get('/api/cleanup-log', requireSuperadmin, (req, res) => {
    const logPath = path.join(__dirname, 'cleanup.log');
    if (!fs.existsSync(logPath)) {
        return res.json({ success: true, logs: 'Belum ada aktivitas pembersihan otomatis.' });
    }
    readLastLines(logPath, 20, 256 * 1024).then((tail) => {
        res.json({ success: true, logs: tail.lines || 'Belum ada aktivitas pembersihan otomatis.' });
    }).catch(() => {
        res.status(500).json({ success: false, error: 'Gagal membaca cleanup log.' });
    });
});

// --- API: Filtered, paginated recordings browser (LightNVR-style server-side filtering) ---
app.get('/api/recordings/query', requireAdminOrSuperadmin, async (req, res) => {
    try {
        if (req.query.refresh === '1') {
            await dataStore.refreshRecordingIndex();
        }
        const camsParam = Array.isArray(req.query.cams) ? req.query.cams.join(',') : req.query.cams;
        const labelsParam = Array.isArray(req.query.labels) ? req.query.labels.join(',') : req.query.labels;
        const result = dataStore.queryRecordings({
            cams: camsParam || undefined,
            startMs: req.query.startMs,
            endMs: req.query.endMs,
            hasDetection: req.query.has_detection !== undefined ? req.query.has_detection : (req.query.detection !== undefined ? req.query.detection : 'all'),
            labels: labelsParam || undefined,
            page: req.query.page,
            limit: req.query.limit,
            sort: req.query.sort,
            order: req.query.order
        });
        res.json({ success: true, ...result });
    } catch (err) {
        console.error('Gagal query rekaman:', err.message);
        res.status(500).json({ success: false, error: 'Gagal memuat daftar rekaman.' });
    }
});

app.get('/api/recordings/dates', requireAdminOrSuperadmin, (req, res) => {
    try {
        const camsParam = Array.isArray(req.query.cams) ? req.query.cams.join(',') : req.query.cams;
        const result = dataStore.getRecordingDates({
            cams: camsParam || undefined,
            startMs: req.query.startMs,
            endMs: req.query.endMs
        });
        res.json({ success: true, ...result });
    } catch (err) {
        console.error('Gagal query tanggal rekaman:', err.message);
        res.status(500).json({ success: false, error: 'Gagal memuat tanggal rekaman.' });
    }
});

app.get('/api/recordings/labels', requireAdminOrSuperadmin, (req, res) => {
    try {
        const camsParam = Array.isArray(req.query.cams) ? req.query.cams.join(',') : req.query.cams;
        const result = dataStore.getRecordingLabels({ cams: camsParam || undefined });
        res.json({ success: true, ...result });
    } catch (err) {
        console.error('Gagal query label deteksi:', err.message);
        res.status(500).json({ success: false, error: 'Gagal memuat label deteksi.' });
    }
});

app.get('/api/recordings/index-status', requireAdminOrSuperadmin, (req, res) => {
    res.json({ success: true, ...dataStore.getIndexStatus() });
});

app.post('/api/recordings/refresh-index', requireAdminOrSuperadmin, async (req, res) => {
    try {
        const result = await dataStore.refreshRecordingIndex();
        logReq(req, 'INDEX_REFRESH', `Refresh index rekaman: +${result.added} baru, -${result.removed} dihapus, total ${result.total}`);
        res.json({ success: true, ...result, status: dataStore.getIndexStatus() });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Gagal memperbarui index rekaman.' });
    }
});

// --- API: Ambil Daftar Rekaman dengan Server-side Date Filter & Batched Stats ---
const recordingsCache = new Map();
const RECORDINGS_CACHE_TTL_MS = 10000;
app.get('/api/recordings/:cam', requireAdminOrSuperadmin, async (req, res) => {
    const cam = req.params.cam;
    if (!/^cam[1-4]$/.test(cam)) {
        return res.status(400).json({ success: false, error: 'Kamera tidak valid.' });
    }
    const targetDate = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date : undefined; // Format YYYY-MM-DD (opsional)
    const forceFresh = req.query.fresh === '1';
    const cacheKey = `${cam}_${targetDate || 'all'}`;
    const cached = recordingsCache.get(cacheKey);
    if (!forceFresh && cached && Date.now() < cached.expiresAt) {
        return res.json(cached.data);
    }
    const roots = getRecordingRoots();
    const validFiles = new Set();
    const now = Date.now();

    for (const root of roots) {
        if (root.isMounted) {
            const dir = path.resolve(root.basePath, cam);
            try {
                const files = await fs.promises.readdir(dir);
                // Filter tanggal sebelum melakukan disk stat
                const candidateFiles = files.filter(f => {
                    if (!f.endsWith('.mp4')) return false;
                    if (targetDate && !f.startsWith(targetDate)) return false;
                    return true;
                });

                // Batching stat calls secara paralel (maks 25 per batch) untuk menghindari I/O blocking
                const BATCH_SIZE = 25;
                for (let i = 0; i < candidateFiles.length; i += BATCH_SIZE) {
                    const batch = candidateFiles.slice(i, i + BATCH_SIZE);
                    await Promise.all(batch.map(async (file) => {
                        const filePath = path.join(dir, file);
                        try {
                            const stat = await fs.promises.stat(filePath);
                            // Filter 1: Ignore empty or truncated fragments (< 200 KB)
                            // Filter 2: Ignore actively recorded segment in progress (< 65 seconds since last modified)
                            if (stat.size >= 200 * 1024 && (now - stat.mtimeMs >= 65000)) {
                                validFiles.add(file);
                            }
                        } catch (e) {}
                    }));
                }
            } catch (err) {
                console.error(`Gagal membaca rekaman dari ${dir}:`, err.message);
            }
        }
    }

    const sorted = Array.from(validFiles).sort().reverse();
    if (recordingsCache.size >= 40) recordingsCache.delete(recordingsCache.keys().next().value);
    recordingsCache.set(cacheKey, { expiresAt: Date.now() + RECORDINGS_CACHE_TTL_MS, data: sorted });
    res.json(sorted);
});

// In-memory cache for AI detection events (key: `${cam}_${date}`, TTL: 60s)
const eventsCache = new Map();
const EVENTS_CACHE_TTL_MS = 60000;

// --- API: Ambil Event Deteksi AI ---
app.get('/api/events/:cam', requireAdminOrSuperadmin, async (req, res) => {
    const cam = req.params.cam;
    if (!/^cam[1-4]$/.test(cam)) {
        return res.status(400).json({ success: false, error: 'Kamera tidak valid.' });
    }
    const rawDate = req.query.date;
    const targetDate = typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined; // Format: YYYY-MM-DD
    const cacheKey = `${cam}_${targetDate || 'all'}`;
    const now = Date.now();
    const forceFresh = req.query.fresh === '1';
    const todayStr = new Date().toLocaleString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 10);
    const isToday = !targetDate || targetDate === todayStr;
    const ttl = isToday ? 10000 : EVENTS_CACHE_TTL_MS; // 10s untuk hari ini (aktif merekam & deteksi berjalan), 60s untuk arsip riwayat lampau

    if (!forceFresh && eventsCache.has(cacheKey)) {
        const cached = eventsCache.get(cacheKey);
        if (now < cached.expiresAt) {
            return res.json(cached.data);
        }
    }

    const roots = getRecordingRoots();
    const events = [];
    const fileSummaries = {};

    try {
        for (const root of roots) {
            if (root.isMounted) {
                const dir = path.join(root.basePath, cam);
                try {
                    await fs.promises.access(dir);
                } catch {
                    continue;
                }

                try {
                    const files = await fs.promises.readdir(dir);
                    const jsonFiles = files.filter(f => f.endsWith('.json') && (!targetDate || f.startsWith(targetDate)));

                    // Read json files in batches of 25 to avoid saturating Node.js thread pool
                    const BATCH_SIZE = 25;
                    for (let i = 0; i < jsonFiles.length; i += BATCH_SIZE) {
                        const batch = jsonFiles.slice(i, i + BATCH_SIZE);
                        await Promise.all(batch.map(async (file) => {
                            const filePath = path.join(dir, file);
                            try {
                                const raw = await fs.promises.readFile(filePath, 'utf8');
                                const content = JSON.parse(raw);
                                const videoName = content.video || file.replace('.json', '.mp4');
                                if (content.summary) {
                                    fileSummaries[videoName] = {
                                        eventCount: content.eventCount || 0,
                                        summary: content.summary || {}
                                    };
                                }
                                if (Array.isArray(content.events) && content.events.length > 0) {
                                    // Extract category intervals with sub-video precision
                                    // Prevents continuous detections (e.g. parked car) from swallowing brief incidents (person/animal)
                                    const allCats = new Set();
                                    const catSpans = {};
                                    const PRIORITY_ORDER = ['person', 'animal', 'bicycle', 'motorcycle', 'vehicle', 'other'];

                                    content.events.forEach(e => {
                                        const cats = Array.isArray(e.categories) && e.categories.length > 0 ? e.categories : ['other'];
                                        cats.forEach(c => allCats.add(c));
                                    });

                                    allCats.forEach(cat => {
                                        const matching = content.events.filter(e => (e.categories || []).includes(cat) || (!e.categories && cat === 'other'));
                                        const spans = [];
                                        let cur = null;
                                        matching.forEach(m => {
                                            const sec = m.sec || 0;
                                            if (!cur) {
                                                cur = { startSec: sec, endSec: sec + 1, classes: { ...(m.classes || {}) }, count: 1 };
                                            } else if (sec <= cur.endSec + 3) {
                                                cur.endSec = Math.max(cur.endSec, sec + 1);
                                                cur.count++;
                                                for (const [cls, conf] of Object.entries(m.classes || {})) {
                                                    cur.classes[cls] = Math.max(cur.classes[cls] || 0, conf);
                                                }
                                            } else {
                                                spans.push(cur);
                                                cur = { startSec: sec, endSec: sec + 1, classes: { ...(m.classes || {}) }, count: 1 };
                                            }
                                        });
                                        if (cur) spans.push(cur);
                                        catSpans[cat] = spans;
                                    });

                                    // Build change points
                                    const changePoints = new Set();
                                    Object.values(catSpans).flat().forEach(s => {
                                        changePoints.add(s.startSec);
                                        changePoints.add(s.endSec);
                                    });
                                    const sortedPoints = Array.from(changePoints).sort((a, b) => a - b);

                                    for (let ptIdx = 0; ptIdx < sortedPoints.length - 1; ptIdx++) {
                                        const p1 = sortedPoints[ptIdx];
                                        const p2 = sortedPoints[ptIdx + 1];
                                        if (p2 <= p1) continue;
                                        const mid = (p1 + p2) / 2;
                                        const activeCats = [];
                                        const classes = {};
                                        let count = 0;

                                        allCats.forEach(cat => {
                                            const matchSpan = catSpans[cat].find(s => mid >= s.startSec && mid < s.endSec);
                                            if (matchSpan) {
                                                activeCats.push(cat);
                                                count += matchSpan.count;
                                                for (const [cls, conf] of Object.entries(matchSpan.classes)) {
                                                    classes[cls] = Math.max(classes[cls] || 0, conf);
                                                }
                                            }
                                        });

                                        if (activeCats.length > 0) {
                                            activeCats.sort((a, b) => {
                                                const idxA = PRIORITY_ORDER.indexOf(a);
                                                const idxB = PRIORITY_ORDER.indexOf(b);
                                                return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
                                            });
                                            events.push({
                                                video: videoName,
                                                startSec: p1,
                                                endSec: p2,
                                                sec: p1,
                                                categories: activeCats,
                                                classes: classes,
                                                count: count
                                            });
                                        }
                                    }
                                }
                            } catch (parseErr) {
                                // Skip invalid or corrupted json
                            }
                        }));
                    }
                } catch (err) {
                    console.error(`Gagal membaca events dari ${dir}:`, err.message);
                }
            }
        }

        const responsePayload = {
            success: true,
            cam,
            date: targetDate || 'all',
            events,
            fileSummaries
        };

        // Cache response with LRU limit of 50 entries
        if (eventsCache.has(cacheKey)) eventsCache.delete(cacheKey);
        if (eventsCache.size >= 50) {
            const oldestKey = eventsCache.keys().next().value;
            eventsCache.delete(oldestKey);
        }
        eventsCache.set(cacheKey, { expiresAt: Date.now() + ttl, data: responsePayload });

        res.json(responsePayload);
    } catch (routeErr) {
        console.error('Error in /api/events:', routeErr);
        res.status(500).json({ success: false, error: routeErr.message });
    }
});

const preferredMounts = ['/home/sispala/archive', '/mnt/ext'];
let cachedStorageStats = null;
let storageHistory = [];
const MAX_HISTORY = 12; // 12 samples * 10 seconds = 120 seconds (2 minutes) window

function readMounts() {
    let data = '';
    try {
        data = fs.readFileSync('/proc/mounts', 'utf8');
    } catch (err) {
        return [];
    }
    return data
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
            const parts = line.split(' ');
            return {
                source: parts[0],
                mountPoint: parts[1],
                fsType: parts[2]
            };
        });
}

function isEligibleMount(mount) {
    const badTypes = new Set([
        'tmpfs',
        'devtmpfs',
        'proc',
        'sysfs',
        'cgroup',
        'cgroup2',
        'overlay',
        'squashfs',
        'tracefs',
        'fusectl',
        'debugfs'
    ]);
    if (!mount.mountPoint.startsWith('/mnt/') && !mount.mountPoint.startsWith('/media/') && !mount.mountPoint.startsWith('/run/media/')) return false;
    if (!mount.source.startsWith('/dev/')) return false;
    if (badTypes.has(mount.fsType)) return false;
    return true;
}

function makeRootId(mountPoint) {
    return `mnt-${mountPoint.replace(/[^a-zA-Z0-9]+/g, '-')}`;
}

let cachedRecordingRoots = null;
let lastRootsCheckTime = 0;
const ROOTS_CACHE_TTL_MS = 30000;

function getRecordingRoots(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedRecordingRoots && (now - lastRootsCheckTime < ROOTS_CACHE_TTL_MS)) {
        return cachedRecordingRoots;
    }

    const roots = [];
    const mounts = readMounts();
    const mountMap = new Map(mounts.map((m) => [m.mountPoint, m]));

    const localBase = recordingsRoot;
    roots.push({
        id: 'local',
        label: 'Recordings',
        basePath: localBase,
        mountPoint: localBase,
        source: 'local',
        fsType: 'dir',
        isPreferred: true,
        isMounted: true
    });

    preferredMounts.forEach((mountPoint) => {
        let info = mountMap.get(mountPoint);
        let isMounted = Boolean(info);

        // Special check for /home/sispala/archive directory presence on /dev/sda2
        if (mountPoint === '/home/sispala/archive') {
            const exists = fs.existsSync(mountPoint);
            isMounted = exists;
            if (exists) {
                // Find parent mount to get correct partition info (usually / or /home)
                info = mountMap.get('/') || mountMap.get('/home') || { source: '/dev/sda2', fsType: 'ext4' };
            }
        }

        roots.push({
            id: makeRootId(mountPoint),
            label: mountPoint,
            basePath: mountPoint === '/home/sispala/archive' ? mountPoint : path.join(mountPoint, recordingsDirName),
            mountPoint,
            source: info ? info.source : 'unknown',
            fsType: info ? info.fsType : 'unknown',
            isPreferred: true,
            isMounted: isMounted
        });
    });

    mounts
        .filter(isEligibleMount)
        .forEach((mount) => {
            if (preferredMounts.includes(mount.mountPoint)) return;
            roots.push({
                id: makeRootId(mount.mountPoint),
                label: mount.mountPoint,
                basePath: path.join(mount.mountPoint, recordingsDirName),
                mountPoint: mount.mountPoint,
                source: mount.source,
                fsType: mount.fsType,
                isPreferred: false,
                isMounted: true
            });
        });

    cachedRecordingRoots = roots;
    lastRootsCheckTime = now;
    return roots;
}

function execCommand(command) {
    return new Promise((resolve, reject) => {
        exec(command, (err, stdout, stderr) => {
            if (err) return reject(err);
            if (stderr) return reject(new Error(stderr));
            resolve(stdout);
        });
    });
}

function parseDfOutput(output) {
    const lines = output.trim().split('\n');
    if (lines.length < 2) return null;
    const dataLine = lines[1].trim();
    const parts = dataLine.split(/\s+/);
    if (parts.length < 7) return null;

    const source = parts[0];
    const fsType = parts[1];
    const sizeBytes = Number(parts[2]);
    const usedBytes = Number(parts[3]);
    const availBytes = Number(parts[4]);
    const percentUsed = Number(parts[5].replace('%', ''));
    const mountPoint = parts[6];

    if ([sizeBytes, usedBytes, availBytes, percentUsed].some(n => Number.isNaN(n))) return null;
    return { source, fsType, sizeBytes, usedBytes, availBytes, percentUsed, mountPoint };
}

async function getDiskStatsForRoot(root) {
    const recordingsPath = root.basePath;
    const mountPath = root.mountPoint || recordingsPath;
    const hasMount = root.isMounted || root.id === 'local';

    let df = null;
    if (hasMount) {
        const dfCmd = `df -B1 --output=source,fstype,size,used,avail,pcent,target "${mountPath}"`;
        try {
            const dfRaw = await execCommand(dfCmd);
            df = parseDfOutput(dfRaw);
        } catch (err) {
            console.error(`Failed to run df for ${mountPath}:`, err.message);
        }
    }

    // Determine if this mount point is a dedicated external storage drive (e.g. /mnt/*, /media/*)
    // vs a shared directory on the root OS partition (e.g. /home/sispala/archive or local)
    const isDedicated = Boolean(
        root.mountPoint &&
        (root.mountPoint.startsWith('/mnt/') || root.mountPoint.startsWith('/media/') || root.mountPoint.startsWith('/run/media/'))
    );

    const recSizeBytes = df ? df.usedBytes : 0;

    return {
        id: root.id,
        label: root.label,
        recordingsPath,
        mountPoint: root.mountPoint,
        source: df ? df.source : root.source,
        fsType: df ? df.fsType : root.fsType,
        sizeBytes: df ? df.sizeBytes : 0,
        usedBytes: df ? df.usedBytes : 0,
        availBytes: df ? df.availBytes : 0,
        percentUsed: df ? df.percentUsed : 0,
        recordingsBytes: recSizeBytes,
        isDedicated,
        isMounted: hasMount,
        isPreferred: root.isPreferred
    };
}

async function getStorageStats() {
    const roots = getRecordingRoots();
    const disks = await Promise.all(roots.map((root) => getDiskStatsForRoot(root)));

    const totals = { sizeBytes: 0, usedBytes: 0, availBytes: 0, recordingsBytes: 0 };
    const seenSources = new Set();

    for (const disk of disks) {
        totals.recordingsBytes += disk.recordingsBytes;

        const source = disk.source;
        if (disk.isMounted && source && source !== 'unknown' && source !== 'local') {
            if (!seenSources.has(source)) {
                seenSources.add(source);
                totals.sizeBytes += disk.sizeBytes;
                totals.usedBytes += disk.usedBytes;
                totals.availBytes += disk.availBytes;
            }
        } else if (source === 'local') {
            if (!seenSources.has(source)) {
                seenSources.add(source);
                totals.sizeBytes += disk.sizeBytes;
                totals.usedBytes += disk.usedBytes;
                totals.availBytes += disk.availBytes;
            }
        }
    }

    const nowMs = Date.now();
    const currentUsedBytes = totals.usedBytes;

    storageHistory.push({ timestamp: nowMs, usedBytes: currentUsedBytes });
    if (storageHistory.length > MAX_HISTORY) {
        storageHistory.shift();
    }

    let writeRateBps = 0;
    if (storageHistory.length > 1) {
        let totalPositiveBytes = 0;
        let totalPositiveSeconds = 0;
        for (let i = 1; i < storageHistory.length; i++) {
            const deltaBytes = storageHistory[i].usedBytes - storageHistory[i - 1].usedBytes;
            const deltaSeconds = (storageHistory[i].timestamp - storageHistory[i - 1].timestamp) / 1000;
            if (deltaSeconds > 0) {
                if (deltaBytes >= 0) {
                    totalPositiveBytes += deltaBytes;
                    totalPositiveSeconds += deltaSeconds;
                }
            }
        }
        if (totalPositiveSeconds > 0) {
            writeRateBps = totalPositiveBytes / totalPositiveSeconds;
        }
    }

    let etaSeconds = null;
    if (writeRateBps && writeRateBps > 0 && totals.availBytes > 0) {
        etaSeconds = totals.availBytes / writeRateBps;
    }

    const percentUsed = totals.sizeBytes > 0
        ? Math.round((totals.usedBytes / totals.sizeBytes) * 100)
        : 0;

    const missingMounts = disks
        .filter((disk) => disk.isPreferred && !disk.isMounted)
        .map((disk) => disk.mountPoint);

    return {
        filesystem: disks.length === 1 ? disks[0].source : 'Multiple',
        mountPoint: disks.length === 1 ? disks[0].mountPoint : 'Multiple',
        sizeBytes: totals.sizeBytes,
        usedBytes: totals.usedBytes,
        availBytes: totals.availBytes,
        percentUsed,
        recordingsBytes: totals.recordingsBytes,
        writeRateBps,
        etaSeconds,
        disks,
        missingMounts,
        updatedAt: new Date(nowMs).toLocaleString()
    };
}

async function updateStorageStats() {
    try {
        cachedStorageStats = await getStorageStats();
    } catch (err) {
        console.error('Failed to update storage stats in background:', err.message);
    }
}

function startStorageMonitor() {
    // Run initial update immediately
    updateStorageStats();
    // Schedule background updates every 30 seconds
    setInterval(updateStorageStats, 30000);
}

// --- API: Storage Stats (Capacity + Throughput + ETA) ---
app.get('/api/storage-stats', requireAdminOrSuperadmin, async (req, res) => {
    try {
        if (!cachedStorageStats) {
            await updateStorageStats();
        }
        res.json(cachedStorageStats);
    } catch (err) {
        res.status(500).json({ error: 'Failed to read storage stats' });
    }
});

// --- AUDIO LIBRARY CONFIGURATION ---
const AUDIO_DIR = '/home/sispala/audio';
if (!fs.existsSync(AUDIO_DIR)) {
    try {
        fs.mkdirSync(AUDIO_DIR, { recursive: true });
    } catch (err) {
        console.error(`Failed to create directory ${AUDIO_DIR}:`, err.message);
        // Fallback locally if we can't write to /home/sispala/audio (e.g. Windows debugging)
        const localAudioDir = path.join(__dirname, 'audio_library');
        fs.mkdirSync(localAudioDir, { recursive: true });
        global.AUDIO_DIR_PATH = localAudioDir;
    }
}
const AUDIO_DIR_PATH = global.AUDIO_DIR_PATH || AUDIO_DIR;

// ── DEFAULT AUDIO FILES ────────────────────────────────────────────
// The default audio library configurations are loaded from `audio_library.json`
// (which is copied on startup from `audio_library.json.example` if missing).
const AUDIO_LIBRARY_FILE = path.join(__dirname, 'audio_library.json');
const AUDIO_LIBRARY_EXAMPLE_FILE = path.join(__dirname, 'audio_library.json.example');

const DEFAULT_FALLBACK_LIBRARY = [
  {
    filename: "Alarm.mpeg",
    size: 151867,
    mtime: new Date().toISOString(),
    isDefault: true,
    defaultChannel: "stereo"
  }
];

function readAudioLibrary() {
    // If main file is missing, try to initialize it from example template
    if (!fs.existsSync(AUDIO_LIBRARY_FILE)) {
        if (fs.existsSync(AUDIO_LIBRARY_EXAMPLE_FILE)) {
            try {
                fs.copyFileSync(AUDIO_LIBRARY_EXAMPLE_FILE, AUDIO_LIBRARY_FILE);
            } catch (err) {
                console.error("Gagal menyalin file audio_library.json.example:", err.message);
            }
        } else {
            // Fallback if example is also missing
            try {
                const stats = fs.statSync(getDefaultFilePath('Alarm.mpeg') || 'Alarm.mpeg');
                DEFAULT_FALLBACK_LIBRARY[0].size = stats.size;
                DEFAULT_FALLBACK_LIBRARY[0].mtime = stats.mtime.toISOString();
            } catch (e) {}
            saveAudioLibrary(DEFAULT_FALLBACK_LIBRARY);
        }
    }

    if (fs.existsSync(AUDIO_LIBRARY_FILE)) {
        try {
            return JSON.parse(fs.readFileSync(AUDIO_LIBRARY_FILE, 'utf8'));
        } catch (e) {
            return [];
        }
    }
    return [];
}

function saveAudioLibrary(lib) {
    try {
        fs.writeFileSync(AUDIO_LIBRARY_FILE, JSON.stringify(lib, null, 2));
    } catch (err) {
        console.error("Gagal menyimpan audio library ke file JSON:", err.message);
    }
}

function getDefaultAudioFile() {
    try {
        const lib = readAudioLibrary();
        const found = lib.find(item => item.isDefault);
        if (found) return found.filename;
    } catch (e) {}
    return 'Alarm.mpeg';
}

const AUDIO_CONFIG_FILE = path.join(__dirname, 'audio_config.json');
function readAudioConfig() {
    const defFile = getDefaultAudioFile();
    if (!fs.existsSync(AUDIO_CONFIG_FILE)) {
        const defaultConfig = {
            alarmFile: defFile,
            sirineFile: defFile,
            masterVolume: 100
        };
        fs.writeFileSync(AUDIO_CONFIG_FILE, JSON.stringify(defaultConfig, null, 2));
        return defaultConfig;
    }
    try {
        return JSON.parse(fs.readFileSync(AUDIO_CONFIG_FILE, 'utf8'));
    } catch (e) {
        return {
            alarmFile: defFile,
            sirineFile: defFile,
            masterVolume: 100
        };
    }
}

function saveAudioConfig(config) {
    try {
        fs.writeFileSync(AUDIO_CONFIG_FILE, JSON.stringify(config, null, 2));
    } catch (err) {
        console.error("Gagal menyimpan konfigurasi audio ke file audio_config.json:", err.message);
    }
}

function setSystemVolume(vol) {
    // 1. Try pactl (PulseAudio/PipeWire) first
    exec(`pactl set-sink-volume @DEFAULT_SINK@ ${vol}%`, (err) => {
        if (err) {
            // Fallback: list all sinks and set volume for each of them
            exec('pactl list short sinks', (listErr, stdout) => {
                if (!listErr && stdout) {
                    const lines = stdout.trim().split('\n');
                    lines.forEach(line => {
                        const parts = line.split(/\s+/);
                        if (parts.length > 0) {
                            const sinkIdentifier = parts[0];
                            if (sinkIdentifier) {
                                exec(`pactl set-sink-volume ${sinkIdentifier} ${vol}%`, () => {});
                            }
                        }
                    });
                } else {
                    // Only log warning if PulseAudio daemon is actually running
                    exec('pactl info', (infoErr) => {
                        if (!infoErr) {
                            console.warn(`[Volume Sync Warning]: pactl failed to set volume: ${err.message}`);
                        }
                    });
                }
            });
        }
    });

    // 2. Set ALSA physical controls directly to ensure hardware volume is in sync
    // We set PCM and Line Out to 100% to prevent compounding attenuation
    const amixerCmds = [
        `amixer -c PCH sset Master ${vol}%`,
        `amixer -c PCH sset PCM 100%`,
        `amixer -c PCH sset 'Line Out' 100%`,
        `amixer -c 1 sset Master ${vol}%`,
        `amixer -c 1 sset PCM 100%`,
        `amixer -c 1 sset 'Line Out' 100%`,
        `amixer sset Master ${vol}%`,
        `amixer sset PCM 100%`,
        `amixer sset 'Line Out' 100%`
    ];

    amixerCmds.forEach(cmd => {
        exec(cmd, (err) => {
            // Swallowed fallback errors
        });
    });
}

const MPV_IPC_PATH = process.platform === 'win32' ? '\\\\.\\pipe\\mpv-socket' : '/tmp/mpv-socket';
const MPV_IPC_ARG = process.platform === 'win32' ? '--input-ipc-server=\\\\.\\pipe\\mpv-socket' : '--input-ipc-server=/tmp/mpv-socket';

function setMpvVolume(vol) {
    const client = net.createConnection(MPV_IPC_PATH);
    client.on('connect', () => {
        const volume = Math.max(0, Math.min(100, parseInt(vol, 10) || 0));
        const cmd = JSON.stringify({ command: ['set_property', 'volume', volume] }) + '\n';
        client.write(cmd);
        client.end();
    });
    client.on('error', () => {
        // Silent catch: mpv might not be running or socket doesn't exist
    });
}

// Multer Storage Configuration
const multer = require('multer');
const audioStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, AUDIO_DIR_PATH);
    },
    filename: (req, file, cb) => {
        const cleanName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
        cb(null, `${Date.now()}-${cleanName}`);
    }
});
const audioUpload = multer({
    storage: audioStorage,
    fileFilter: (req, file, cb) => {
        const allowedExtensions = ['.mp3', '.wav', '.mpeg', '.ogg', '.m4a', '.mp4'];
        const ext = path.extname(file.originalname).toLowerCase();
        if (allowedExtensions.includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error('Format file audio tidak didukung. Gunakan .mp3, .wav, .mpeg, .ogg, atau .m4a.'));
        }
    },
    limits: { fileSize: 50 * 1024 * 1024 } // 50MB
});

function requireSuperadmin(req, res, next) {
    if (!req.session || !req.session.user) {
        return res.status(401).json({ success: false, error: 'Sesi berakhir. Silakan login kembali.' });
    }
    if (req.session.user.role === 'superadmin') {
        next();
    } else {
        logReq(req, 'ACCESS_DENIED', `Role ${req.session.user.role} ditolak mengakses ${req.method} ${req.originalUrl}`);
        res.status(403).json({ success: false, error: 'Unauthorized: Akses dibatasi untuk Superadmin saja.' });
    }
}

function requireAdminOrSuperadmin(req, res, next) {
    if (!req.session || !req.session.user) {
        return res.status(401).json({ success: false, error: 'Sesi berakhir. Silakan login kembali.' });
    }
    if (req.session.user.role === 'admin' || req.session.user.role === 'superadmin') {
        next();
    } else {
        logReq(req, 'ACCESS_DENIED', `Role ${req.session.user.role} ditolak mengakses ${req.method} ${req.originalUrl}`);
        res.status(403).json({ success: false, error: 'Unauthorized: Akses dibatasi untuk Admin atau Superadmin saja.' });
    }
}

// Helper to validate a plain audio filename (no path separators or traversal)
function isSafeAudioFilename(filename) {
    return typeof filename === 'string'
        && filename.length > 0
        && filename.length <= 180
        && /^[\w.\- ]+$/.test(filename)
        && !filename.includes('..')
        && path.basename(filename) === filename;
}

// Helper to resolve the real path of a default file (checks project root, then audio library)
function getDefaultFilePath(filename) {
    if (!isSafeAudioFilename(filename)) return null;
    // 1) Project root
    const rootPath = path.join(__dirname, filename);
    if (fs.existsSync(rootPath)) return rootPath;
    // 2) Audio library (/home/sispala/audio/)
    const libPath = path.join(AUDIO_DIR_PATH, filename);
    if (fs.existsSync(libPath)) return libPath;
    return null;
}

// Helper to check if a filename is a default (protected) file
function isDefaultFile(filename) {
    try {
        const lib = readAudioLibrary();
        const found = lib.find(item => item.filename === filename);
        return found ? !!found.isDefault : false;
    } catch (e) {
        return false;
    }
}

// Helper to resolve the correct path for a configured audio file
function getAudioFilePath(filename) {
    if (!isSafeAudioFilename(filename)) return null;
    // Check if it's a default file
    if (isDefaultFile(filename)) {
        const resolved = getDefaultFilePath(filename);
        if (resolved) return resolved;
    }
    // Check in the audio library directory
    const pathInLib = path.resolve(AUDIO_DIR_PATH, filename);
    const libRoot = path.resolve(AUDIO_DIR_PATH) + path.sep;
    if (pathInLib.startsWith(libRoot) && fs.existsSync(pathInLib)) return pathInLib;

    // Fallback: try each default file in order from JSON library
    try {
        const lib = readAudioLibrary();
        const defaults = lib.filter(item => item.isDefault);
        for (const def of defaults) {
            const fallback = getDefaultFilePath(def.filename);
            if (fallback) return fallback;
        }
    } catch (e) {}
    return null;
}

// --- AUDIO LIBRARY API ENDPOINTS (SUPERADMIN ONLY) ---

// 1. Get current audio config
app.get('/api/audio/config', requireSuperadmin, (req, res) => {
    res.json({ success: true, config: readAudioConfig() });
});

// 2. Update audio config
app.post('/api/audio/config', requireSuperadmin, (req, res) => {
    const { alarmFile, sirineFile, masterVolume } = req.body || {};
    const config = readAudioConfig();
    if (alarmFile !== undefined) {
        if (!isSafeAudioFilename(alarmFile) || !getAudioFilePath(alarmFile)) {
            return res.status(400).json({ success: false, error: 'File alarm tidak valid atau tidak ditemukan.' });
        }
        config.alarmFile = alarmFile;
    }
    if (sirineFile !== undefined) {
        if (!isSafeAudioFilename(sirineFile) || !getAudioFilePath(sirineFile)) {
            return res.status(400).json({ success: false, error: 'File sirine tidak valid atau tidak ditemukan.' });
        }
        config.sirineFile = sirineFile;
    }
    if (masterVolume !== undefined) {
        const vol = parseInt(masterVolume);
        if (!isNaN(vol) && vol >= 0 && vol <= 100) {
            config.masterVolume = vol;
            setSystemVolume(vol);
            setMpvVolume(vol);
        }
    }
    saveAudioConfig(config);
    logReq(req, 'AUDIO_CONFIG_UPDATE', `alarm=${config.alarmFile}, sirine=${config.sirineFile}, volume=${config.masterVolume}%`);
    res.json({ success: true, message: 'Konfigurasi audio berhasil diperbarui!', config });
});

// 3. Upload audio file
app.post('/api/audio/upload', requireSuperadmin, (req, res) => {
    audioUpload.single('audioFile')(req, res, (err) => {
        if (err) {
            return res.status(400).json({ error: err.message });
        }
        if (!req.file) {
            return res.status(400).json({ error: 'Silakan pilih file audio untuk diunggah!' });
        }
        try {
            const lib = readAudioLibrary();
            lib.push({
                filename: req.file.filename,
                size: req.file.size,
                mtime: new Date().toISOString(),
                isDefault: false,
                defaultChannel: 'stereo'
            });
            saveAudioLibrary(lib);
            logReq(req, 'AUDIO_UPLOAD', `Upload audio "${req.file.filename}" (${req.file.size} byte)`);
            res.json({ success: true, message: `File audio "${req.file.filename}" berhasil diunggah!`, filename: req.file.filename });
        } catch (e) {
            res.status(500).json({ error: 'Gagal memperbarui database audio: ' + e.message });
        }
    });
});

// 4. List all audio files
app.get('/api/audio/list', requireSuperadmin, (req, res) => {
    try {
        const lib = readAudioLibrary();
        // Sort by mtime descending
        lib.sort((a, b) => new Date(b.mtime) - new Date(a.mtime));
        res.json({ success: true, files: lib });
    } catch (e) {
        res.status(500).json({ error: 'Gagal membaca library audio: ' + e.message });
    }
});

// 5. Delete an audio file
app.delete('/api/audio/:filename', requireSuperadmin, (req, res) => {
    const filename = req.params.filename;
    if (!isSafeAudioFilename(filename)) {
        return res.status(400).json({ error: 'Nama file tidak valid.' });
    }
    if (isDefaultFile(filename)) {
        return res.status(400).json({ error: `File default "${filename}" tidak dapat dihapus!` });
    }
    const filePath = path.resolve(AUDIO_DIR_PATH, filename);
    const libRoot = path.resolve(AUDIO_DIR_PATH) + path.sep;
    if (!filePath.startsWith(libRoot)) {
        return res.status(400).json({ error: 'Nama file tidak valid.' });
    }
    try {
        const lib = readAudioLibrary();
        const idx = lib.findIndex(item => item.filename === filename);
        if (idx !== -1) {
            lib.splice(idx, 1);
            saveAudioLibrary(lib);
        }
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
        logReq(req, 'AUDIO_DELETE', `Menghapus audio "${filename}"`);
        res.json({ success: true, message: `File audio "${filename}" berhasil dihapus!` });
    } catch (e) {
        res.status(500).json({ error: 'Gagal menghapus file.' });
    }
});

// 5b. Download an audio file from the library
app.get('/api/audio/download/:filename', requireSuperadmin, (req, res) => {
    const filename = req.params.filename;
    if (!isSafeAudioFilename(filename)) {
        return res.status(400).json({ error: 'Nama file tidak valid.' });
    }
    const filePath = getAudioFilePath(filename);
    if (!filePath) {
        return res.status(404).json({ error: 'File audio tidak ditemukan di server.' });
    }
    logReq(req, 'AUDIO_DOWNLOAD', `Download audio "${filename}"`);
    res.download(filePath, filename);
});

// 6. Update default channel configuration
app.post('/api/audio/update-channel', requireSuperadmin, (req, res) => {
    const { filename, defaultChannel } = req.body || {};
    if (!filename || !defaultChannel) {
        return res.status(400).json({ success: false, error: 'Filename dan defaultChannel harus diisi.' });
    }
    if (!isSafeAudioFilename(filename)) {
        return res.status(400).json({ success: false, error: 'Nama file tidak valid.' });
    }
    if (!['stereo', 'left', 'right'].includes(defaultChannel)) {
        return res.status(400).json({ success: false, error: 'Channel tidak valid.' });
    }
    try {
        const lib = readAudioLibrary();
        const found = lib.find(item => item.filename === filename);
        if (!found) {
            return res.status(404).json({ success: false, error: 'File tidak ditemukan di library.' });
        }
        found.defaultChannel = defaultChannel;
        saveAudioLibrary(lib);
        logReq(req, 'AUDIO_CHANNEL', `Channel default "${filename}" diubah ke ${defaultChannel}`);
        res.json({ success: true, message: 'Channel default berhasil diperbarui!' });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// Global state to track active speaker broadcast (direct mpv child, no shell)
let activeBroadcast = {
    proc: null,
    filename: null,
    isPaused: false
};

function resetActiveBroadcast() {
    activeBroadcast = { proc: null, filename: null, isPaused: false };
}

// Serialize start/stop transitions so concurrent requests cannot orphan an mpv process.
let broadcastQueue = Promise.resolve();
function enqueueBroadcast(task) {
    const run = broadcastQueue.then(task, task);
    broadcastQueue = run.catch(() => {});
    return run;
}

function stopActiveBroadcast() {
    return new Promise((resolve) => {
        const proc = activeBroadcast.proc;
        resetActiveBroadcast();
        if (!proc || proc.exitCode !== null) {
            return resolve();
        }
        let finished = false;
        const finish = () => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            resolve();
        };
        try {
            proc.kill('SIGTERM');
        } catch (e) {
            return finish();
        }
        const timer = setTimeout(() => {
            try {
                if (proc.exitCode === null) proc.kill('SIGKILL');
            } catch (e) {}
            finish();
        }, 800);
        proc.once('exit', finish);
    });
}

function startMpvBroadcast(filePath, channel, filename) {
    return new Promise((resolve, reject) => {
        const args = ['--no-video', '--volume=100', MPV_IPC_ARG];
        if (channel === 'left') {
            args.push('--af=lavfi=[pan=stereo|c0=c0|c1=0*c0]');
        } else if (channel === 'right') {
            args.push('--af=lavfi=[pan=stereo|c0=0*c0|c1=c0]');
        }
        args.push(filePath);

        let proc;
        try {
            proc = spawn('mpv', args, { stdio: 'ignore' });
        } catch (err) {
            return reject(err);
        }
        let settled = false;
        proc.once('error', (err) => {
            if (activeBroadcast.proc === proc) resetActiveBroadcast();
            if (!settled) {
                settled = true;
                reject(err);
            }
        });
        proc.once('spawn', () => {
            if (settled) return;
            settled = true;
            activeBroadcast = { proc, filename, isPaused: false };
            resolve(proc);
        });
        proc.once('exit', () => {
            if (activeBroadcast.proc === proc) resetActiveBroadcast();
        });
    });
}

// 6. Play broadcast on server speakers
app.post('/api/audio/play', requireSuperadmin, async (req, res) => {
    const { filename, channel } = req.body || {};
    if (!isSafeAudioFilename(filename)) {
        return res.status(400).json({ error: 'Filename tidak valid.' });
    }
    const chosenChannel = channel === undefined ? 'stereo' : channel;
    if (!['stereo', 'left', 'right'].includes(chosenChannel)) {
        return res.status(400).json({ error: 'Channel tidak valid.' });
    }
    const filePath = getAudioFilePath(filename);
    if (!filePath) {
        return res.status(404).json({ error: 'File audio tidak ditemukan di server.' });
    }
    logReq(req, 'AUDIO_PLAY', `Memutar audio "${filename}" channel=${chosenChannel}`);
    try {
        await enqueueBroadcast(async () => {
            await stopActiveBroadcast();
            await startMpvBroadcast(filePath, chosenChannel, filename);
        });
        res.json({ success: true, message: `Memulai broadcast "${filename}"...`, filename });
    } catch (err) {
        console.error(`[MPV Broadcast Error]: ${err.message}`);
        res.status(500).json({ error: 'Gagal memulai pemutar audio di server.' });
    }
});

// 7. Pause broadcast (SIGSTOP)
app.post('/api/audio/pause', requireSuperadmin, (req, res) => {
    const proc = activeBroadcast.proc;
    if (!proc || proc.exitCode !== null) {
        return res.status(400).json({ error: 'Tidak ada broadcast yang sedang berjalan.' });
    }
    if (activeBroadcast.isPaused) {
        return res.status(400).json({ error: 'Broadcast sudah di-pause.' });
    }
    try {
        proc.kill('SIGSTOP');
        activeBroadcast.isPaused = true;
        logReq(req, 'AUDIO_PAUSE', `Pause audio "${activeBroadcast.filename || '-'}"`);
        res.json({ success: true, message: 'Broadcast di-pause.' });
    } catch (e) {
        res.status(500).json({ error: 'Gagal mem-pause broadcast.' });
    }
});

// 8. Resume broadcast (SIGCONT)
app.post('/api/audio/resume', requireSuperadmin, (req, res) => {
    const proc = activeBroadcast.proc;
    if (!proc || proc.exitCode !== null) {
        return res.status(400).json({ error: 'Tidak ada broadcast yang sedang berjalan.' });
    }
    if (!activeBroadcast.isPaused) {
        return res.status(400).json({ error: 'Broadcast tidak sedang di-pause.' });
    }
    try {
        proc.kill('SIGCONT');
        activeBroadcast.isPaused = false;
        logReq(req, 'AUDIO_RESUME', `Lanjut audio "${activeBroadcast.filename || '-'}"`);
        res.json({ success: true, message: 'Broadcast dilanjutkan.' });
    } catch (e) {
        res.status(500).json({ error: 'Gagal melanjutkan broadcast.' });
    }
});

// 9. Stop broadcast
app.post('/api/audio/stop', requireSuperadmin, async (req, res) => {
    if (!activeBroadcast.proc) {
        return res.json({ success: true, message: 'Tidak ada broadcast yang aktif.' });
    }
    try {
        const stoppedFile = activeBroadcast.filename || '-';
        await enqueueBroadcast(() => stopActiveBroadcast());
        logReq(req, 'AUDIO_STOP', `Menghentikan audio "${stoppedFile}"`);
        res.json({ success: true, message: 'Broadcast dihentikan.' });
    } catch (e) {
        res.status(500).json({ error: 'Gagal menghentikan broadcast.' });
    }
});

// --- API: Trigger Alarm (Channel 1) ---
app.post('/api/trigger-alarm', requireAdminOrSuperadmin, async (req, res) => {
    console.log(`Alarm CH1 dipicu oleh: ${req.session.user.username}`);
    const config = readAudioConfig();
    const alarmFile = getAudioFilePath(config.alarmFile);

    if (!alarmFile) {
        console.error("[MPV CH1 Error]: Audio file not found.");
        return res.status(404).json({ error: "File audio alarm tidak ditemukan." });
    }

    logReq(req, 'ALARM', `Membunyikan alarm CH1 file=${config.alarmFile}`);
    try {
        await enqueueBroadcast(async () => {
            await stopActiveBroadcast();
            await startMpvBroadcast(alarmFile, 'left', config.alarmFile);
        });
        res.json({ success: true, message: "Alarm (Channel 1) berhasil dibunyikan!" });
    } catch (err) {
        console.error(`[MPV CH1 Error]: ${err.message}`);
        res.status(500).json({ error: "Gagal membunyikan alarm di server." });
    }
});

app.post('/api/trigger-sirine', requireAdminOrSuperadmin, async (req, res) => {
    console.log(`Sirine CH2 dipicu oleh: ${req.session.user.username}`);
    const config = readAudioConfig();
    const sirineFile = getAudioFilePath(config.sirineFile);

    if (!sirineFile) {
        console.error("[MPV CH2 Error]: Audio file not found.");
        return res.status(404).json({ error: "File audio sirine tidak ditemukan." });
    }

    logReq(req, 'SIRINE', `Membunyikan sirine CH2 file=${config.sirineFile}`);
    try {
        await enqueueBroadcast(async () => {
            await stopActiveBroadcast();
            await startMpvBroadcast(sirineFile, 'right', config.sirineFile);
        });
        res.json({ success: true, message: "Sirine (Channel 2) berhasil dibunyikan!" });
    } catch (err) {
        console.error(`[MPV CH2 Error]: ${err.message}`);
        res.status(500).json({ error: "Gagal membunyikan sirine di server." });
    }
});

// --- SOCKET.IO: Jembatan Data AI ---
io.on('connection', (socket) => {
    console.log('Client/Detector terhubung ke Socket.io');

    // Menerima data koordinat dari detector.py
    socket.on('detection', (payload) => {
        io.emit('update-overlay', payload);
    });
});

// JSON error handler: return clean messages instead of stack traces.
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err && err.type === 'entity.parse.failed') {
        return res.status(400).json({ success: false, message: 'Format JSON tidak valid.' });
    }
    console.error('[Server Error]', err && err.message);
    res.status(500).json({ success: false, error: 'Terjadi kesalahan pada server.' });
});

// --- START SERVER ---
const PORT = 8000;
startStorageMonitor();

// Build/refresh the SQLite recordings index in the background. After the first
// full scan only newly completed files are parsed, so later scans are fast.
dataStore.refreshRecordingIndex()
    .then(result => console.log(`[RecordingIndex] Siap: ${result.total} rekaman (${result.added} baru, ${result.durationMs} ms)`))
    .catch(err => console.error('[RecordingIndex] Scan awal gagal:', err.message));
const recordingIndexTimer = setInterval(() => {
    dataStore.refreshRecordingIndex().catch(err => console.error('[RecordingIndex] Scan berkala gagal:', err.message));
}, 60000);
if (recordingIndexTimer.unref) recordingIndexTimer.unref();

// Remove stale HLS segments left behind by restarted/offline cameras.
function cleanupOldStreamSegments() {
    const streamsDir = path.join(__dirname, 'Streams');
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    fs.readdir(streamsDir, { withFileTypes: true }, (err, entries) => {
        if (err) return;
        for (const entry of entries) {
            if (!entry.isDirectory() || !/^cam[1-4]$/.test(entry.name)) continue;
            const camDir = path.join(streamsDir, entry.name);
            fs.readdir(camDir, (readErr, files) => {
                if (readErr) return;
                for (const file of files) {
                    if (!/^seg\d+\.ts$/.test(file) && file !== 'index.m3u8') continue;
                    const filePath = path.join(camDir, file);
                    fs.stat(filePath, (statErr, stat) => {
                        if (statErr) return;
                        if (stat.mtimeMs < cutoff) fs.unlink(filePath, () => {});
                    });
                }
            });
        }
    });
}
cleanupOldStreamSegments();
const streamCleanupTimer = setInterval(cleanupOldStreamSegments, 60 * 60 * 1000);
if (streamCleanupTimer.unref) streamCleanupTimer.unref();

// Initialize ALSA/PipeWire hardware volume from configuration on startup
try {
    const startupConfig = readAudioConfig();
    const startupVol = startupConfig.masterVolume !== undefined ? startupConfig.masterVolume : 100;
    setSystemVolume(startupVol);
} catch (e) {
    console.error(`Failed to initialize startup volume: ${e.message}`);
}

http.listen(PORT, () => {
    console.log(`CCTV Monitoring Server berjalan di http://localhost:${PORT}`);
});