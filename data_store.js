const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const CAMERAS = ['cam1', 'cam2', 'cam3', 'cam4'];
const RECORDING_FILENAME_RE = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})\.mp4$/;

function parseRecordingTimestampMs(filename) {
    const m = RECORDING_FILENAME_RE.exec(filename);
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    const day = Number(m[3]);
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    const date = new Date(year, month, day, hour, minute, 0, 0);
    if (Number.isNaN(date.getTime())) return null;
    return date.getTime();
}

function parseLegacyTimestamp(ts) {
    if (!ts) return 0;
    const str = String(ts).trim();
    const m = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})[,\s]+(\d{1,2})[.:](\d{1,2})(?:[.:](\d{1,2}))?/);
    if (m) {
        const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
        if (!Number.isNaN(d.getTime())) return d.getTime();
    }
    const parsed = Date.parse(str);
    return Number.isNaN(parsed) ? 0 : parsed;
}

function splitLegacyAction(action) {
    const raw = String(action || 'UNKNOWN').trim();
    const idx = raw.indexOf(':');
    if (idx === -1) return { action: raw || 'UNKNOWN', detail: 'Legacy activity record' };
    const base = raw.slice(0, idx).trim() || 'UNKNOWN';
    const suffix = raw.slice(idx + 1).trim();
    return { action: base, detail: suffix || 'Legacy activity record' };
}

function createDataStore({ dbPath, legacyLogPath, getRecordingRoots, logger = console }) {
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA busy_timeout = 5000');

    db.exec(`
        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS activity_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            epoch_ms INTEGER NOT NULL,
            timestamp TEXT NOT NULL,
            timestamp_iso TEXT,
            username TEXT NOT NULL,
            role TEXT NOT NULL,
            action TEXT NOT NULL,
            detail TEXT,
            ip TEXT,
            user_agent TEXT,
            path TEXT,
            method TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_activity_epoch ON activity_logs(epoch_ms DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_activity_username ON activity_logs(username);
        CREATE INDEX IF NOT EXISTS idx_activity_action ON activity_logs(action);

        CREATE TABLE IF NOT EXISTS recordings (
            cam TEXT NOT NULL,
            filename TEXT NOT NULL,
            timestamp_ms INTEGER NOT NULL,
            date_str TEXT NOT NULL,
            size_bytes INTEGER NOT NULL DEFAULT 0,
            mtime_ms INTEGER NOT NULL DEFAULT 0,
            has_detection INTEGER NOT NULL DEFAULT 0,
            event_count INTEGER NOT NULL DEFAULT 0,
            summary_json TEXT,
            labels_json TEXT,
            path TEXT,
            PRIMARY KEY (cam, filename)
        );
        CREATE INDEX IF NOT EXISTS idx_recordings_ts ON recordings(timestamp_ms DESC);
        CREATE INDEX IF NOT EXISTS idx_recordings_cam_ts ON recordings(cam, timestamp_ms DESC);
        CREATE INDEX IF NOT EXISTS idx_recordings_date ON recordings(date_str);
        CREATE INDEX IF NOT EXISTS idx_recordings_detection ON recordings(has_detection);

        CREATE TABLE IF NOT EXISTS recording_labels (
            cam TEXT NOT NULL,
            filename TEXT NOT NULL,
            label TEXT NOT NULL,
            PRIMARY KEY (cam, filename, label),
            FOREIGN KEY (cam, filename) REFERENCES recordings(cam, filename) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_recording_labels_label ON recording_labels(label);
    `);

    const stmt = {
        getMeta: db.prepare('SELECT value FROM meta WHERE key = ?'),
        setMeta: db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
        insertLog: db.prepare(`INSERT INTO activity_logs
            (epoch_ms, timestamp, timestamp_iso, username, role, action, detail, ip, user_agent, path, method)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
        insertRecording: db.prepare(`INSERT INTO recordings
            (cam, filename, timestamp_ms, date_str, size_bytes, mtime_ms, has_detection, event_count, summary_json, labels_json, path)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(cam, filename) DO UPDATE SET
                timestamp_ms = excluded.timestamp_ms,
                date_str = excluded.date_str,
                size_bytes = excluded.size_bytes,
                mtime_ms = excluded.mtime_ms,
                has_detection = excluded.has_detection,
                event_count = excluded.event_count,
                summary_json = excluded.summary_json,
                labels_json = excluded.labels_json,
                path = excluded.path`),
        deleteLabelsForFile: db.prepare('DELETE FROM recording_labels WHERE cam = ? AND filename = ?'),
        insertLabel: db.prepare('INSERT OR IGNORE INTO recording_labels(cam, filename, label) VALUES (?, ?, ?)'),
        deleteRecording: db.prepare('DELETE FROM recordings WHERE cam = ? AND filename = ?')
    };

    function getMeta(key) {
        const row = stmt.getMeta.get(key);
        return row ? row.value : null;
    }

    function setMeta(key, value) {
        stmt.setMeta.run(key, String(value));
    }

    function migrateLegacyActivity() {
        if (getMeta('legacy_login_logs_v1') === '1') return;
        let legacy = [];
        try {
            if (legacyLogPath && fs.existsSync(legacyLogPath)) {
                const parsed = JSON.parse(fs.readFileSync(legacyLogPath, 'utf8'));
                if (Array.isArray(parsed)) legacy = parsed;
            }
        } catch (err) {
            logger.warn('[Activity] Gagal membaca legacy login_logs.json:', err.message);
        }
        if (legacy.length > 0) {
            db.exec('BEGIN');
            try {
                // login_logs.json stores newest entries first. Insert oldest first so IDs follow time.
                for (let i = legacy.length - 1; i >= 0; i--) {
                    const item = legacy[i] || {};
                    const parsedTs = parseLegacyTimestamp(item.timestamp);
                    const epochMs = parsedTs || (Date.now() - (legacy.length - i) * 1000);
                    const { action, detail } = splitLegacyAction(item.action);
                    stmt.insertLog.run(
                        epochMs,
                        item.timestamp || new Date(epochMs).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
                        new Date(epochMs).toISOString(),
                        item.username || 'unknown',
                        item.role || 'unknown',
                        action,
                        detail,
                        '',
                        '',
                        '',
                        ''
                    );
                }
                db.exec('COMMIT');
            } catch (err) {
                try { db.exec('ROLLBACK'); } catch (e) {}
                logger.error('[Activity] Migrasi legacy log gagal:', err.message);
            }
        }
        setMeta('legacy_login_logs_v1', '1');
    }

    migrateLegacyActivity();

    function logActivity({ username, role, action, detail = '', ip = '', userAgent = '', path: reqPath = '', method = '' }) {
        const now = Date.now();
        const entry = {
            epochMs: now,
            timestamp: new Date(now).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
            timestampIso: new Date(now).toISOString(),
            username: String(username || 'system').slice(0, 80),
            role: String(role || 'system').slice(0, 40),
            action: String(action || 'UNKNOWN').toUpperCase().slice(0, 80),
            detail: String(detail || '').slice(0, 1000),
            ip: String(ip || '').slice(0, 100),
            userAgent: String(userAgent || '').slice(0, 300),
            path: String(reqPath || '').slice(0, 300),
            method: String(method || '').slice(0, 12)
        };
        try {
            stmt.insertLog.run(
                entry.epochMs, entry.timestamp, entry.timestampIso,
                entry.username, entry.role, entry.action, entry.detail,
                entry.ip, entry.userAgent, entry.path, entry.method
            );
        } catch (err) {
            logger.error('[Activity] Gagal menyimpan log:', err.message);
        }
        return entry;
    }

    function actionGroupCondition(group) {
        const g = String(group || 'all').toLowerCase();
        switch (g) {
            case 'auth':
                return { sql: "action IN ('LOGIN','LOGIN_FAILED','LOGOUT','GUEST_LOGIN','LOGIN_RATE_LIMITED')", params: [] };
            case 'view':
                return { sql: "action IN ('VIEW_OPEN')", params: [] };
            case 'playback':
                return { sql: "(action LIKE 'PLAYBACK_%' OR action LIKE 'TIMELINE_%' OR action LIKE 'RECORDING_%' OR action LIKE 'EVENT_%' OR action LIKE 'FILTER_%' OR action LIKE 'JUMP_%')", params: [] };
            case 'alarm':
                return { sql: "action IN ('ALARM','SIRINE')", params: [] };
            case 'audio':
                return { sql: "action LIKE 'AUDIO_%'", params: [] };
            case 'account':
                return { sql: "action IN ('CREATE_ACCOUNT','MODIFY_ACCOUNT','DELETE_ACCOUNT')", params: [] };
            case 'system':
                return { sql: "(action LIKE 'SYSTEM_%' OR action IN ('EXPORT_LOG','RECORDING_DOWNLOAD','AUDIO_DOWNLOAD','ACCESS_DENIED','THEME_CHANGE','FULLSCREEN_TOGGLE'))", params: [] };
            default:
                return null;
        }
    }

    function queryLogs({ limit = 300, offset = 0, q = '', actionGroup = 'all' } = {}) {
        const safeLimit = Math.max(1, Math.min(parseInt(limit, 10) || 300, 1000));
        const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
        const where = [];
        const params = [];
        if (q && String(q).trim()) {
            const like = `%${String(q).trim().toLowerCase()}%`;
            where.push(`(lower(username) LIKE ? OR lower(role) LIKE ? OR lower(action) LIKE ? OR lower(coalesce(detail,'')) LIKE ? OR lower(coalesce(ip,'')) LIKE ? OR lower(coalesce(path,'')) LIKE ?)`);
            params.push(like, like, like, like, like, like);
        }
        const group = actionGroupCondition(actionGroup);
        if (group) {
            where.push(group.sql);
            params.push(...group.params);
        }
        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const totalRow = db.prepare(`SELECT COUNT(*) AS count FROM activity_logs ${whereSql}`).get(...params);
        const total = Number(totalRow ? totalRow.count : 0);
        const rows = db.prepare(`SELECT id, epoch_ms, timestamp, timestamp_iso, username, role, action, detail, ip, user_agent, path, method
            FROM activity_logs ${whereSql}
            ORDER BY epoch_ms DESC, id DESC
            LIMIT ? OFFSET ?`).all(...params, safeLimit, safeOffset);
        const logs = rows.map(r => ({
            id: r.id,
            epochMs: r.epoch_ms,
            timestamp: r.timestamp,
            timestampIso: r.timestamp_iso,
            username: r.username,
            role: r.role,
            action: r.action,
            detail: r.detail || '',
            ip: r.ip || '',
            userAgent: r.user_agent || '',
            path: r.path || '',
            method: r.method || ''
        }));
        return { logs, total, limit: safeLimit, offset: safeOffset, hasMore: safeOffset + logs.length < total };
    }

    const indexState = {
        ready: false,
        building: false,
        lastScanMs: 0,
        lastDurationMs: 0,
        total: 0,
        added: 0,
        updated: 0,
        removed: 0,
        error: null
    };
    let scanPromise = null;

    async function scanCam(cam, roots, cutoffMs, summary) {
        const filesByRoot = new Map();
        for (const root of roots) {
            if (!root || !root.isMounted) continue;
            const dir = path.resolve(root.basePath, cam);
            try {
                const names = await fs.promises.readdir(dir);
                for (const name of names) {
                    if (!RECORDING_FILENAME_RE.test(name)) continue;
                    if (!filesByRoot.has(name)) filesByRoot.set(name, dir);
                }
            } catch (err) {
                if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') {
                    logger.warn(`[RecordingIndex] readdir gagal ${dir}: ${err.message}`);
                }
            }
        }

        const existingRows = db.prepare('SELECT filename, path FROM recordings WHERE cam = ?').all(cam);
        const existing = new Set(existingRows.map(r => r.filename));
        const existingPathByFile = new Map(existingRows.map(r => [r.filename, r.path || '']));
        const mountedBasePaths = roots.filter(r => r && r.isMounted).map(r => path.resolve(r.basePath));
        const unmountedBasePaths = roots.filter(r => r && !r.isMounted).map(r => path.resolve(r.basePath));
        const seen = new Set();
        const newFiles = [];
        for (const filename of filesByRoot.keys()) {
            if (existing.has(filename)) {
                seen.add(filename);
            } else {
                newFiles.push(filename);
            }
        }

        const batchSize = 40;
        for (let i = 0; i < newFiles.length; i += batchSize) {
            const batch = newFiles.slice(i, i + batchSize);
            const prepared = [];
            await Promise.all(batch.map(async (filename) => {
                const dir = filesByRoot.get(filename);
                const filePath = path.join(dir, filename);
                try {
                    const stat = await fs.promises.stat(filePath);
                    if (stat.size < 200 * 1024) return;
                    if (cutoffMs - stat.mtimeMs < 65000) return;
                    const timestampMs = parseRecordingTimestampMs(filename);
                    if (timestampMs === null) return;
                    let summaryObj = {};
                    let eventCount = 0;
                    const labelsSet = new Set();
                    const sidecarPath = filePath.replace(/\.mp4$/, '.json');
                    try {
                        const raw = await fs.promises.readFile(sidecarPath, 'utf8');
                        const content = JSON.parse(raw);
                        if (content && typeof content.summary === 'object' && content.summary) {
                            for (const [label, count] of Object.entries(content.summary)) {
                                if (Number(count) > 0) {
                                    summaryObj[label] = Number(count);
                                    labelsSet.add(label);
                                }
                            }
                        }
                        if (content && Array.isArray(content.events)) {
                            eventCount = content.events.length;
                            for (const ev of content.events) {
                                if (Array.isArray(ev.categories)) ev.categories.forEach(c => labelsSet.add(String(c)));
                                if (ev.classes && typeof ev.classes === 'object') {
                                    Object.keys(ev.classes).forEach(c => labelsSet.add(String(c)));
                                }
                            }
                        } else if (content && Number(content.eventCount)) {
                            eventCount = Number(content.eventCount);
                        }
                    } catch (sidecarErr) {
                        // A recording without a sidecar simply has no detections.
                    }
                    prepared.push({
                        cam,
                        filename,
                        timestampMs,
                        dateStr: filename.slice(0, 10),
                        sizeBytes: stat.size,
                        mtimeMs: Math.round(stat.mtimeMs),
                        hasDetection: labelsSet.size > 0 || eventCount > 0 ? 1 : 0,
                        eventCount,
                        summaryJson: JSON.stringify(summaryObj),
                        labels: Array.from(labelsSet).sort(),
                        path: filePath
                    });
                } catch (err) {
                    // File vanished between readdir and stat.
                }
            }));
            if (prepared.length === 0) continue;
            db.exec('BEGIN');
            try {
                for (const item of prepared) {
                    stmt.insertRecording.run(
                        item.cam, item.filename, item.timestampMs, item.dateStr,
                        item.sizeBytes, item.mtimeMs, item.hasDetection, item.eventCount,
                        item.summaryJson, JSON.stringify(item.labels), item.path
                    );
                    stmt.deleteLabelsForFile.run(item.cam, item.filename);
                    for (const label of item.labels) stmt.insertLabel.run(item.cam, item.filename, label);
                    seen.add(item.filename);
                    summary.added++;
                }
                db.exec('COMMIT');
            } catch (err) {
                try { db.exec('ROLLBACK'); } catch (e) {}
                logger.error('[RecordingIndex] Batch insert gagal:', err.message);
            }
            // Yield to the event loop between batches so HTTP requests stay responsive.
            await new Promise(resolve => setImmediate(resolve));
        }

        for (const filename of existing) {
            if (seen.has(filename)) continue;
            // If a preferred storage root is temporarily unmounted, keep its index rows
            // instead of dropping history while the disk is offline.
            const storedPath = existingPathByFile.get(filename) || '';
            const belongsToMissingRoot = unmountedBasePaths.some(base => storedPath.startsWith(base + path.sep) || storedPath === base);
            if (belongsToMissingRoot) continue;
            try {
                stmt.deleteRecording.run(cam, filename);
                summary.removed++;
            } catch (err) {}
        }
        summary.scanned += filesByRoot.size;
    }

    async function doScan() {
        const started = Date.now();
        indexState.building = true;
        indexState.error = null;
        const summary = { added: 0, removed: 0, scanned: 0 };
        try {
            const roots = typeof getRecordingRoots === 'function' ? getRecordingRoots() : [];
            const cutoffMs = Date.now();
            for (const cam of CAMERAS) {
                await scanCam(cam, roots, cutoffMs, summary);
                await new Promise(resolve => setImmediate(resolve));
            }
            const totalRow = db.prepare('SELECT COUNT(*) AS count FROM recordings').get();
            indexState.total = Number(totalRow ? totalRow.count : 0);
            indexState.ready = true;
            indexState.lastScanMs = Date.now();
            indexState.lastDurationMs = indexState.lastScanMs - started;
            indexState.added = summary.added;
            indexState.removed = summary.removed;
            return { ...summary, total: indexState.total, durationMs: indexState.lastDurationMs };
        } catch (err) {
            indexState.error = err.message;
            logger.error('[RecordingIndex] Scan gagal:', err.message);
            throw err;
        } finally {
            indexState.building = false;
        }
    }

    function refreshRecordingIndex() {
        if (scanPromise) return scanPromise;
        scanPromise = doScan().finally(() => { scanPromise = null; });
        return scanPromise;
    }

    function normalizeCams(cams) {
        if (!cams || cams.length === 0) return [...CAMERAS];
        const set = new Set();
        for (const cam of Array.isArray(cams) ? cams : String(cams).split(',')) {
            const c = String(cam).trim();
            if (CAMERAS.includes(c)) set.add(c);
        }
        return set.size ? Array.from(set) : [...CAMERAS];
    }

    function queryRecordings({ cams, startMs, endMs, hasDetection = 'all', labels = [], page = 1, limit = 20, sort = 'timestamp', order = 'desc' } = {}) {
        const camList = normalizeCams(cams);
        const safeLimit = Math.max(1, Math.min(parseInt(limit, 10) || 20, 5000));
        const safePage = Math.max(1, parseInt(page, 10) || 1);
        const where = [`cam IN (${camList.map(() => '?').join(',')})`];
        const params = [...camList];
        if (Number.isFinite(Number(startMs)) && startMs !== '' && startMs !== null && startMs !== undefined) {
            where.push('timestamp_ms >= ?');
            params.push(Number(startMs));
        }
        if (Number.isFinite(Number(endMs)) && endMs !== '' && endMs !== null && endMs !== undefined) {
            where.push('timestamp_ms < ?');
            params.push(Number(endMs));
        }
        if (hasDetection === 'yes' || hasDetection === '1' || hasDetection === true) {
            where.push('has_detection = 1');
        } else if (hasDetection === 'no' || hasDetection === '-1' || hasDetection === false) {
            where.push('has_detection = 0');
        }
        const labelList = (Array.isArray(labels) ? labels : String(labels || '').split(','))
            .map(l => String(l).trim()).filter(Boolean);
        for (const label of labelList) {
            where.push('EXISTS (SELECT 1 FROM recording_labels rl WHERE rl.cam = recordings.cam AND rl.filename = recordings.filename AND rl.label = ?)');
            params.push(label);
        }
        const sortMap = {
            timestamp: 'timestamp_ms',
            start_time: 'timestamp_ms',
            cam: 'cam',
            stream: 'cam',
            filename: 'filename',
            size: 'size_bytes'
        };
        const sortCol = sortMap[String(sort || 'timestamp')] || 'timestamp_ms';
        const sortDir = String(order || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
        const whereSql = `WHERE ${where.join(' AND ')}`;
        const totalRow = db.prepare(`SELECT COUNT(*) AS count FROM recordings ${whereSql}`).get(...params);
        const total = Number(totalRow ? totalRow.count : 0);
        const pages = Math.max(1, Math.ceil(total / safeLimit));
        const offset = (safePage - 1) * safeLimit;
        const rows = db.prepare(`SELECT cam, filename, timestamp_ms, date_str, size_bytes, mtime_ms, has_detection, event_count, summary_json, labels_json
            FROM recordings ${whereSql}
            ORDER BY ${sortCol} ${sortDir}, filename ${sortDir}
            LIMIT ? OFFSET ?`).all(...params, safeLimit, offset);
        const recordings = rows.map(r => {
            let summary = {};
            let labelsOut = [];
            try { summary = JSON.parse(r.summary_json || '{}'); } catch (e) {}
            try { labelsOut = JSON.parse(r.labels_json || '[]'); } catch (e) {}
            return {
                cam: r.cam,
                filename: r.filename,
                timestampMs: r.timestamp_ms,
                date: r.date_str,
                sizeBytes: r.size_bytes,
                mtimeMs: r.mtime_ms,
                hasDetection: Boolean(r.has_detection),
                eventCount: r.event_count,
                summary,
                labels: labelsOut
            };
        });
        return {
            recordings,
            pagination: { page: safePage, limit: safeLimit, total, pages },
            indexing: getIndexStatus()
        };
    }

    function getRecordingDates({ cams, startMs, endMs } = {}) {
        const camList = normalizeCams(cams);
        const where = [`cam IN (${camList.map(() => '?').join(',')})`];
        const params = [...camList];
        if (Number.isFinite(Number(startMs)) && startMs !== '' && startMs !== null && startMs !== undefined) {
            where.push('timestamp_ms >= ?');
            params.push(Number(startMs));
        }
        if (Number.isFinite(Number(endMs)) && endMs !== '' && endMs !== null && endMs !== undefined) {
            where.push('timestamp_ms < ?');
            params.push(Number(endMs));
        }
        const rows = db.prepare(`SELECT date_str, COUNT(*) AS count FROM recordings WHERE ${where.join(' AND ')} GROUP BY date_str ORDER BY date_str ASC`).all(...params);
        return { dates: rows.map(r => ({ date: r.date_str, count: r.count })), total: rows.reduce((a, r) => a + Number(r.count), 0) };
    }

    function getRecordingLabels({ cams } = {}) {
        const camList = normalizeCams(cams);
        const rows = db.prepare(`SELECT label, COUNT(*) AS count FROM recording_labels WHERE cam IN (${camList.map(() => '?').join(',')}) GROUP BY label ORDER BY label ASC`).all(...camList);
        return { labels: rows.map(r => ({ label: r.label, count: r.count })) };
    }

    function getIndexStatus() {
        return { ...indexState };
    }

    return {
        db,
        logActivity,
        queryLogs,
        refreshRecordingIndex,
        queryRecordings,
        getRecordingDates,
        getRecordingLabels,
        getIndexStatus,
        parseRecordingTimestampMs
    };
}

module.exports = { createDataStore, parseRecordingTimestampMs, CAMERAS };
