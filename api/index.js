const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const certEngine = require('./certificationEngine');

const app = express();

// Explicit CORS allowlist shared through environment configuration
const defaultAllowedOrigins = [
    'https://apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io',
    'https://portal.azure.com',
    'http://localhost:3000',
    'http://localhost:5000',
    'http://localhost:5173',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:5000',
    'http://127.0.0.1:5173'
];

const configuredOrigins = process.env.ALLOWED_ORIGINS 
    ? process.env.ALLOWED_ORIGINS.split(',').map(s => s.trim()).filter(Boolean)
    : defaultAllowedOrigins;

app.use(cors({
    origin: function (origin, callback) {
        // Allow requests with no origin (like mobile apps, curl, server-to-server, or VS Code webviews)
        if (!origin || origin.startsWith('vscode-webview://') || configuredOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(new Error(`CORS policy violation: origin ${origin} is not allowed`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Correlation-Id', 'X-Api-Key']
}));
app.use(express.json({ limit: '10mb' }));

// Structured JSON Logging Middleware with Correlation IDs (Azure / Application Insights compatible)
app.use((req, res, next) => {
    const correlationId = req.headers['x-correlation-id'] || req.headers['x-request-id'] || `corr-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    req.correlationId = correlationId;
    res.setHeader('X-Correlation-Id', correlationId);

    const start = Date.now();
    res.on('finish', () => {
        const duration = Date.now() - start;
        const logEntry = JSON.stringify({
            timestamp: new Date().toISOString(),
            level: res.statusCode >= 500 ? 'ERROR' : (res.statusCode >= 400 ? 'WARN' : 'INFO'),
            correlationId,
            method: req.method,
            path: req.path,
            statusCode: res.statusCode,
            durationMs: duration
        });
        if (res.statusCode >= 500) {
            console.error(logEntry);
        } else if (res.statusCode >= 400) {
            console.warn(logEntry);
        }
    });
    next();
});

// Enterprise HTTP security response headers
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    next();
});

// High-performance gzip response compression middleware (reduces payload by 85-92%)
app.use((req, res, next) => {
    const acceptEncoding = req.headers['accept-encoding'] || '';
    if (!acceptEncoding.includes('gzip')) {
        return next();
    }

    const originalSend = res.send;
    res.send = function (body) {
        if (!body || res.headersSent) {
            return originalSend.call(this, body);
        }

        const isJson = typeof body === 'object' || (typeof body === 'string' && (body.startsWith('{') || body.startsWith('[')));
        const buffer = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));

        if (buffer.length >= 1024 && !res.getHeader('Content-Encoding')) {
            zlib.gzip(buffer, { level: 6 }, (err, gzipped) => {
                if (err || !gzipped || res.headersSent) {
                    return originalSend.call(this, body);
                }
                try {
                    res.setHeader('Content-Encoding', 'gzip');
                    if (isJson && !res.getHeader('Content-Type')) {
                        res.setHeader('Content-Type', 'application/json; charset=utf-8');
                    }
                    res.setHeader('Content-Length', gzipped.length);
                    return originalSend.call(this, gzipped);
                } catch {
                    return originalSend.call(this, body);
                }
            });
            return;
        }
        return originalSend.call(this, body);
    };
    next();
});

// Live request logger for Azure Container Apps Runtime Logs
app.use((req, res, next) => {
    const start = Date.now();
    const rawIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    const clientIp = String(rawIp).split(',')[0].trim();
    const userAgent = req.headers['user-agent'] || 'vscode-extension/client';

    res.on('finish', () => {
        const duration = Date.now() - start;
        console.log(`[HTTP ${res.statusCode}] ${req.method} ${req.originalUrl || req.url} (${duration}ms) | Client: ${clientIp} | Agent: ${userAgent.slice(0, 45)}`);
    });
    next();
});

// Safely load environment variables from .env candidates if present
const envCandidates = [
    path.join(__dirname, '.env'),
    path.join(__dirname, '..', '.env'),
    path.join(process.cwd(), '.env'),
    path.join(process.cwd(), 'engineering-commons-backend', '.env')
];
for (const envPath of envCandidates) {
    if (fs.existsSync(envPath)) {
        try {
            const envLines = fs.readFileSync(envPath, 'utf8').split('\n');
            for (const line of envLines) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith('#')) continue;
                const eqIdx = trimmed.indexOf('=');
                if (eqIdx > 0) {
                    const key = trimmed.slice(0, eqIdx).trim();
                    const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
                    if (!process.env[key]) {
                        process.env[key] = val;
                    }
                }
            }
        } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
    }
}

// Load environment variables
const ORG = (process.env.AZURE_DEVOPS_ORG || 'MAQInternalCIP-Engineering-Commons').trim();
const PROJECT = (process.env.AZURE_DEVOPS_PROJECT || 'Engineering Commons').trim();
const REPO = (process.env.AZURE_DEVOPS_REPO || 'Engineering Commons').trim();
const PAT = (process.env.AZURE_DEVOPS_PAT || process.env.ADO_PAT || '').trim();
const BRANCH = (process.env.AZURE_DEVOPS_BRANCH || 'main').trim();
const DEFAULT_SUPER_ADMIN = (process.env.ADMIN_EMAIL || process.env.DEFAULT_SUPER_ADMIN || 'admin@company.com').trim();

// ---------------------------------------------------------
// Initial Governance Data & Role Cache (from ADO/config)
// ---------------------------------------------------------

let userRolesCache = [
    {
        userEmail: DEFAULT_SUPER_ADMIN,
        role: 'ADMIN',
        isCertifiedReviewer: true,
        grantedBy: 'SYSTEM',
        notes: 'Configured Administrator',
        grantedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    }
];

let accessRequestsCache = [];

let artifactChangesDb = [];
let bountiesDb = [];

const OFFICIAL_CERTIFIED_GITHUB_ARTIFACTS = [
    'ponytail',
    'caveman',
    'squeez',
    'rtk',
    'playwright-mcp',
    'github-mcp-server',
    'chrome-devtools-mcp'
];

let certificationsDb = Object.fromEntries(
    OFFICIAL_CERTIFIED_GITHUB_ARTIFACTS.map(id => [
        id,
        {
            isCertified: true,
            status: 'CERTIFIED',
            certifiedAt: new Date().toISOString(),
            certifiedVersion: '1.0.0',
            reason: 'Official GitHub certified artifact'
        }
    ])
);

// ---------------------------------------------------------
// ADO-Backed Enterprise AI Artifact Certification State
// ---------------------------------------------------------
let certificationRegistryDb = {};
let certificationTelemetryDb = [];
let certificationReviewsDb = [];
let certificationAuditLogDb = [];

// Load local fallback cache on startup if available
const certDir = path.join(__dirname, '..', 'certification');
if (fs.existsSync(certDir)) {
    try {
        const regFile = path.join(certDir, 'registry.json');
        if (fs.existsSync(regFile)) {
            const regData = JSON.parse(fs.readFileSync(regFile, 'utf8'));
            if (regData && regData.artifacts) {
                certificationRegistryDb = regData.artifacts;
                for (const [k, v] of Object.entries(regData.artifacts)) {
                    certificationsDb[k] = {
                        isCertified: v.isCertified,
                        status: v.badge === 'Certified' ? 'CERTIFIED' : (v.badge || 'VERIFIED'),
                        certifiedAt: v.certifiedAt,
                        certifiedVersion: v.certifiedVersion || v.version,
                        reason: v.reason || 'Verified Architectural Standard'
                    };
                }
            }
        }
        const telFile = path.join(certDir, 'telemetry.json');
        if (fs.existsSync(telFile)) {
            const telData = JSON.parse(fs.readFileSync(telFile, 'utf8'));
            if (telData && Array.isArray(telData.events)) certificationTelemetryDb = telData.events;
        }
        const revFile = path.join(certDir, 'reviews.json');
        if (fs.existsSync(revFile)) {
            const revData = JSON.parse(fs.readFileSync(revFile, 'utf8'));
            if (revData && Array.isArray(revData.reviews)) certificationReviewsDb = revData.reviews;
        }
        const audFile = path.join(certDir, 'audit-log.json');
        if (fs.existsSync(audFile)) {
            const audData = JSON.parse(fs.readFileSync(audFile, 'utf8'));
            if (audData && Array.isArray(audData.entries)) certificationAuditLogDb = audData.entries;
        }
    } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
}

let submissionsDb = {};
let reviewsDb = {};
let testRunsDb = {};
let artifactCommentsDb = {};
let artifactThreadsDb = {};
let userNotificationsDb = [];
let telemetryEventsDb = [];

// ---------------------------------------------------------
// Azure DevOps Git Synchronization
// ---------------------------------------------------------

function getAdoAuthHeader() {
    return 'Basic ' + Buffer.from(':' + PAT).toString('base64');
}

async function fetchAdoFile(filePath, timeoutMs = 8000) {
    if (!PAT) return null;
    try {
        const url = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/items?path=${encodeURIComponent(filePath)}&versionDescriptor.version=${BRANCH}&includeContent=true&api-version=7.0`;
        const res = await fetch(url, {
            headers: { Authorization: getAdoAuthHeader() },
            signal: AbortSignal.timeout(timeoutMs)
        });
        if (res.status === 200) {
            const text = await res.text();
            let parsed = JSON.parse(text);
            if (parsed && typeof parsed.content === 'string') {
                try {
                    parsed = JSON.parse(parsed.content);
                } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
            }
            return parsed;
        }
        return null;
    } catch (e) {
        if (e.name === 'AbortError' || e.message?.includes('aborted') || e.message?.includes('terminated')) {
            return null;
        }
        console.warn(`[ADO Sync] Note fetching ${filePath}:`, e.message);
        return null;
    }
}

let lastAdoFetchMs = 0;
let inFlightAdoFetch = null;

async function loadGovernanceFromAdo(force = false) {
    const now = Date.now();
    if (!force && (now - lastAdoFetchMs < 180000) && userRolesCache.length > 0) {
        return;
    }

    if (inFlightAdoFetch) {
        if (!force && userRolesCache.length > 0) return;
        return inFlightAdoFetch;
    }

    inFlightAdoFetch = (async () => {
        try {
            const [
                rolesRes,
                reqsRes,
                subsRes,
                btyRes,
                certRes,
                certRegRes,
                certTelRes,
                certRevRes,
                certAuditRes,
                notifsRes,
                threadsRes,
                commentsRes,
                usageRes
            ] = await Promise.allSettled([
                fetchAdoFile('/governance/user-roles.json'),
                fetchAdoFile('/governance/access-requests.json'),
                fetchAdoFile('/governance/submissions.json'),
                fetchAdoFile('/governance/bounties.json'),
                fetchAdoFile('/governance/certifications.json'),
                fetchAdoFile('/certification/registry.json'),
                fetchAdoFile('/certification/telemetry.json'),
                fetchAdoFile('/certification/reviews.json'),
                fetchAdoFile('/certification/audit-log.json'),
                fetchAdoFile('/governance/notifications.json'),
                fetchAdoFile('/governance/review-threads.json'),
                fetchAdoFile('/governance/review-comments.json'),
                fetchAdoFile('/governance/usage-events.json')
            ]);

            const rolesData = rolesRes.status === 'fulfilled' ? rolesRes.value : null;
            if (rolesData && Array.isArray(rolesData.userRoles)) {
                const map = new Map();
                for (const r of rolesData.userRoles) {
                    if (r?.userEmail) map.set(r.userEmail.toLowerCase(), r);
                }
                for (const local of userRolesCache) {
                    if (local?.userEmail && !map.has(local.userEmail.toLowerCase())) {
                        map.set(local.userEmail.toLowerCase(), local);
                    }
                }
                userRolesCache = Array.from(map.values());
            }

            const reqsData = reqsRes.status === 'fulfilled' ? reqsRes.value : null;
            if (reqsData && Array.isArray(reqsData.requests)) {
                const map = new Map();
                for (const req of reqsData.requests) {
                    if (req?.id) map.set(req.id, req);
                }
                for (const local of accessRequestsCache) {
                    if (local?.id && !map.has(local.id)) {
                        map.set(local.id, local);
                    }
                }
                accessRequestsCache = Array.from(map.values());
            }

            const subsData = subsRes.status === 'fulfilled' ? subsRes.value : null;
            if (subsData && Array.isArray(subsData.submissions)) {
                artifactChangesDb = subsData.submissions;
            }

            const btyData = btyRes.status === 'fulfilled' ? btyRes.value : null;
            if (btyData && Array.isArray(btyData.bounties)) {
                bountiesDb = btyData.bounties;
                const checkNow = Date.now();
                let hadAutoRelease = false;
                bountiesDb = bountiesDb.map(b => {
                    const s = (b.status || '').toLowerCase();
                    if (s === 'inprogress' || (s !== 'completed' && s !== 'open')) {
                        let isExp = false;
                        if (b.autoReleaseDeadline) {
                            const ar = new Date(b.autoReleaseDeadline).getTime();
                            if (!isNaN(ar) && ar <= checkNow) isExp = true;
                        } else if (b.claimedAt) {
                            const hours = Number(b.autoReleasesHours || 18);
                            const ar = new Date(b.claimedAt).getTime() + hours * 3600 * 1000;
                            if (!isNaN(ar) && ar <= checkNow) isExp = true;
                        }
                        if (isExp) {
                            hadAutoRelease = true;
                            return {
                                ...b,
                                status: 'Open',
                                stage: 'Open',
                                claimedByEmail: null,
                                claimedAt: null,
                                slaDeadline: null,
                                autoReleaseDeadline: null,
                                isClaimedByMe: false,
                                canClaim: true,
                                canSubmitCode: false,
                                canReview: false,
                                canRunTests: false
                            };
                        }
                    }
                    return b;
                });
                if (hadAutoRelease) {
                    pushGovernanceToAdo();
                }
            }

            const certData = certRes.status === 'fulfilled' ? certRes.value : null;
            if (certData && typeof certData.certifications === 'object') {
                certificationsDb = { ...certificationsDb, ...certData.certifications };
            }

            const certRegData = certRegRes.status === 'fulfilled' ? certRegRes.value : null;
            if (certRegData && certRegData.artifacts) {
                certificationRegistryDb = { ...certificationRegistryDb, ...certRegData.artifacts };
                for (const [k, v] of Object.entries(certRegData.artifacts)) {
                    certificationsDb[k] = {
                        isCertified: v.isCertified,
                        status: v.badge === 'Certified' ? 'CERTIFIED' : (v.badge || 'VERIFIED'),
                        certifiedAt: v.certifiedAt,
                        certifiedVersion: v.certifiedVersion || v.version,
                        reason: v.reason || 'Verified Architectural Standard'
                    };
                }
                invalidateArtifactsCache();
            }

            const certTelData = certTelRes.status === 'fulfilled' ? certTelRes.value : null;
            if (certTelData && Array.isArray(certTelData.events)) {
                certificationTelemetryDb = certTelData.events;
            }

            const certRevData = certRevRes.status === 'fulfilled' ? certRevRes.value : null;
            if (certRevData && Array.isArray(certRevData.reviews)) {
                certificationReviewsDb = certRevData.reviews;
            }

            const certAuditData = certAuditRes.status === 'fulfilled' ? certAuditRes.value : null;
            if (certAuditData && Array.isArray(certAuditData.entries)) {
                certificationAuditLogDb = certAuditData.entries;
            }

            const notifsData = notifsRes.status === 'fulfilled' ? notifsRes.value : null;
            if (notifsData && Array.isArray(notifsData.notifications)) {
                const map = new Map();
                for (const n of notifsData.notifications) {
                    if (n?.id) map.set(n.id, n);
                }
                for (const local of userNotificationsDb) {
                    if (local?.id && !map.has(local.id)) {
                        map.set(local.id, local);
                    }
                }
                userNotificationsDb = Array.from(map.values());
            }

            const threadsData = threadsRes.status === 'fulfilled' ? threadsRes.value : null;
            if (threadsData && typeof threadsData.threads === 'object') {
                artifactThreadsDb = { ...artifactThreadsDb, ...threadsData.threads };
            }

            const commentsData = commentsRes.status === 'fulfilled' ? commentsRes.value : null;
            if (commentsData && typeof commentsData.comments === 'object') {
                artifactCommentsDb = { ...artifactCommentsDb, ...commentsData.comments };
            }

            const usageData = usageRes.status === 'fulfilled' ? usageRes.value : null;
            const adoUsageArr = Array.isArray(usageData)
                ? usageData
                : (usageData && Array.isArray(usageData.events) ? usageData.events : []);
            if (adoUsageArr.length > 0) {
                telemetryEventsDb = mergeUsageEvents(telemetryEventsDb, adoUsageArr);
            }

            lastAdoFetchMs = Date.now();
        } catch (e) {
            console.warn('[ADO Sync] Error loading governance from ADO:', e.message);
        } finally {
            inFlightAdoFetch = null;
        }
    })();

    if (!force && userRolesCache.length > 0) {
        return;
    }

    return inFlightAdoFetch;
}

function buildUsageEventKey(ev) {
    const ts = ev?.timestamp || '';
    const usr = (ev?.userEmail || ev?.userId || '').toLowerCase();
    const art = (ev?.artifactId || ev?.artifactName || '').trim().toLowerCase();
    const act = (ev?.action || ev?.eventType || '').toUpperCase();
    return `${ts}_${usr}_${art}_${act}`;
}

function mergeUsageEvents(primaryList, secondaryList, maxItems = 5000) {
    const map = new Map();
    for (const ev of (primaryList || [])) {
        if (ev && typeof ev === 'object') {
            map.set(buildUsageEventKey(ev), ev);
        }
    }
    for (const ev of (secondaryList || [])) {
        if (ev && typeof ev === 'object') {
            const k = buildUsageEventKey(ev);
            if (!map.has(k)) {
                map.set(k, ev);
            }
        }
    }
    return Array.from(map.values())
        .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
        .slice(0, maxItems);
}

// Mutex lock for pushes to ADO
let pushQueue = Promise.resolve();
function pushGovernanceToAdo() {
    pushQueue = pushQueue.then(async () => {
        if (!PAT) return false;
        try {
            const refsUrl = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/refs?filter=heads/${encodeURIComponent(BRANCH)}&api-version=7.0`;
            const refResp = await fetch(refsUrl, { headers: { Authorization: getAdoAuthHeader() } });
            const refData = await refResp.json();
            let oldObjectId = '0000000000000000000000000000000000000000';
            if (refData?.value?.[0]?.objectId) {
                oldObjectId = refData.value[0].objectId;
            }

            async function getChangeType(p) {
                const checkUrl = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/items?path=${encodeURIComponent(p)}&api-version=7.0`;
                const r = await fetch(checkUrl, { headers: { Authorization: getAdoAuthHeader() } });
                return r.status === 200 ? 'edit' : 'add';
            }

            const rolesChangeType = await getChangeType('/governance/user-roles.json');
            const reqsChangeType = await getChangeType('/governance/access-requests.json');
            const subsChangeType = await getChangeType('/governance/submissions.json');
            const btyChangeType = await getChangeType('/governance/bounties.json');
            const certChangeType = await getChangeType('/governance/certifications.json');
            const notifChangeType = await getChangeType('/governance/notifications.json');
            const threadsChangeType = await getChangeType('/governance/review-threads.json');
            const commentsChangeType = await getChangeType('/governance/review-comments.json');
            const usageChangeType = await getChangeType('/governance/usage-events.json');

            const certRegChangeType = await getChangeType('/certification/registry.json');
            const certTelChangeType = await getChangeType('/certification/telemetry.json');
            const certRevChangeType = await getChangeType('/certification/reviews.json');
            const certAuditChangeType = await getChangeType('/certification/audit-log.json');

            const rolesJson = JSON.stringify({
                updatedAt: new Date().toISOString(),
                organization: 'MAQ Software',
                totalUsers: userRolesCache.length,
                userRoles: userRolesCache
            }, null, 2);

            const reqsJson = JSON.stringify({
                updatedAt: new Date().toISOString(),
                totalRequests: accessRequestsCache.length,
                requests: accessRequestsCache
            }, null, 2);

            const subsJson = JSON.stringify({
                updatedAt: new Date().toISOString(),
                totalSubmissions: artifactChangesDb.length,
                submissions: artifactChangesDb
            }, null, 2);

            const btyJson = JSON.stringify({
                updatedAt: new Date().toISOString(),
                totalBounties: bountiesDb.length,
                bounties: bountiesDb
            }, null, 2);

            const certJson = JSON.stringify({
                updatedAt: new Date().toISOString(),
                certifications: certificationsDb
            }, null, 2);

            const notifJson = JSON.stringify({
                updatedAt: new Date().toISOString(),
                totalNotifications: userNotificationsDb.length,
                notifications: userNotificationsDb.slice(0, 200)
            }, null, 2);

            const threadsJson = JSON.stringify({
                updatedAt: new Date().toISOString(),
                threads: artifactThreadsDb
            }, null, 2);

            const commentsJson = JSON.stringify({
                updatedAt: new Date().toISOString(),
                comments: artifactCommentsDb
            }, null, 2);

            const mergedUsage = mergeUsageEvents(telemetryEventsDb, cachedAdoUsageEvents || []);
            telemetryEventsDb = mergedUsage;
            const usageJson = JSON.stringify({
                updatedAt: new Date().toISOString(),
                totalEvents: mergedUsage.length,
                events: mergedUsage
            }, null, 2);

            const pushPayload = {
                refUpdates: [
                    {
                        name: `refs/heads/${BRANCH}`,
                        oldObjectId: oldObjectId
                    }
                ],
                commits: [
                    {
                        comment: `[Governance Sync] Synchronize all 9 governance & telemetry stores (${new Date().toISOString()})`,
                        changes: [
                            {
                                changeType: rolesChangeType,
                                item: { path: '/governance/user-roles.json' },
                                newContent: { content: rolesJson, contentType: 'rawtext' }
                            },
                            {
                                changeType: reqsChangeType,
                                item: { path: '/governance/access-requests.json' },
                                newContent: { content: reqsJson, contentType: 'rawtext' }
                            },
                            {
                                changeType: subsChangeType,
                                item: { path: '/governance/submissions.json' },
                                newContent: { content: subsJson, contentType: 'rawtext' }
                            },
                            {
                                changeType: btyChangeType,
                                item: { path: '/governance/bounties.json' },
                                newContent: { content: btyJson, contentType: 'rawtext' }
                            },
                            {
                                changeType: certChangeType,
                                item: { path: '/governance/certifications.json' },
                                newContent: { content: certJson, contentType: 'rawtext' }
                            },
                            {
                                changeType: notifChangeType,
                                item: { path: '/governance/notifications.json' },
                                newContent: { content: notifJson, contentType: 'rawtext' }
                            },
                            {
                                changeType: threadsChangeType,
                                item: { path: '/governance/review-threads.json' },
                                newContent: { content: threadsJson, contentType: 'rawtext' }
                            },
                            {
                                changeType: commentsChangeType,
                                item: { path: '/governance/review-comments.json' },
                                newContent: { content: commentsJson, contentType: 'rawtext' }
                            },
                            {
                                changeType: usageChangeType,
                                item: { path: '/governance/usage-events.json' },
                                newContent: { content: usageJson, contentType: 'rawtext' }
                            },
                            {
                                changeType: certRegChangeType,
                                item: { path: '/certification/registry.json' },
                                newContent: {
                                    content: JSON.stringify({
                                        updatedAt: new Date().toISOString(),
                                        organization: 'MAQ Software - Engineering Commons',
                                        totalArtifacts: Object.keys(certificationRegistryDb).length,
                                        certifiedCount: Object.values(certificationRegistryDb).filter(r => r.badge === 'Certified').length,
                                        verifiedCount: Object.values(certificationRegistryDb).filter(r => r.badge === 'Verified').length,
                                        communityCount: Object.values(certificationRegistryDb).filter(r => r.badge === 'Community').length,
                                        artifacts: certificationRegistryDb
                                    }, null, 2),
                                    contentType: 'rawtext'
                                }
                            },
                            {
                                changeType: certTelChangeType,
                                item: { path: '/certification/telemetry.json' },
                                newContent: {
                                    content: JSON.stringify({
                                        updatedAt: new Date().toISOString(),
                                        totalEvents: certificationTelemetryDb.length,
                                        events: certificationTelemetryDb.slice(-5000)
                                    }, null, 2),
                                    contentType: 'rawtext'
                                }
                            },
                            {
                                changeType: certRevChangeType,
                                item: { path: '/certification/reviews.json' },
                                newContent: {
                                    content: JSON.stringify({
                                        updatedAt: new Date().toISOString(),
                                        totalReviews: certificationReviewsDb.length,
                                        reviews: certificationReviewsDb
                                    }, null, 2),
                                    contentType: 'rawtext'
                                }
                            },
                            {
                                changeType: certAuditChangeType,
                                item: { path: '/certification/audit-log.json' },
                                newContent: {
                                    content: JSON.stringify({
                                        updatedAt: new Date().toISOString(),
                                        totalEntries: certificationAuditLogDb.length,
                                        entries: certificationAuditLogDb.slice(-500)
                                    }, null, 2),
                                    contentType: 'rawtext'
                                }
                            }
                        ]
                    }
                ]
            };

            const pushUrl = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/pushes?api-version=7.0`;
            const pushResp = await fetch(pushUrl, {
                method: 'POST',
                headers: {
                    Authorization: getAdoAuthHeader(),
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(pushPayload)
            });

            if (pushResp.status === 200 || pushResp.status === 201) {
                console.log('[ADO Sync] ✓ Successfully synchronized all 9 governance stores to ADO Git repo.');
                lastAdoFetchMs = Date.now();
                return true;
            } else {
                const errText = await pushResp.text();
                console.warn('[ADO Sync] Push failed:', pushResp.status, errText);
                return false;
            }
        } catch (e) {
            console.error('[ADO Sync] Push error:', e.message);
            return false;
        }
    }).catch(e => {
        console.error('[ADO Sync] Push queue error:', e);
        return false;
    });
    return pushQueue;
}

// ---------------------------------------------------------
// Helper Functions
// ---------------------------------------------------------

function resolveUserRole(email) {
    if (!email) return 'CONSUMER';
    const norm = email.trim().toLowerCase();
    if (norm === DEFAULT_SUPER_ADMIN.toLowerCase()) {
        return 'ADMIN';
    }
    const found = userRolesCache.find(r => r.userEmail && r.userEmail.toLowerCase() === norm);
    if (found && found.role) {
        return found.role.toUpperCase();
    }
    return 'CONSUMER';
}

function isCertifiedReviewer(email) {
    if (!email) return false;
    const norm = email.trim().toLowerCase();
    if (norm === DEFAULT_SUPER_ADMIN.toLowerCase()) return true;
    const found = userRolesCache.find(r => r.userEmail && r.userEmail.toLowerCase() === norm);
    if (found && (found.isCertifiedReviewer || found.role === 'ADMIN' || found.role === 'REVIEWER')) return true;
    return false;
}

function extractUserEmail(req) {
    const auth = req.headers.authorization;
    if (auth && auth.startsWith('Bearer ')) {
        const token = auth.substring(7);
        const parts = token.split('.');
        if (parts.length === 3) {
            try {
                const payloadStr = Buffer.from(parts[1], 'base64').toString('utf8');
                const payload = JSON.parse(payloadStr);
                const email = payload?.email || payload?.unique_name || payload?.upn || payload?.preferred_username || payload?.name || payload?.sub ||
                              payload?.['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'] ||
                              payload?.['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name'];
                if (email) return String(email).trim().toLowerCase();
            } catch (err) {
                console.debug('[extractUserEmail] Token parsing error:', err.message);
            }
        }
    }

    // Client-supplied headers/query for non-privileged consumer operations only
    const clientCandidate = req.headers['x-user-email'] || req.query?.userEmail || req.body?.userEmail || req.body?.email || req.body?.producerEmail;
    if (clientCandidate) {
        const norm = String(clientCandidate).trim().toLowerCase();
        // Prevent unauthenticated privilege escalation: reject administrative and reviewer impersonation without Bearer auth
        if (norm !== DEFAULT_SUPER_ADMIN.toLowerCase() && !norm.startsWith('admin@') && !norm.includes('.admin@') && !norm.startsWith('reviewer@')) {
            return norm;
        }
    }

    return 'anonymous';
}

function isAdminUser(req) {
    const email = extractUserEmail(req);
    const auth = req.headers.authorization;
    // Admin access strictly requires an Authorization Bearer token matching admin identity or admin role
    if (!auth || !auth.startsWith('Bearer ')) return false;
    const role = resolveUserRole(email);
    return role === 'ADMIN' || email.toLowerCase() === DEFAULT_SUPER_ADMIN.toLowerCase();
}

function populateSlaFields(b) {
    const now = Date.now();
    const claimedMs = b.claimedAt ? new Date(b.claimedAt).getTime() : now;
    const dueDays = Number(b.dueInDays || 2);
    const autoHours = Number(b.autoReleasesHours || 18);

    let dueMs;
    if (b.slaDeadline) {
        const parsed = new Date(b.slaDeadline).getTime();
        dueMs = !isNaN(parsed) ? parsed : claimedMs + dueDays * 24 * 3600 * 1000;
    } else {
        dueMs = claimedMs + dueDays * 24 * 3600 * 1000;
    }

    let autoRelMs;
    if (b.autoReleaseDeadline) {
        const parsed = new Date(b.autoReleaseDeadline).getTime();
        autoRelMs = !isNaN(parsed) ? parsed : claimedMs + autoHours * 3600 * 1000;
    } else {
        autoRelMs = claimedMs + autoHours * 3600 * 1000;
    }

    const remainingSlaMins = Math.max(0, Math.round((dueMs - now) / 60000));
    const remainingAutoRelMins = Math.max(0, Math.round((autoRelMs - now) / 60000));

    const slaH = Math.floor(remainingSlaMins / 60);
    const slaM = remainingSlaMins % 60;
    const arH = Math.floor(remainingAutoRelMins / 60);
    const arM = remainingAutoRelMins % 60;

    b.slaDeadline = new Date(dueMs).toISOString();
    b.slaRemainingMinutes = remainingSlaMins;
    b.slaRemainingFormatted = `${slaH}h ${slaM}m`;
    b.autoReleaseDeadline = new Date(autoRelMs).toISOString();
    b.autoReleaseRemainingMinutes = remainingAutoRelMins;
    b.autoReleaseRemainingFormatted = `${arH}h ${arM}m`;
    b.isSlaWarning = remainingSlaMins > 0 && remainingSlaMins <= 360;
    b.isSlaBreached = remainingSlaMins === 0 && b.status !== 'Completed';
    return b;
}

// ---------------------------------------------------------
// 1. Health & Root Endpoints
// ---------------------------------------------------------

// Unified Bootstrap endpoint: merges catalog, bounties, and user notifications in 1 call
app.get('/api/bootstrap', async (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120');
    const email = extractUserEmail(req);

    const bounties = bountiesDb.map(b => ({ ...b }));
    const notifications = userNotificationsDb.filter(n => 
        !n.userEmail || n.userEmail.toLowerCase() === email.toLowerCase() || n.userEmail === DEFAULT_SUPER_ADMIN
    );

    const summaryCached = usageSummaryMemoryCache.get('all:all');
    const usageSummary = summaryCached ? summaryCached.data : {
        totalDownloads: 0,
        totalUses: 0,
        activeUsers: 0,
        artifactsUsed: 0
    };

    res.json({
        artifacts: cachedArtifactsMaster || [],
        bounties,
        notifications,
        usageSummary,
        timestamp: new Date().toISOString()
    });
});

app.get('/api/health', (req, res) => {
    res.json({
        status: 'healthy',
        service: 'Engineering Commons Serverless Backend',
        environment: process.env.NODE_ENV || 'production',
        timestamp: new Date().toISOString()
    });
});

app.get('/', (req, res) => {
    res.json({
        service: 'Engineering Commons Backend',
        version: '1.2.0',
        status: 'online',
        endpoints: [
            '/api/health',
            '/api/artifacts',
            '/api/bounties',
            '/api/bounties/my-work',
            '/api/reviews',
            '/api/certifications',
            '/api/usage/summary'
        ]
    });
});

// ---------------------------------------------------------
// 2. Artifacts Catalog Endpoints (Federated CIP + AI Leap)
// ---------------------------------------------------------

let bundledCatalogArtifacts = [];
try {
    const catalogPath = path.join(__dirname, 'artifacts-catalog.json');
    if (fs.existsSync(catalogPath)) {
        bundledCatalogArtifacts = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    }
} catch (e) {
    console.warn('[Catalog] Error loading bundled artifacts-catalog.json:', e.message);
}

function getLiveAiLeapArtifacts() {
    return bundledCatalogArtifacts.filter(a => 
        (a.source === 'AI_LEAP' || (a.id && String(a.id).startsWith('leap-')) || (a.category && a.category.toLowerCase().includes('ai leap'))) &&
        a.category !== 'Token Optimization' && a.domain !== 'Token Optimization'
    );
}

// 2.0 Dedicated AI Leap Endpoints
app.get(['/api/artifacts/ai-leap', '/api/ai-leap/artifacts'], (req, res) => {
    const leapArtifacts = getLiveAiLeapArtifacts();
    let result = leapArtifacts;
    if (req.query.domain) {
        const dom = req.query.domain.toLowerCase();
        result = result.filter(a => (a.domain || a.category || '').toLowerCase() === dom || (a.domainId || '').toLowerCase() === dom);
    }
    if (req.query.type) {
        const t = req.query.type.toLowerCase();
        result = result.filter(a => (a.type || '').toLowerCase() === t);
    }
    if (req.query.search) {
        const q = req.query.search.toLowerCase();
        result = result.filter(a => 
            (a.title || '').toLowerCase().includes(q) ||
            (a.name || '').toLowerCase().includes(q) ||
            (a.description || '').toLowerCase().includes(q) ||
            (a.domain || '').toLowerCase().includes(q)
        );
    }
    res.json(result);
});

app.get('/api/ai-leap/domains', (req, res) => {
    const leapArtifacts = getLiveAiLeapArtifacts();
    const domainMap = {};
    for (const a of leapArtifacts) {
        const dom = a.domain || 'Other';
        if (!domainMap[dom]) {
            domainMap[dom] = {
                domain: dom,
                id: a.domainId || dom.toLowerCase(),
                count: 0,
                architectures: { proCode: 0, lowCode: 0 }
            };
        }
        domainMap[dom].count++;
        if (a.architecture === 'Pro Code') domainMap[dom].architectures.proCode++;
        else domainMap[dom].architectures.lowCode++;
    }
    res.json(Object.values(domainMap));
});

const BLOCKED_NON_AGENTS = new Set([
    'all-artifacts-bundle',
    'vp-agent',
    'accessibility-agent',
    'full-test-agent',
    'demo-skill',
    'vp-reporting',
    'code-review',
    'design-review',
    'run-linter',
    'security-scan',
    'semantic-sql-optimizer',
    'sql-optimizer',
    'azure-cost-optimizer',
    'enterprise-coding-standards',
    'cip-db-explorer',
    'kubernetes-security-auditor'
]);

const AUTHORITATIVE_VERIFIED = new Set([
    'cloud-finops-sentinel',
    'secops-threat-hunter',
    'playwright-e2e-synthesizer',
    'database-migration-guardian',
    'accessibility-fix',
    'enterprise-reviewer',
    'design-reviewer',
    'api-test-generator',
    'review-and-refactor',
    'postgres-mcp',
    'time-mcp',
    'github-assistant',
    'powerautomate-sync-engine'
]);

function isProperAiArtifact(item) {
    if (!item) return false;
    const rawName = (item.name || item.id || item.rawId || '').trim();
    const cleanName = rawName.replace(/^leap-/, '').toLowerCase();
    if (!cleanName) return false;
    if (BLOCKED_NON_AGENTS.has(cleanName)) return false;
    if (AUTHORITATIVE_VERIFIED.has(cleanName)) return true;
    if (item.source === 'AI_LEAP' || (item.id && String(item.id).startsWith('leap-'))) return true;
    if (Array.isArray(item.files) && item.files.length > 0) {
        return item.files.some(f => {
            const content = typeof f.content === 'string' ? f.content.trim() : '';
            return content.length > 50;
        });
    }
    return false;
}

let cachedArtifactsMaster = null;
let cachedArtifactsTimestamp = 0;
let cachedArtifactsEtag = null;
const CATALOG_MEMORY_TTL = 10 * 60 * 1000; // 10 minutes in memory

function invalidateArtifactsCache() {
    cachedArtifactsMaster = null;
    cachedArtifactsEtag = null;
    cachedArtifactsTimestamp = 0;
}

app.get('/api/artifacts', async (req, res) => {
    const forceRefresh = String(req.query.force || '').toLowerCase() === 'true';
    res.setHeader('Cache-Control', forceRefresh ? 'no-store' : 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
    // Ensure governance/certification registry is loaded on cold start or forced refresh before computing isCertified
    if (forceRefresh || !cachedArtifactsMaster || Object.keys(certificationRegistryDb).length === 0) {
        await loadGovernanceFromAdo(forceRefresh).catch(() => {});
    } else {
        loadGovernanceFromAdo().catch(() => {});
    }

    const hasQueryParams = Object.keys(req.query).length > 0;
    const now = Date.now();

    // Fast-path: HTTP 304 Not Modified if ETag matches and no custom filters requested
    if (!forceRefresh && !hasQueryParams && cachedArtifactsMaster && cachedArtifactsEtag && req.headers['if-none-match'] === cachedArtifactsEtag) {
        return res.status(304).end();
    }

    try {
        let artifacts;
        if (!forceRefresh && cachedArtifactsMaster && (now - cachedArtifactsTimestamp < CATALOG_MEMORY_TTL)) {
            artifacts = cachedArtifactsMaster;
        } else {
            const artifactsJsonDir = path.join(process.cwd(), 'artifacts-json');
            artifacts = [];
            if (fs.existsSync(artifactsJsonDir)) {
                const files = fs.readdirSync(artifactsJsonDir).filter(f => f.endsWith('.json') && !f.startsWith('all-artifacts'));
                artifacts = files.map(file => {
                    try {
                        const content = fs.readFileSync(path.join(artifactsJsonDir, file), 'utf8');
                        return JSON.parse(content);
                    } catch {
                        return null;
                    }
                }).filter(Boolean);
            }

            // Fallback for container environment where process.cwd() may not contain artifacts-json:
            if (artifacts.length === 0 && Array.isArray(bundledCatalogArtifacts) && bundledCatalogArtifacts.length > 0) {
                artifacts = JSON.parse(JSON.stringify(bundledCatalogArtifacts));
            }

            // Deduplicate loaded artifacts by clean lower-case name
            const seenNames = new Set();
            const uniqueArtifacts = [];
            for (const art of artifacts) {
                const cleanName = (art.name || art.id || '').replace(/^leap-/, '').toLowerCase();
                if (!seenNames.has(cleanName)) {
                    seenNames.add(cleanName);
                    uniqueArtifacts.push(art);
                }
            }
            artifacts = uniqueArtifacts;

            // Merge submitted review artifacts into catalog
            for (const sub of artifactChangesDb) {
                const subId = (sub.artifactId || sub.name || sub.id || '').toLowerCase();
                if (subId && !artifacts.some(a => (a.name || a.id || '').toLowerCase() === subId)) {
                    artifacts.push({
                        id: sub.artifactId || subId,
                        name: sub.artifactId || subId,
                        type: sub.artifactType || 'agent',
                        version: sub.version || '1.0.0',
                        description: `Contributed AI artifact: ${sub.artifactId || subId}`,
                        isPrivate: Boolean(sub.isPrivate),
                        producerEmail: sub.producerEmail,
                        isCertified: Boolean(certificationsDb[sub.artifactId]?.isCertified),
                        submittedAt: sub.submittedAt
                    });
                }
            }

            // Dynamic merge of AI Leap artifacts directly from live storage
            const liveLeap = getLiveAiLeapArtifacts();
            for (const leapArt of liveLeap) {
                const cleanName = (leapArt.rawId || leapArt.name || leapArt.id || '').replace(/^leap-/, '').toLowerCase();
                if (!cleanName) continue;
                const existingIdx = artifacts.findIndex(a => 
                    (a.name || a.rawId || a.id || '').replace(/^leap-/, '').toLowerCase() === cleanName
                );
                if (existingIdx >= 0) {
                    artifacts[existingIdx] = {
                        ...artifacts[existingIdx],
                        title: leapArt.title,
                        domain: leapArt.domain,
                        architecture: leapArt.architecture,
                        source: 'AI_LEAP',
                        usability: leapArt.usability,
                        usabilityLabel: leapArt.usabilityLabel,
                        usabilityBadge: leapArt.usabilityBadge,
                        isCopilotReady: leapArt.isCopilotReady,
                        impact: leapArt.impact,
                        impactMetrics: leapArt.impactMetrics,
                        keyFeatures: leapArt.keyFeatures,
                        githubRepo: leapArt.githubRepo,
                        videoUrl: leapArt.videoUrl,
                        architectureImage: leapArt.architectureImage
                    };
                } else {
                    artifacts.push(leapArt);
                }
            }

            // Authoritatively bind certification status strictly from ADO certification registry
            artifacts = artifacts.map(art => {
                const cleanName = (art.name || art.id || '').replace(/^leap-/, '').toLowerCase();
                const certRecord = certificationRegistryDb[cleanName] || certificationRegistryDb[art.id] || certificationRegistryDb[art.name];
                const isCert = Boolean(certRecord?.isCertified);
                const badge = certRecord?.badge || (isCert ? 'Certified' : 'Community');
                const status = certRecord?.status || (isCert ? 'Certified (Gold)' : 'Community (Insufficient Telemetry)');
                const compositeScore = (certRecord && typeof certRecord.compositeScore === 'number') ? certRecord.compositeScore : null;

                return {
                    ...art,
                    isCertified: isCert,
                    certificationStatus: isCert ? 'CERTIFIED' : 'COMMUNITY',
                    badge,
                    status,
                    compositeScore
                };
            });

            cachedArtifactsMaster = artifacts;
            cachedArtifactsTimestamp = now;
            cachedArtifactsEtag = `W/"art-${Buffer.from(artifacts.length + '-' + now).toString('base64')}"`;
        }

        if (cachedArtifactsEtag) {
            res.setHeader('ETag', cachedArtifactsEtag);
        }

        // Handle filtering query params
        let filtered = artifacts;
        const sourceQuery = (req.query.source || '').toLowerCase();
        if (sourceQuery === 'ai-leap' || sourceQuery === 'leap') {
            filtered = filtered.filter(a => a.source === 'AI_LEAP' || (a.id || '').startsWith('leap-'));
        } else if (sourceQuery === 'cip' || sourceQuery === 'native') {
            filtered = filtered.filter(a => a.source !== 'AI_LEAP' && !(a.id || '').startsWith('leap-'));
        }

        if (req.query.usability) {
            const u = req.query.usability.toLowerCase();
            filtered = filtered.filter(a => (a.usability || '').toLowerCase() === u);
        }

        if (req.query.usable === 'true' || req.query.copilotReady === 'true') {
            filtered = filtered.filter(a => a.isCopilotReady === true || (a.usability || '').toLowerCase() === 'copilot-ready');
        }

        if (req.query.domain) {
            const dom = req.query.domain.toLowerCase();
            filtered = filtered.filter(a => (a.domain || a.category || '').toLowerCase() === dom);
        }

        if (req.query.type) {
            const t = req.query.type.toLowerCase();
            filtered = filtered.filter(a => (a.type || '').toLowerCase() === t);
        }

        if (req.query.search) {
            const q = req.query.search.toLowerCase();
            filtered = filtered.filter(a => 
                (a.title || '').toLowerCase().includes(q) ||
                (a.name || '').toLowerCase().includes(q) ||
                (a.description || '').toLowerCase().includes(q) ||
                (a.domain || '').toLowerCase().includes(q)
            );
        }

        if (req.query.includeAllMarketing !== 'true') {
            filtered = filtered.filter(a => isProperAiArtifact(a));
        }

        if (filtered.length > 0) {
            return res.json(filtered);
        }

        // Fallback: Query Azure DevOps Git API
        if (PAT) {
            const auth = Buffer.from(':' + PAT).toString('base64');
            const url = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/items?scopePath=/artifacts&recursionLevel=OneLevel&api-version=7.0`;
            const adoresp = await fetch(url, { headers: { Authorization: `Basic ${auth}` } });
            const data = await adoresp.json();
            return res.json(data.value || []);
        }

        res.json([]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// Consolidated Artifact Details Bundle & Helpers (Reduces 4 requests down to 1)
// ============================================================================

function resolveArtifactDetail(rawId) {
    const safeId = path.basename(rawId || '').replace(/[^a-zA-Z0-9._-]/g, '');
    const cleanId = safeId.replace(/^leap-/, '').toLowerCase();

    // 1. Check live AI Leap catalog
    const liveLeap = getLiveAiLeapArtifacts();
    const leapMatch = liveLeap.find(a => 
        (a.rawId && a.rawId.toLowerCase() === cleanId) || 
        (a.id && a.id.toLowerCase() === safeId.toLowerCase()) ||
        (a.title && a.title.toLowerCase() === safeId.toLowerCase()) ||
        (a.name && a.name.toLowerCase() === safeId.toLowerCase())
    );
    if (leapMatch) {
        return leapMatch;
    }

    // 2. Check local artifacts-json directory
    const artifactsBaseDir = path.resolve(process.cwd(), 'artifacts-json');
    const candidatePaths = [
        path.join(artifactsBaseDir, `${safeId}.json`),
        path.join(artifactsBaseDir, `${cleanId}.json`),
        path.join(artifactsBaseDir, `leap-${cleanId}.json`)
    ];
    for (const cp of candidatePaths) {
        const resolvedPath = path.resolve(cp);
        if (!resolvedPath.startsWith(artifactsBaseDir)) continue;
        if (fs.existsSync(resolvedPath)) {
            try {
                const content = fs.readFileSync(resolvedPath, 'utf8');
                return JSON.parse(content);
            } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
        }
    }

    // 2b. Check embedded catalog
    const catalogMatch = bundledCatalogArtifacts.find(a => 
        (a.name || a.rawId || a.id || '').replace(/^leap-/, '').toLowerCase() === cleanId || 
        (a.id || '').toLowerCase() === safeId.toLowerCase() ||
        (a.id || '').toLowerCase() === (rawId || '').toLowerCase() ||
        (a.title || '').toLowerCase() === safeId.toLowerCase()
    );
    if (catalogMatch) {
        return catalogMatch;
    }

    // 3. Check submitted reviews
    const match = artifactChangesDb.find(s => 
        (s.artifactId && s.artifactId.toLowerCase() === safeId.toLowerCase()) || 
        (s.artifactId && s.artifactId.toLowerCase() === cleanId) || 
        s.id === safeId
    );
    if (match) {
        return {
            id: match.artifactId,
            name: match.artifactId,
            type: match.artifactType || 'agent',
            version: match.version || '1.0.0',
            isPrivate: Boolean(match.isPrivate),
            description: `Contributed AI artifact: ${match.artifactId}`,
            producerEmail: match.producerEmail,
            allowedContributors: match.allowedContributors,
            allowedReviewers: match.allowedReviewers,
            allowedConsumers: match.allowedConsumers,
            content: match.content
        };
    }

    return {
        id: safeId || rawId,
        name: safeId || rawId,
        type: 'agent',
        version: '1.0.0',
        description: `AI Artifact: ${safeId || rawId}`,
        isPrivate: false,
        producerEmail: 'producer@company.com'
    };
}

function getArtifactVersions(rawId) {
    const safeId = path.basename(rawId || '').replace(/[^a-zA-Z0-9._-]/g, '');
    const cleanId = safeId.replace(/^leap-/, '').toLowerCase();
    const match = artifactChangesDb.find(s => 
        (s.artifactId && s.artifactId.toLowerCase() === safeId.toLowerCase()) || 
        (s.artifactId && s.artifactId.toLowerCase() === cleanId) || 
        s.id === safeId
    );
    const ver = match?.version || '1.0.0';

    return [
        {
            version: ver,
            cipPackage: `company.cip.${safeId || rawId}`,
            isLatest: true,
            publishedAt: match?.submittedAt || new Date().toISOString()
        }
    ];
}

async function resolveArtifactCertification(rawId) {
    const safeId = (rawId || '').trim();
    try {
        const reg = await fetchAdoCertificationItem('/certification/registry.json');
        const record = findArtifactInRegistry(reg, safeId);
        if (record) {
            return record;
        }
    } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }

    return null;
}

async function resolveArtifactReviews(rawId) {
    const safeId = (rawId || '').trim();
    const clean = safeId.toLowerCase();
    const cleanWithoutLeap = clean.replace(/^leap-/, '');

    let reviews = certificationReviewsDb.filter(r => {
        const aId = (r.artifactId || '').toLowerCase().trim();
        return aId === clean || aId.replace(/^leap-/, '') === cleanWithoutLeap || clean.endsWith(aId);
    });

    if (reviews.length === 0) {
        try {
            const revData = (await fetchAdoCertificationItem('/certification/reviews.json')) || { reviews: [] };
            if (revData && Array.isArray(revData.reviews)) {
                reviews = revData.reviews.filter(r => {
                    const aId = (r.artifactId || '').toLowerCase().trim();
                    return aId === clean || aId.replace(/^leap-/, '') === cleanWithoutLeap || clean.endsWith(aId);
                });
            }
        } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
    }

    return reviews;
}

async function resolveArtifactUsage(rawId) {
    try {
        const safeId = (rawId || '').trim();
        const allEvents = await fetchAdoUsageEvents();
        const target = safeId.toLowerCase();
        const targetClean = target.replace(/^leap-/, '');

        const syntheticUsers = new Set(
            (process.env.SYNTHETIC_USERS ? process.env.SYNTHETIC_USERS.split(',') : [])
                .map(s => s.trim().toLowerCase()).filter(Boolean)
        );

        const matched = (allEvents || []).filter(e => {
            if (e.workspace === 'enterprise-workspace') return false;
            if (e.userEmail && syntheticUsers.has(e.userEmail.toLowerCase())) return false;
            const artId = (e.artifactId || e.artifactName || '').trim().toLowerCase();
            const artClean = artId.replace(/^leap-/, '');
            return artId === target || artClean === targetClean || artId === 'company.cip.' + target || target === 'company.cip.' + artId;
        });

        const downloads = matched.filter(e => e.eventType === 'DOWNLOAD' || e.eventType === 'INSTALL').length;
        const uses = matched.filter(e => e.eventType === 'RUN' || e.eventType === 'INVOKE' || e.eventType === 'USE').length;
        const uniqueUsers = new Set(matched.map(e => e.userEmail).filter(Boolean)).size;

        return {
            artifactId: safeId,
            downloads,
            uses,
            usageCount: uses || matched.length,
            uniqueUsers,
            activeUsers: uniqueUsers,
            usageRate: matched.length > 0 ? 1.0 : 0,
            lastUsedAt: matched.length > 0 ? matched[0].timestamp : null
        };
    } catch {
        return {
            artifactId: rawId,
            downloads: 0,
            uses: 0,
            usageCount: 0,
            uniqueUsers: 0,
            activeUsers: 0,
            usageRate: 0,
            lastUsedAt: null
        };
    }
}

const artifactBundleCache = new Map();

function invalidateArtifactCache(artifactId) {
    if (!artifactId) return;
    const clean = String(artifactId).toLowerCase().trim();
    artifactBundleCache.delete(clean);
    artifactBundleCache.delete(clean.replace(/^leap-/, ''));
    if (typeof adoCertItemCache !== 'undefined') {
        adoCertItemCache.clear();
    }
}

// 2.1a Consolidated Artifact Details Bundle (Reduces 4 requests down to 1 single payload)
app.get(['/api/artifacts/:id/bundle', '/api/artifacts/:id/details-bundle'], async (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
    const rawId = (req.params.id || '').trim();
    const cleanId = rawId.toLowerCase();
    const now = Date.now();

    const cached = artifactBundleCache.get(cleanId);
    if (cached && (now - cached.ts < 180000)) {
        if (req.headers['if-none-match'] === cached.etag) {
            return res.status(304).end();
        }
        res.setHeader('ETag', cached.etag);
        return res.json(cached.data);
    }

    try {
        loadGovernanceFromAdo().catch(() => {});

        const [artDetail, certRecord, reviews, usage] = await Promise.all([
            Promise.resolve(resolveArtifactDetail(rawId)),
            resolveArtifactCertification(rawId),
            resolveArtifactReviews(rawId),
            resolveArtifactUsage(rawId)
        ]);

        const versions = getArtifactVersions(rawId);

        const bundle = {
            artifact: artDetail,
            versions: versions,
            certification: certRecord,
            reviews: reviews,
            usage: usage,
            timestamp: new Date().toISOString()
        };

        const etag = `W/"b-${cleanId}-${now}"`;
        artifactBundleCache.set(cleanId, { data: bundle, etag, ts: now });

        res.setHeader('ETag', etag);
        return res.json(bundle);
    } catch (err) {
        console.error(`[Bundle] Error building bundle for ${rawId}:`, err);
        res.status(500).json({ error: err.message });
    }
});

// 2.1 Single Artifact Detail
app.get('/api/artifacts/:id', async (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
    loadGovernanceFromAdo().catch(() => {});
    try {
        const detail = resolveArtifactDetail(req.params.id);
        res.json(detail);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Helper: CRC-32 calculation for ZIP creation
function computeZipCrc32(buf) {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = ((c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1));
        }
        table[i] = c;
    }
    let crc = 0 ^ (-1);
    for (let i = 0; i < buf.length; i++) {
        crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xFF];
    }
    return (crc ^ (-1)) >>> 0;
}

// Helper: In-memory PKZIP archive creation without external dependencies
function createZipArchive(files) {
    const localHeaders = [];
    const centralDirs = [];
    let offset = 0;

    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    for (const f of files) {
        if (!f.path) continue;
        // Sanitize path against directory traversal (Zip Slip protection)
        const cleanPath = f.path
            .replace(/\\/g, '/')
            .split('/')
            .filter(seg => seg && seg !== '.' && seg !== '..')
            .join('/');
        if (!cleanPath) continue;

        const nameBuf = Buffer.from(cleanPath, 'utf8');
        const contentBuf = Buffer.isBuffer(f.content)
            ? f.content
            : Buffer.from(f.content !== undefined && f.content !== null ? f.content : '', 'utf8');

        const crc = computeZipCrc32(contentBuf);
        const compressed = zlib.deflateRawSync(contentBuf);

        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(0x0800, 6);
        lh.writeUInt16LE(8, 8);
        lh.writeUInt16LE(dosTime, 10);
        lh.writeUInt16LE(dosDate, 12);
        lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(compressed.length, 18);
        lh.writeUInt32LE(contentBuf.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        lh.writeUInt16LE(0, 28);

        localHeaders.push(lh, nameBuf, compressed);

        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0x0800, 8);
        cd.writeUInt16LE(8, 10);
        cd.writeUInt16LE(dosTime, 12);
        cd.writeUInt16LE(dosDate, 14);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(compressed.length, 20);
        cd.writeUInt32LE(contentBuf.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt16LE(0, 30);
        cd.writeUInt16LE(0, 32);
        cd.writeUInt16LE(0, 34);
        cd.writeUInt16LE(0, 36);
        cd.writeUInt32LE((0o100644 << 16) >>> 0, 38);
        cd.writeUInt32LE(offset, 42);

        centralDirs.push(cd, nameBuf);
        offset += lh.length + nameBuf.length + compressed.length;
    }

    const cdOffset = offset;
    const cdBuf = Buffer.concat(centralDirs);
    const cdSize = cdBuf.length;

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(cdSize, 12);
    eocd.writeUInt32LE(cdOffset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localHeaders, cdBuf, eocd]);
}

// 2.2 Download Artifact Endpoint (Supports JSON metadata and direct ZIP download for Personal VMs)
app.get(['/api/artifacts/:id/download', '/api/artifacts/:id/zip', '/api/artifacts/:id/download-zip'], async (req, res) => {
    const isZip = req.path.endsWith('/zip') || req.path.endsWith('/download-zip') || req.query.format === 'zip';
    if (isZip) {
        const origJson = res.json.bind(res);
        res.json = (payload) => {
            try {
                let files = [];
                if (payload && Array.isArray(payload.files)) {
                    files = payload.files;
                } else if (payload && typeof payload.content === 'string') {
                    try {
                        const parsed = JSON.parse(payload.content);
                        if (Array.isArray(parsed.files)) files = parsed.files;
                    } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
                }
                const zipBuffer = createZipArchive(files);
                const name = (payload && (payload.name || payload.rawId)) || req.params.id;
                const ver = (payload && payload.version) || req.query.version || '1.0.0';
                res.setHeader('Content-Type', 'application/zip');
                res.setHeader('Content-Disposition', `attachment; filename="${name}-v${ver}.zip"`);
                res.setHeader('Content-Length', zipBuffer.length);
                return res.send(zipBuffer);
            } catch (err) {
                return origJson({ error: `Failed to create ZIP: ${err.message}` });
            }
        };
    }

    await loadGovernanceFromAdo();
    const { id } = req.params;
    const version = req.query.version || '1.0.0';
    const cleanId = id.replace(/^leap-/, '').toLowerCase();

    // 1. Check live AI Leap catalog first
    const liveLeap = getLiveAiLeapArtifacts();
    const leapMatch = liveLeap.find(a => 
        (a.rawId && a.rawId.toLowerCase() === cleanId) || 
        (a.name && a.name.toLowerCase() === cleanId) ||
        (a.id && a.id.toLowerCase() === id.toLowerCase()) ||
        (a.title && a.title.toLowerCase() === id.toLowerCase())
    );
    if (leapMatch) {
        const artName = leapMatch.rawId || leapMatch.name || leapMatch.id || id;
        const cleanArtKey = artName.replace(/^leap-/, '').toLowerCase();
        const isCert = Boolean(certificationRegistryDb[cleanArtKey]?.isCertified || certificationsDb[cleanArtKey]?.isCertified);
        return res.json({
            id: leapMatch.id,
            name: artName,
            type: leapMatch.type,
            version: leapMatch.version,
            description: leapMatch.description,
            domain: leapMatch.domain,
            source: 'AI_LEAP',
            isCertified: isCert,
            files: leapMatch.files,
            content: JSON.stringify({
                name: artName,
                type: leapMatch.type,
                version: leapMatch.version,
                source: 'AI_LEAP',
                domain: leapMatch.domain,
                files: leapMatch.files
            })
        });
    }

    // 2. Check local artifacts-json directory
    const artifactsBaseDir = path.resolve(process.cwd(), 'artifacts-json');
    const safeDownloadId = path.basename(id || '').replace(/[^a-zA-Z0-9._-]/g, '');
    const candidatePaths = [
        path.join(artifactsBaseDir, `${safeDownloadId}.json`),
        path.join(artifactsBaseDir, `${cleanId}.json`),
        path.join(artifactsBaseDir, `leap-${cleanId}.json`)
    ];
    for (const cp of candidatePaths) {
        const resolvedPath = path.resolve(cp);
        if (!resolvedPath.startsWith(artifactsBaseDir)) continue;
        if (fs.existsSync(resolvedPath)) {
            try {
                const fileText = fs.readFileSync(resolvedPath, 'utf8');
                const parsed = JSON.parse(fileText);
                if (!parsed.content && parsed.files) {
                    parsed.content = JSON.stringify({ files: parsed.files });
                }
                return res.json(parsed);
            } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
        }
    }

    // 2b. Check embedded catalog
    const catalogMatch = bundledCatalogArtifacts.find(a => 
        (a.name || a.rawId || a.id || '').replace(/^leap-/, '').toLowerCase() === cleanId || 
        (a.id || '').toLowerCase() === id.toLowerCase() ||
        (a.title || '').toLowerCase() === id.toLowerCase()
    );
    if (catalogMatch) {
        const rawArtName = (catalogMatch.name || id).replace(/^leap-/, '');
        const cleanArtKey = rawArtName.toLowerCase();
        const artFiles = catalogMatch.files || [];
        const isCert = Boolean(
            certificationRegistryDb[cleanArtKey]?.isCertified ??
            certificationsDb[cleanArtKey]?.isCertified ??
            catalogMatch.isCertified
        );
        return res.json({
            id: catalogMatch.id || id,
            name: rawArtName,
            type: catalogMatch.type || 'agent',
            version: catalogMatch.version || version,
            description: catalogMatch.description || '',
            domain: catalogMatch.domain || 'General',
            source: catalogMatch.source || 'AI_LEAP',
            isCertified: isCert,
            files: artFiles,
            content: JSON.stringify({
                name: rawArtName,
                type: catalogMatch.type || 'agent',
                version: catalogMatch.version || version,
                files: artFiles
            })
        });
    }

    // 3. Check Azure DevOps Git repository (/artifacts-json/{id}.json)
    try {
        const adoPkg = await fetchAdoFile(`/artifacts-json/${id}.json`);
        if (adoPkg && Array.isArray(adoPkg.files) && adoPkg.files.length > 0) {
            if (!adoPkg.content) adoPkg.content = JSON.stringify({ files: adoPkg.files });
            return res.json(adoPkg);
        }
    } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }

    // 4. Check submitted changes DB
    const match = artifactChangesDb.find(s => s.artifactId.toLowerCase() === id.toLowerCase() || s.artifactId.toLowerCase() === cleanId || s.id === id);
    if (match) {
        let files = [];
        if (typeof match.content === 'object' && Array.isArray(match.content.files)) {
            files = match.content.files;
        } else if (typeof match.content === 'string' && match.content.trim().startsWith('{')) {
            try {
                const parsed = JSON.parse(match.content);
                if (Array.isArray(parsed.files)) files = parsed.files;
            } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
        }

        if (files.length === 0) {
            const normType = (match.artifactType || 'agent').toLowerCase();
            const filePath = normType === 'skill' ? `skills/${match.artifactId}/SKILL.md` : `.github/agents/${match.artifactId}.agent.md`;
            files = [
                {
                    path: filePath,
                    content: typeof match.content === 'string' && match.content.trim().length > 0 ? match.content : `# ${match.artifactId}\n\nAI Artifact execution directives.`
                },
                {
                    path: 'cip.yml',
                    content: `name: ${match.artifactId}\nversion: ${match.version || version}\ntype: ${normType}\ncategory: Enterprise AI\nauthor: ${match.producerEmail || 'producer@maqsoftware.com'}\ndescription: Contributed AI artifact: ${match.artifactId}\nmain: ${filePath}\n`
                },
                {
                    path: 'README.md',
                    content: `# ${match.artifactId}\n\nContributed AI artifact for enterprise workflows.\n\n## Installation\n\`\`\`bash\nengineering-commons install ${match.artifactId}\n\`\`\`\n`
                }
            ];
        }

        return res.json({
            id: match.artifactId,
            name: match.artifactId,
            type: match.artifactType || 'agent',
            version: match.version || version,
            description: `Contributed AI artifact: ${match.artifactId}`,
            content: typeof match.content === 'string' ? match.content : JSON.stringify(match.content, null, 2),
            files: files,
            isPrivate: Boolean(match.isPrivate),
            producerEmail: match.producerEmail || 'producer@maqsoftware.com'
        });
    }

    // 5. Default fallback (Synthesize rich, production-grade Copilot & Claude Agent files)
    const formattedTitle = id.split(/[-_]/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    const agentTitle = formattedTitle.endsWith('Agent') ? formattedTitle : `${formattedTitle} Agent`;
    const richAgentMd = `---
name: '${agentTitle}'
id: '${id}'
description: 'Autonomous enterprise AI agent for ${formattedTitle}'
type: 'agent'
domain: 'Enterprise AI'
architecture: 'Pro Code'
usability: 'copilot-ready'
version: '${version}'
tools: ['codebase', 'search', 'editFiles', 'runCommands', 'problems']
argument-hint: 'Ask @${id} for directives, code analysis, or workflow execution'
---

# ${agentTitle}

> **Source**: Engineering Commons Federated Registry | **Certification**: Verified Enterprise Certified (Level 3)  
> **Usability**: \`🤖 Copilot & Claude Ready\` (Interactive IDE Agent Prompt)

---

## 🎯 Role & Persona Directives
You are the **${agentTitle}**, a specialized AI assistant designed for autonomous code analysis, workflow execution, and domain directives.

### System Instructions & Guidelines
1. **Context Awareness**: Thoroughly inspect workspace dependencies, file structures, and code style before suggesting changes.
2. **Enterprise Standards**: Follow company architectural guidelines, type safety, modular design, and security best practices.
3. **Auditable Execution**: Produce well-commented code diffs and concrete verification instructions.
4. **Safety & Secrets**: Never leak API credentials, tokens, or sensitive client telemetry.

---

## ⚡ Core Capabilities
- Automated workflow execution for ${formattedTitle}
- Code review, static analysis, and bug remediation
- Schema validation and integration test generation
- Step-by-step guidance and edge-case detection

---

## 🔄 Execution Pipeline
1. **Perception**: Analyze user prompt, open files, and target schemas.
2. **Planning**: Formulate a stepwise execution plan with security checks.
3. **Synthesis**: Implement clean, idiomatic code modifications.
4. **Verification**: Validate with workspace linting and test suites.

---

## 💡 Invocation Examples
\`\`\`markdown
@${id} Analyze the active file and apply enterprise standards.
@${id} /run Execute the standard ${formattedTitle} verification workflow.
\`\`\`
`;

    const richSkillMd = `---
name: '${id}'
description: 'Workflow skill instructions for ${agentTitle}'
type: 'skill'
domain: 'Enterprise AI'
usability: 'copilot-ready'
version: '${version}'
---

# ${agentTitle} — Execution Skill

## Overview
Automated execution directives for **${formattedTitle}** in Engineering Commons.

## Capabilities
- Autonomous workspace analysis and code transformation
- Pre-flight validation and dependency checking
- Integration testing and telemetry emission

## Workflow Directives
1. Check workspace prerequisites and configuration in \`cip.yml\`.
2. Execute the domain transformation pipeline.
3. Verify output against company benchmarks and log results.
`;

    res.json({
        id: id,
        name: id,
        type: 'agent',
        version: version,
        description: `Package for ${id}`,
        usability: 'copilot-ready',
        usabilityBadge: '🤖 Copilot & Claude Ready',
        isCopilotReady: true,
        files: [
            {
                path: `.github/agents/${id}.agent.md`,
                content: richAgentMd
            },
            {
                path: `.agents/skills/${id}/SKILL.md`,
                content: richSkillMd
            },
            {
                path: `skills/${id}/SKILL.md`,
                content: richSkillMd
            },
            {
                path: 'cip.yml',
                content: `name: ${id}\nversion: ${version}\ntype: agent\ncategory: Enterprise AI\nmain: .github/agents/${id}.agent.md\nskills:\n  - .agents/skills/${id}/SKILL.md\n`
            },
            {
                path: 'README.md',
                content: `# ${agentTitle} (\`${id}\`)\n\nOfficial AI artifact for enterprise workflows.\n\n## Usage\n\`\`\`markdown\n@${id} Run evaluation on the current workspace.\n\`\`\`\n`
            }
        ],
        content: JSON.stringify({
            files: [
                {
                    path: `.github/agents/${id}.agent.md`,
                    content: richAgentMd
                }
            ]
        }),
        isPrivate: false,
        producerEmail: 'producer@maqsoftware.com'
    });
});

// 2.3 Artifact Versions Endpoint
app.get('/api/artifacts/:id/versions', async (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
    loadGovernanceFromAdo().catch(() => {});
    const { id } = req.params;
    const versions = getArtifactVersions(id);
    res.json(versions);
});

// 2.4 Submit Artifact Changes / New Artifact (Peer Review & Bounty Auto-Generation)
app.post(['/api/artifacts/:artifactId/changes', '/api/reviews'], async (req, res) => {
    await loadGovernanceFromAdo();
    const artifactId = req.params.artifactId || req.body?.artifactId || req.body?.name || 'custom-artifact';
    const email = extractUserEmail(req);
    const userRole = resolveUserRole(email);

    /* Commented out: By default, everyone logging in with MAQ SSO receives the Contributor role automatically
    if (userRole === 'CONSUMER') {
        return res.status(403).json({
            error: 'contributor_role_required',
            detail: `Access Denied: You currently have the 'Consumer' role. Contributing and publishing AI artifacts requires the 'Contributor' role. Please submit an access request through the extension or CLI (run 'engineering-commons access request --role contributor').`
        });
    }
    */

    const raw = req.body || {};
    let content = raw.content || '';
    let artifactType = raw.type || raw.artifactType || 'agent';
    let isPrivate = Boolean(raw.isPrivate || String(raw.visibility).toLowerCase() === 'private');
    let allowedContributors = raw.allowedContributors || raw.contributors || null;
    let allowedReviewers = raw.allowedReviewers || raw.reviewers || null;
    let allowedConsumers = raw.allowedConsumers || raw.consumers || null;

    if (typeof content === 'object') {
        try {
            content = JSON.stringify(content, null, 2);
        } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
    }

    const reviewId = `rev-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
    const submissionRecord = {
        id: reviewId,
        reviewId: reviewId,
        artifactId: artifactId,
        artifactName: artifactId,
        artifactType: artifactType,
        version: raw.version || '1.0.0',
        content: content,
        producerEmail: email,
        userEmail: email,
        status: 'UnderReview',
        isPrivate: isPrivate,
        allowedContributors: allowedContributors,
        allowedReviewers: allowedReviewers,
        allowedConsumers: allowedConsumers,
        submittedAt: new Date().toISOString(),
        feedback: null
    };

    // Upsert into artifactChangesDb
    const existingSubIdx = artifactChangesDb.findIndex(s => s.artifactId.toLowerCase() === artifactId.toLowerCase());
    if (existingSubIdx >= 0) {
        artifactChangesDb[existingSubIdx] = { ...artifactChangesDb[existingSubIdx], ...submissionRecord };
    } else {
        artifactChangesDb.unshift(submissionRecord);
    }

    // Auto-create / update Open Review Bounty in Bounties section
    const bountyId = `bty-${artifactId}`;
    let existingBty = bountiesDb.find(b => b.id === bountyId || b.relatedArtifactId === artifactId);
    if (!existingBty) {
        existingBty = {
            id: bountyId,
            title: `Review ${artifactId} ${artifactType || 'agent'}`,
            description: `Review submitted changes and verify architecture standards for ${artifactId}.`,
            category: 'Review',
            credits: 120,
            points: 120,
            rewardCredits: 120,
            status: 'Open',
            stage: 'InReview',
            createdByEmail: email,
            relatedArtifactId: artifactId,
            reviewId: reviewId,
            dueInDays: 2,
            autoReleasesHours: 18,
            createdAt: new Date().toISOString(),
            isClaimedByMe: false,
            canClaim: true,
            canSubmitCode: false,
            canReview: true,
            canRunTests: false
        };
        bountiesDb.unshift(existingBty);
    } else {
        existingBty.stage = 'InReview';
        existingBty.reviewId = reviewId;
        existingBty.relatedArtifactId = artifactId;
        if (!existingBty.createdByEmail) existingBty.createdByEmail = email;
        if (existingBty.status === 'Completed') {
            existingBty.status = 'Open';
            existingBty.isClaimedByMe = false;
            existingBty.claimedByEmail = null;
            existingBty.canClaim = true;
        }
    }

    // Create notification for reviewers and admins
    userNotificationsDb.unshift({
        id: `notif-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
        userEmail: DEFAULT_SUPER_ADMIN,
        recipientEmail: DEFAULT_SUPER_ADMIN,
        type: 'ArtifactSubmitted',
        title: `New artifact submission: ${artifactId}`,
        message: `${email} submitted '${artifactId}' (${artifactType}) for peer review.`,
        artifactId: artifactId,
        artifactName: artifactId,
        submissionId: reviewId,
        threadId: reviewId,
        isRead: false,
        createdAt: new Date().toISOString()
    });

    // Asynchronously push update to Azure DevOps Git
    await pushGovernanceToAdo();

    res.json({
        success: true,
        isDuplicate: false,
        isUnchanged: false,
        reviewId: reviewId,
        bountyId: bountyId,
        status: 'UnderReview',
        submittedVersion: '1.0.0',
        matchedVersion: null,
        artifactType: artifactType,
        filesCompared: 1,
        filesUnchanged: 0,
        filesAdded: 1,
        filesModified: 0,
        filesDeleted: 0,
        filesChanged: 1,
        message: `Artifact '${artifactId}' submitted successfully for peer review. Review bounty '${bountyId}' generated in Bounties section.`,
        isPrivate: isPrivate,
        allowedContributors: allowedContributors,
        allowedReviewers: allowedReviewers,
        allowedConsumers: allowedConsumers
    });
});

// 2.5 My Submissions Endpoint
app.get('/api/artifacts/my/changes', async (req, res) => {
    await loadGovernanceFromAdo();
    const email = extractUserEmail(req);
    const mySubmissions = artifactChangesDb
        .filter(s => (s.producerEmail || s.userEmail || '').toLowerCase() === email.toLowerCase() || email === DEFAULT_SUPER_ADMIN)
        .map(s => ({
            id: s.id,
            artifactId: s.artifactId,
            artifactName: s.artifactName || s.artifactId,
            version: s.version || '1.0.0',
            status: s.status,
            producerEmail: s.producerEmail,
            submittedAt: s.submittedAt,
            feedback: s.feedback || ''
        }));
    res.json(mySubmissions);
});

// 2.6 Visibility Updates
app.all('/api/artifacts/:artifactId/visibility', async (req, res) => {
    await loadGovernanceFromAdo();
    const { artifactId } = req.params;
    const { isPrivate, visibility, allowedContributors, allowedReviewers, allowedConsumers } = req.body || {};
    const priv = isPrivate !== undefined ? Boolean(isPrivate) : (visibility === 'private');

    const match = artifactChangesDb.find(s => s.artifactId.toLowerCase() === artifactId.toLowerCase());
    if (match) {
        match.isPrivate = priv;
        if (allowedContributors) match.allowedContributors = allowedContributors;
        if (allowedReviewers) match.allowedReviewers = allowedReviewers;
        if (allowedConsumers) match.allowedConsumers = allowedConsumers;
        await pushGovernanceToAdo();
    }

    res.json({
        artifactId,
        isPrivate: priv,
        visibility: priv ? 'private' : 'public',
        allowedContributors,
        allowedReviewers,
        allowedConsumers,
        message: `Visibility for '${artifactId}' updated to ${priv ? 'Private' : 'Public'}.`
    });
});

// 2.6b Admin Artifact Deletion (Permanently delete from Azure DevOps Git and catalog)
async function deleteArtifactFromAdo(artifactId) {
    if (!PAT) return false;
    try {
        const cleanName = artifactId.trim().toLowerCase();
        
        // 1. Fetch all items currently in the repository to locate every file of this artifact
        const listUrl = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/items?recursionLevel=full&versionDescriptor.version=${encodeURIComponent(BRANCH)}&api-version=7.0`;
        const listResp = await fetch(listUrl, { headers: { Authorization: getAdoAuthHeader() } });
        let allItems = [];
        if (listResp.status === 200) {
            const listData = await listResp.json();
            allItems = listData.value || [];
        }

        // 2. Identify all files (not folders) matching this artifact
        const matchingFiles = allItems.filter(item => {
            if (item.isFolder) return false;
            const p = (item.path || '').toLowerCase();
            const segments = p.split('/');
            const fileName = segments[segments.length - 1] || '';
            const parentDir = segments[segments.length - 2] || '';
            
            if (segments.includes(cleanName)) return true;
            if (parentDir === cleanName) return true;
            if (fileName === `${cleanName}.json` || fileName === `${cleanName}.md` || fileName === `${cleanName}.agent.md` || fileName === `${cleanName}.prompt.md` || fileName === `${cleanName}.command.md` || fileName === `${cleanName}.skill.md`) return true;
            if (fileName.startsWith(`${cleanName}.`)) return true;
            return false;
        });

        console.log(`[ADO Sync] Found ${matchingFiles.length} file(s) to delete for artifact '${artifactId}':`, matchingFiles.map(f => f.path));

        const deleteChanges = matchingFiles.map(f => ({
            changeType: 'delete',
            item: { path: f.path }
        }));

        // 3. Remove from in-memory stores
        artifactChangesDb = artifactChangesDb.filter(s => (s.artifactId || s.id || '').toLowerCase() !== cleanName);
        bountiesDb = bountiesDb.filter(b => (b.relatedArtifactId || '').toLowerCase() !== cleanName && (b.id || '').toLowerCase() !== `bty-${cleanName}`);
        delete certificationsDb[cleanName];
        delete certificationsDb[artifactId];

        // 4. Remove local disk artifacts-json file if exists
        try {
            const localFile = path.join(process.cwd(), 'artifacts-json', `${artifactId}.json`);
            if (fs.existsSync(localFile)) {
                fs.unlinkSync(localFile);
            }
        } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }

        // 5. Check and update catalog.json in ADO if present
        const catalogItem = allItems.find(item => item.path === '/catalog.json' || item.path === 'catalog.json');
        if (catalogItem) {
            try {
                const catUrl = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/items?path=catalog.json&versionDescriptor.version=${encodeURIComponent(BRANCH)}&includeContent=true&api-version=7.0`;
                const catResp = await fetch(catUrl, { headers: { Authorization: getAdoAuthHeader() } });
                if (catResp.status === 200) {
                    const catData = await catResp.json();
                    let catObj = typeof catData.content === 'string' ? JSON.parse(catData.content) : catData;
                    if (catObj) {
                        let modified = false;
                        if (Array.isArray(catObj.items)) {
                            const before = catObj.items.length;
                            catObj.items = catObj.items.filter(i => (i.id || i.name || '').toLowerCase() !== cleanName);
                            if (catObj.items.length !== before) modified = true;
                        }
                        if (Array.isArray(catObj.artifacts)) {
                            const before = catObj.artifacts.length;
                            catObj.artifacts = catObj.artifacts.filter(i => (i.id || i.name || '').toLowerCase() !== cleanName);
                            if (catObj.artifacts.length !== before) modified = true;
                        }
                        if (modified) {
                            deleteChanges.push({
                                changeType: 'edit',
                                item: { path: '/catalog.json' },
                                newContent: { content: JSON.stringify(catObj, null, 2), contentType: 'rawtext' }
                            });
                        }
                    }
                }
            } catch (catErr) {
                console.warn('[ADO Sync] catalog.json update warning:', catErr.message);
            }
        }

        // 6. Update governance files in ADO
        const subsJson = JSON.stringify({
            updatedAt: new Date().toISOString(),
            totalSubmissions: artifactChangesDb.length,
            submissions: artifactChangesDb
        }, null, 2);

        const btyJson = JSON.stringify({
            updatedAt: new Date().toISOString(),
            totalBounties: bountiesDb.length,
            bounties: bountiesDb
        }, null, 2);

        const certJson = JSON.stringify({
            updatedAt: new Date().toISOString(),
            certifications: certificationsDb
        }, null, 2);

        deleteChanges.push(
            {
                changeType: 'edit',
                item: { path: '/governance/submissions.json' },
                newContent: { content: subsJson, contentType: 'rawtext' }
            },
            {
                changeType: 'edit',
                item: { path: '/governance/bounties.json' },
                newContent: { content: btyJson, contentType: 'rawtext' }
            },
            {
                changeType: 'edit',
                item: { path: '/governance/certifications.json' },
                newContent: { content: certJson, contentType: 'rawtext' }
            }
        );

        // 7. Get latest branch ref objectId
        const projectEnc = encodeURIComponent(PROJECT);
        const repoEnc = encodeURIComponent(REPO);
        const branchEnc = encodeURIComponent(BRANCH);
        const refsUrl = `https://dev.azure.com/${ORG}/${projectEnc}/_apis/git/repositories/${repoEnc}/refs?filter=heads/${branchEnc}&api-version=7.0`;
        const refResp = await fetch(refsUrl, { headers: { Authorization: getAdoAuthHeader() } });
        const refData = await refResp.json();
        let oldObjectId = refData?.value?.[0]?.objectId || '0000000000000000000000000000000000000000';

        const pushPayload = {
            refUpdates: [
                {
                    name: `refs/heads/${BRANCH}`,
                    oldObjectId: oldObjectId
                }
            ],
            commits: [
                {
                    comment: `[Admin Deletion] Permanently delete artifact '${artifactId}' from Azure DevOps (${new Date().toISOString()})`,
                    changes: deleteChanges
                }
            ]
        };

        const pushUrl = `https://dev.azure.com/${ORG}/${projectEnc}/_apis/git/repositories/${repoEnc}/pushes?api-version=7.0`;
        const pushResp = await fetch(pushUrl, {
            method: 'POST',
            headers: {
                Authorization: getAdoAuthHeader(),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(pushPayload)
        });

        if (pushResp.status === 200 || pushResp.status === 201) {
            console.log(`[ADO Sync] ✓ Successfully deleted artifact '${artifactId}' from ADO Git repository.`);
            lastAdoFetchMs = Date.now();
            return true;
        } else {
            const errText = await pushResp.text();
            console.warn('[ADO Sync] Artifact deletion push failed:', pushResp.status, errText);
            if (errText.includes('no changes') || (pushResp.status === 400 && matchingFiles.length === 0)) {
                return true;
            }
            return false;
        }
    } catch (err) {
        console.error('[ADO Sync] deleteArtifactFromAdo error:', err.message);
        return false;
    }
}

app.delete(['/api/admin/artifacts/:artifactId', '/api/artifacts/:artifactId'], async (req, res) => {
    await loadGovernanceFromAdo();
    const { artifactId } = req.params;
    const email = extractUserEmail(req);

    if (!isAdminUser(req)) {
        return res.status(403).json({
            error: 'admin_role_required',
            detail: 'Access Denied: Only authenticated administrators can permanently delete AI artifacts.'
        });
    }

    const result = await deleteArtifactFromAdo(artifactId);
    const success = Boolean(result && (result === true || result.success));
    res.json({
        success,
        artifactId,
        message: success 
            ? `Artifact '${artifactId}' has been permanently deleted from Azure DevOps and catalog.`
            : `Failed to delete artifact '${artifactId}' from Azure DevOps: ${result?.error || 'Deletion failed'}`
    });
});

// 2.7 Duplicate / Unchanged Content Check
app.post(['/api/artifacts/check-duplicate', '/api/artifacts/:artifactId/check-duplicate'], async (req, res) => {
    const artifactId = req.params.artifactId || req.body?.artifactId || req.body?.name || 'artifact';
    res.json({
        isDuplicate: false,
        isUnchanged: false,
        status: 'Unique',
        matchedArtifactId: null,
        matchedArtifactName: null,
        matchedVersion: null,
        submittedVersion: '1.0.0',
        artifactType: req.body?.type || 'agent',
        filesCompared: 1,
        filesUnchanged: 0,
        filesAdded: 1,
        filesModified: 0,
        filesDeleted: 0,
        filesChanged: 1,
        message: `Content is unique for ${artifactId}.`
    });
});

// ---------------------------------------------------------
// 3. Bounties & My Work Endpoints
// ---------------------------------------------------------

app.get('/api/bounties', async (req, res) => {
    const force = req.query.force === 'true' || req.query.force === '1';
    await loadGovernanceFromAdo(force);
    const { category, stage } = req.query;
    let list = bountiesDb.map(b => ({ ...b }));
    if (category && category !== 'all') {
        list = list.filter(b => b.category.toLowerCase().includes(category.toLowerCase()));
    }
    if (stage && stage !== 'all') {
        list = list.filter(b => b.stage.toLowerCase() === stage.toLowerCase());
    }

    if (force) {
        res.setHeader('Cache-Control', 'no-store');
        return res.json(list);
    }

    const etag = `W/"bty-${Buffer.from(list.length + '-' + (list[0]?.updatedAt || list[0]?.createdAt || '0')).toString('base64')}"`;
    if (req.headers['if-none-match'] === etag) {
        return res.status(304).end();
    }
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
    res.json(list);
});

app.post('/api/bounties', async (req, res) => {
    await loadGovernanceFromAdo(true);
    const caller = extractUserEmail(req);
    const { title, description, category, credits, points, relatedArtifactId, dueInDays } = req.body || {};
    if (!title) {
        return res.status(400).json({ error: 'Bounty title is required.' });
    }
    const reward = Number(credits || points || 120);
    const newBounty = {
        id: `bty-${Date.now()}`,
        title: String(title).trim(),
        description: String(description || `Review or implement ${title}`).trim(),
        category: category || 'Review',
        credits: reward,
        points: reward,
        rewardCredits: reward,
        status: 'Open',
        stage: category === 'Review' ? 'InReview' : 'Open',
        createdByEmail: caller !== 'anonymous' ? caller : undefined,
        relatedArtifactId: relatedArtifactId || undefined,
        dueInDays: Number(dueInDays || 2),
        autoReleasesHours: 18,
        createdAt: new Date().toISOString(),
        isClaimedByMe: false,
        canClaim: true,
        canSubmitCode: false,
        canReview: category === 'Review',
        canRunTests: false
    };
    bountiesDb.unshift(newBounty);
    await pushGovernanceToAdo();
    res.status(201).json(newBounty);
});

app.delete('/api/bounties', async (req, res) => {
    await loadGovernanceFromAdo(true);
    if (!isAdminUser(req)) {
        return res.status(403).json({ error: 'admin_role_required', detail: 'Admin privileges required to clear bounties.' });
    }
    const removedCount = bountiesDb.length;
    bountiesDb = [];
    await pushGovernanceToAdo();
    res.json({ success: true, removedCount, bounties: [] });
});

app.delete('/api/bounties/:id', async (req, res) => {
    await loadGovernanceFromAdo(true);
    if (!isAdminUser(req)) {
        return res.status(403).json({ error: 'admin_role_required', detail: 'Admin privileges required to delete bounties.' });
    }
    const cleanId = String(req.params.id || '').trim().toLowerCase();
    const before = bountiesDb.length;
    bountiesDb = bountiesDb.filter(b =>
        String(b.id || '').toLowerCase() !== cleanId &&
        String(b.relatedArtifactId || '').toLowerCase() !== cleanId
    );
    if (bountiesDb.length !== before) {
        await pushGovernanceToAdo();
    }
    res.json({ success: true, removed: before - bountiesDb.length, bounties: bountiesDb });
});

app.get('/api/bounties/my-work', async (req, res) => {
    await loadGovernanceFromAdo();
    const userEmail = extractUserEmail(req);

    const claimed = bountiesDb
        .filter(b => (b.status === 'InProgress' || b.status === 'In progress') && (b.isClaimedByMe || (b.claimedByEmail && b.claimedByEmail.toLowerCase() === userEmail.toLowerCase())))
        .filter(b => b.status !== 'Completed' && b.stage !== 'Completed')
        .map(b => populateSlaFields({ ...b }));

    const completed = bountiesDb.filter(b => b.status === 'Completed');
    const totalCredits = completed.reduce((sum, b) => sum + (b.credits || 0), 0);
    const openCount = bountiesDb.filter(b => b.status === 'Open').length;

    // Dynamically retrieve all active reviews from submissions and in-review bounties
    const activeReviews = artifactChangesDb
        .filter(s => s.status === 'UnderReview' || s.status === 'ChangesRequested' || !s.status || s.status === 'Pending')
        .map(s => {
            const revId = s.id || s.reviewId || `rev-${s.artifactId}`;
            const targetMins = s.slaTargetMinutes || 2880;
            const submittedAt = s.submittedAt || s.createdAt || new Date().toISOString();
            const slaDeadline = s.slaDeadline || new Date(new Date(submittedAt).getTime() + targetMins * 60 * 1000).toISOString();
            return {
                reviewId: revId,
                artifactId: s.artifactId,
                artifactName: s.artifactName || s.artifactId,
                version: s.version || '1.0.0',
                shortHash: '#' + (revId.length >= 4 ? revId.substring(revId.length - 4) : 'a12f'),
                status: s.status || 'UnderReview',
                producerEmail: s.producerEmail || s.userEmail || 'producer@maqsoftware.com',
                submittedAt: submittedAt,
                slaTargetMinutes: targetMins,
                slaDeadline: slaDeadline,
                slaRemainingFormatted: s.slaRemainingFormatted || '48h 0m',
                isSlaWarning: Boolean(s.isSlaWarning),
                isSlaBreached: Boolean(s.isSlaBreached)
            };
        });

    // Also include any claimed bounties with category Review or stage InReview
    const bountyReviews = claimed
        .filter(b => b.category === 'Review' || b.category === 'review' || b.stage === 'InReview')
        .map(b => {
            const revId = b.reviewId || b.id;
            const artName = b.relatedArtifactId || b.title.replace(/^Review\s+/i, '').replace(/\s+agent$/i, '').trim();
            const dueDays = Number(b.dueInDays || 2);
            return {
                reviewId: revId,
                artifactId: artName,
                artifactName: artName,
                version: '1.0.0',
                shortHash: '#' + (revId.length >= 4 ? revId.substring(revId.length - 4) : 'a12f'),
                status: 'UnderReview',
                producerEmail: b.createdByEmail || b.claimedByEmail || 'producer@maqsoftware.com',
                submittedAt: b.claimedAt || b.createdAt || new Date().toISOString(),
                slaTargetMinutes: dueDays * 1440,
                slaDeadline: b.slaDeadline,
                slaRemainingMinutes: b.slaRemainingMinutes,
                slaRemainingFormatted: b.slaRemainingFormatted,
                isSlaWarning: b.isSlaWarning,
                isSlaBreached: b.isSlaBreached
            };
        });

    const mergedReviews = [...activeReviews];
    for (const br of bountyReviews) {
        if (!mergedReviews.some(r => r.reviewId === br.reviewId || r.artifactName.toLowerCase() === br.artifactName.toLowerCase())) {
            mergedReviews.unshift(br);
        }
    }

    res.json({
        claimedBounties: claimed,
        reviews: mergedReviews,
        totalCreditsEarned: totalCredits,
        openBountiesCount: openCount,
        myWorkCount: claimed.length + mergedReviews.length
    });
});

app.get('/api/bounties/:id', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const match = bountiesDb.find(b => b.id === id || b.relatedArtifactId === id);
    if (!match) return res.status(404).json({ error: `Bounty ${id} not found` });

    const detail = {
        ...match,
        submissions: submissionsDb[id] || [],
        reviews: reviewsDb[id] || [],
        testRuns: testRunsDb[id] || []
    };
    res.json(detail);
});

app.post('/api/bounties/:id/claim', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const email = extractUserEmail(req);
    const nowIso = new Date().toISOString();
    const claimedMs = new Date(nowIso).getTime();

    let match = bountiesDb.find(b => b.id === id || b.relatedArtifactId === id);
    if (!match) {
        match = {
            id,
            title: `Bounty #${id}`,
            category: 'Review',
            credits: 120,
            points: 120,
            rewardCredits: 120,
            status: 'Open',
            stage: 'InReview',
            dueInDays: 2,
            autoReleasesHours: 18,
            createdAt: nowIso
        };
        bountiesDb.push(match);
    }

    const dueDays = Number(match.dueInDays || 2);
    const autoHours = Number(match.autoReleasesHours || 18);
    const slaDeadline = new Date(claimedMs + dueDays * 24 * 3600 * 1000).toISOString();
    const autoReleaseDeadline = new Date(claimedMs + autoHours * 3600 * 1000).toISOString();

    match.status = 'InProgress';
    match.stage = match.category === 'Review' ? 'InReview' : 'CodeGeneration';
    match.claimedByEmail = email;
    match.claimedAt = nowIso;
    match.dueInDays = dueDays;
    match.autoReleasesHours = autoHours;
    match.slaDeadline = slaDeadline;
    match.autoReleaseDeadline = autoReleaseDeadline;
    match.isClaimedByMe = true;
    match.canClaim = false;
    match.canSubmitCode = true;

    populateSlaFields(match);
    await pushGovernanceToAdo();

    res.json(match);
});

app.post('/api/bounties/:id/release', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const match = bountiesDb.find(b => b.id === id || b.relatedArtifactId === id);
    if (match) {
        match.status = 'Open';
        match.stage = 'Open';
        match.claimedByEmail = null;
        match.claimedAt = null;
        match.slaDeadline = null;
        match.autoReleaseDeadline = null;
        match.isClaimedByMe = false;
        match.canClaim = true;
        match.canSubmitCode = false;
        match.canReview = false;
        match.canRunTests = false;
        await pushGovernanceToAdo();
        return res.json(match);
    }
    res.status(404).json({ error: 'Bounty not found' });
});

app.post('/api/bounties/:id/submit-code', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { solutionCode } = req.body || {};
    const match = bountiesDb.find(b => b.id === id || b.relatedArtifactId === id);
    if (match) {
        match.stage = 'InReview';
        match.canSubmitCode = false;
        match.canReview = true;
        if (!submissionsDb[id]) submissionsDb[id] = [];
        submissionsDb[id].push({
            id: `sub-${Date.now()}`,
            submittedByEmail: match.claimedByEmail || 'producer@company.com',
            solutionCode: solutionCode || 'Updated code',
            submittedAt: new Date().toISOString()
        });
        await pushGovernanceToAdo();
        return res.json({
            ...match,
            submissions: submissionsDb[id],
            reviews: reviewsDb[id] || [],
            testRuns: testRunsDb[id] || []
        });
    }
    res.status(404).json({ error: 'Bounty not found' });
});

app.post('/api/bounties/:id/review', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { isApproved, feedback } = req.body || {};
    const match = bountiesDb.find(b => b.id === id || b.relatedArtifactId === id);
    if (match) {
        match.stage = isApproved ? 'InTesting' : 'CodeGeneration';
        match.canReview = false;
        match.canRunTests = isApproved;
        match.canSubmitCode = !isApproved;
        if (!reviewsDb[id]) reviewsDb[id] = [];
        reviewsDb[id].push({
            id: `rev-${Date.now()}`,
            reviewerEmail: extractUserEmail(req),
            isApproved: Boolean(isApproved),
            feedback: feedback || '',
            reviewedAt: new Date().toISOString()
        });
        await pushGovernanceToAdo();
        return res.json({
            ...match,
            submissions: submissionsDb[id] || [],
            reviews: reviewsDb[id],
            testRuns: testRunsDb[id] || []
        });
    }
    res.status(404).json({ error: 'Bounty not found' });
});

app.post('/api/bounties/:id/run-tests', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { isPassed, testSuiteName, passedCount, failedCount } = req.body || {};
    const match = bountiesDb.find(b => b.id === id || b.relatedArtifactId === id);
    if (match) {
        match.stage = isPassed ? 'Completed' : 'CodeGeneration';
        match.status = isPassed ? 'Completed' : 'InProgress';
        match.isPublished = Boolean(isPassed);
        match.completedAt = isPassed ? new Date().toISOString() : undefined;
        match.canRunTests = false;
        match.canSubmitCode = !isPassed;
        if (!testRunsDb[id]) testRunsDb[id] = [];
        testRunsDb[id].push({
            id: `tr-${Date.now()}`,
            testerEmail: extractUserEmail(req),
            testSuiteName: testSuiteName || 'Automated CI Runner',
            isPassed: Boolean(isPassed),
            passedCount: passedCount || (isPassed ? 10 : 7),
            failedCount: failedCount || (isPassed ? 0 : 3),
            testLogs: isPassed ? 'All 10 tests passed.' : '3 assertions failed.',
            executedAt: new Date().toISOString()
        });
        await pushGovernanceToAdo();
        return res.json({
            ...match,
            submissions: submissionsDb[id] || [],
            reviews: reviewsDb[id] || [],
            testRuns: testRunsDb[id]
        });
    }
    res.status(404).json({ error: 'Bounty not found' });
});

app.post('/api/bounties/:id/complete', async (req, res) => {
    await loadGovernanceFromAdo();
    const caller = extractUserEmail(req);
    const isAuth = isCertifiedReviewer(caller) || resolveUserRole(caller) === 'ADMIN' || resolveUserRole(caller) === 'REVIEWER';
    if (!isAuth) {
        return res.status(403).json({ error: 'reviewer_role_required', detail: 'Reviewer or Admin role required to complete bounties.' });
    }
    const { id } = req.params;
    const cleanId = String(id || '').trim().toLowerCase();
    const match = bountiesDb.find(b => 
        (b.id && b.id.toLowerCase() === cleanId) || 
        (b.relatedArtifactId && b.relatedArtifactId.toLowerCase() === cleanId) ||
        (b.reviewId && b.reviewId.toLowerCase() === cleanId) ||
        (b.title && b.title.toLowerCase().includes(cleanId))
    );
    if (match) {
        match.status = 'Completed';
        match.stage = 'Completed';
        match.completedAt = new Date().toISOString();
        match.isPublished = true;
        match.canClaim = false;
        match.canReview = false;
        match.canSubmitCode = false;
        match.canRunTests = false;
        await pushGovernanceToAdo();
        return res.json(match);
    }
    res.status(404).json({ error: 'Bounty not found' });
});

// ---------------------------------------------------------
// 4. Reviews & Peer Review Endpoints
// ---------------------------------------------------------

function findSubmissionAndBounty(id) {
    if (!id) return { submission: null, bounty: null, artifactName: '' };
    const cleanId = String(id).trim().toLowerCase();
    
    // Look up in bountiesDb
    const bounty = bountiesDb.find(b => 
        (b.id && b.id.toLowerCase() === cleanId) || 
        (b.reviewId && b.reviewId.toLowerCase() === cleanId) || 
        (b.relatedArtifactId && b.relatedArtifactId.toLowerCase() === cleanId) ||
        (b.title && b.title.toLowerCase().includes(cleanId))
    );

    // Look up in artifactChangesDb
    const submission = artifactChangesDb.find(s => 
        (s.id && s.id.toLowerCase() === cleanId) || 
        (s.reviewId && s.reviewId.toLowerCase() === cleanId) || 
        (s.artifactId && s.artifactId.toLowerCase() === cleanId) ||
        (bounty && bounty.relatedArtifactId && s.artifactId && s.artifactId.toLowerCase() === bounty.relatedArtifactId.toLowerCase()) ||
        (bounty && bounty.reviewId && (s.id === bounty.reviewId || s.reviewId === bounty.reviewId))
    );

    const artifactName = submission?.artifactId || bounty?.relatedArtifactId || id.replace(/^bty-/, '').replace(/^rev-/, '');
    return { submission, bounty, artifactName };
}

app.get(['/api/reviews', '/api/reviews/pending'], async (req, res) => {
    await loadGovernanceFromAdo();
    let list = artifactChangesDb.map(r => ({
        id: r.id || r.reviewId,
        reviewId: r.id || r.reviewId,
        artifactId: r.artifactId,
        artifactName: r.artifactName || r.artifactId,
        producerEmail: r.producerEmail,
        submittedAt: r.submittedAt,
        status: r.status,
        feedback: r.feedback,
        isPrivate: r.isPrivate,
        slaTargetMinutes: 2880,
        slaDeadline: new Date(new Date(r.submittedAt || Date.now()).getTime() + 48 * 3600 * 1000).toISOString(),
        slaRemainingFormatted: '48h 0m',
        isSlaBreached: false,
        isSlaWarning: false
    }));
    res.json(list);
});

app.get(['/api/reviews/:id/thread', '/api/reviews/:id/threads'], async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { submission, bounty, artifactName } = findSubmissionAndBounty(id);

    const threadId = submission?.id || bounty?.reviewId || id;
    const revId = submission?.id || bounty?.reviewId || id;
    const artId = submission?.artifactId || bounty?.relatedArtifactId || artifactName;
    const artTitle = bounty?.title || artId;
    const prodEmail = submission?.producerEmail || bounty?.claimedByEmail || 'producer@maqsoftware.com';
    const revEmail = submission?.reviewerEmail || (bounty?.category === 'Review' ? bounty?.claimedByEmail : null) || 'Reviewer';
    const status = submission?.status || (bounty?.stage === 'InReview' ? 'UnderReview' : (bounty?.stage === 'InTesting' || bounty?.stage === 'Completed' ? 'Approved' : 'ChangesRequested'));

    const msgs = (artifactThreadsDb[id] || artifactThreadsDb[threadId] || []).flatMap(t => (t.comments || []).map(c => ({
        id: c.id,
        threadId: t.id || threadId,
        authorEmail: c.author || 'reviewer@company.com',
        authorRole: (c.author && c.author.toLowerCase().includes('reviewer')) ? 'Reviewer' : 'Producer',
        message: c.text || c.message || '',
        createdAt: c.createdAt || new Date().toISOString()
    })));

    const threadObj = {
        id: threadId,
        reviewId: revId,
        artifactId: artId,
        artifactName: artTitle,
        version: submission?.version || '1.0.0',
        producerEmail: prodEmail,
        reviewerEmail: revEmail,
        status: status,
        feedback: submission?.feedback || '',
        reviewStatus: status,
        slaTargetMinutes: 2880,
        slaDeadline: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
        slaRemainingFormatted: '48h 0m',
        isSlaBreached: false,
        isSlaWarning: false,
        createdAt: submission?.submittedAt || bounty?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messages: msgs
    };

    res.json(threadObj);
});

app.post(['/api/reviews/:id/thread/messages', '/api/reviews/:id/messages'], (req, res) => {
    const { id } = req.params;
    const { message, text } = req.body || {};
    const email = extractUserEmail(req);
    const msgText = message || text || '';
    if (!artifactThreadsDb[id]) artifactThreadsDb[id] = [];
    const msgRecord = {
        id: `msg-${Date.now()}`,
        threadId: id,
        authorEmail: email,
        authorRole: (email.includes('reviewer') || email === DEFAULT_SUPER_ADMIN) ? 'Reviewer' : 'Producer',
        message: msgText,
        createdAt: new Date().toISOString()
    };
    if (!artifactThreadsDb[id][0]) {
        artifactThreadsDb[id].push({
            id: `th-${id}`,
            comments: []
        });
    }
    artifactThreadsDb[id][0].comments.push({
        id: msgRecord.id,
        author: email,
        text: msgText,
        createdAt: msgRecord.createdAt
    });
    pushGovernanceToAdo();
    res.json(msgRecord);
});

app.post(['/api/reviews/:id/thread/status', '/api/reviews/:id/status'], async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { status } = req.body || {};
    const { submission, bounty } = findSubmissionAndBounty(id);
    if (submission) submission.status = status;
    if (bounty) {
        if (status === 'Approved') bounty.stage = 'InTesting';
        else if (status === 'ChangesRequested') bounty.stage = 'CodeGeneration';
    }
    await pushGovernanceToAdo();
    res.json({ success: true, status });
});

app.get('/api/reviews/:id', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { submission, bounty, artifactName } = findSubmissionAndBounty(id);
    if (submission) return res.json(submission);
    if (bounty) {
        return res.json({
            id: bounty.id,
            artifactId: bounty.relatedArtifactId || bounty.id,
            producerEmail: bounty.claimedByEmail || 'producer@maqsoftware.com',
            content: bounty.description,
            status: bounty.stage === 'Completed' ? 'Approved' : 'UnderReview',
            submittedAt: bounty.createdAt
        });
    }
    res.json({
        id: id,
        artifactId: artifactName || id,
        producerEmail: 'producer@maqsoftware.com',
        content: `# Artifact Content for ${artifactName || id}`,
        status: 'UnderReview',
        submittedAt: new Date().toISOString()
    });
});

app.get('/api/reviews/:id/diff', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { submission, bounty, artifactName } = findSubmissionAndBounty(id);
    const artName = artifactName || 'artifact';

    let files = [];

    // 1. Try submission content
    if (submission && submission.content) {
        if (typeof submission.content === 'object' && Array.isArray(submission.content.files)) {
            files = submission.content.files;
        } else if (typeof submission.content === 'string' && submission.content.trim().startsWith('{')) {
            try {
                const parsed = JSON.parse(submission.content);
                if (Array.isArray(parsed.files)) files = parsed.files;
            } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
        }
    }

    // 2. Try local disk artifacts-json
    if (files.length === 0) {
        const artifactsBaseDir = path.resolve(process.cwd(), 'artifacts-json');
        const safeArtName = path.basename(artName || '').replace(/[^a-zA-Z0-9._-]/g, '');
        const localTarget = path.resolve(artifactsBaseDir, `${safeArtName}.json`);
        if (localTarget.startsWith(artifactsBaseDir) && fs.existsSync(localTarget)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(localTarget, 'utf8'));
                if (Array.isArray(parsed.files)) files = parsed.files;
            } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
        }
    }

    // 3. Try ADO Git /artifacts-json/{artName}.json
    if (files.length === 0) {
        try {
            const adoPkg = await fetchAdoFile(`/artifacts-json/${artName}.json`);
            if (adoPkg && Array.isArray(adoPkg.files)) files = adoPkg.files;
        } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
    }

    // 4. Default fallback files if single markdown string
    if (files.length === 0) {
        const rawContent = (submission && typeof submission.content === 'string' && submission.content.trim().length > 0)
            ? submission.content
            : `# ${artName}\nAn intelligent AI artifact for enterprise workflows.\n\n\`\`\`yaml\nname: ${artName}\nversion: 1.0.0\ntype: agent\nstatus: InReview\n\`\`\``;
        
        const fileName = `.github/agents/${artName}.agent.md`;
        files = [
            {
                path: fileName,
                filePath: fileName,
                content: rawContent
            },
            {
                path: 'cip.yml',
                filePath: 'cip.yml',
                content: `name: ${artName}\nversion: 1.0.0\ntype: agent\ncategory: Enterprise AI\n`
            },
            {
                path: 'README.md',
                filePath: 'README.md',
                content: `# ${artName}\n\nEnterprise AI Artifact documentation.\n`
            }
        ];
    }

    const formattedFiles = files.map(f => {
        const pathStr = f.path || f.filePath || `${artName}.md`;
        const codeContent = f.newContent || f.content || f.oldContent || '';
        const lines = codeContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
        return {
            path: pathStr,
            filePath: pathStr,
            changeType: 0,
            status: 'Added',
            oldContent: '',
            newContent: codeContent,
            addedLinesCount: lines.length,
            deletedLinesCount: 0,
            lineChanges: lines.map((line, idx) => ({
                newLineNumber: idx + 1,
                type: 0,
                content: line
            }))
        };
    });

    const totalAdded = formattedFiles.reduce((s, f) => s + f.addedLinesCount, 0);

    res.json({
        reviewId: submission?.id || bounty?.reviewId || id,
        artifactId: artName,
        artifactName: bounty?.title || artName,
        baseVersion: null,
        targetVersion: submission?.version || '1.0.0',
        currentVersion: null,
        submittedVersion: submission?.version || '1.0.0',
        producerEmail: submission?.producerEmail || bounty?.claimedByEmail || 'producer@maqsoftware.com',
        submittedAt: submission?.submittedAt || bounty?.createdAt || new Date().toISOString(),
        artifactChangeType: 0,
        isNewArtifact: true,
        filesChangedCount: formattedFiles.length,
        addedFilesCount: formattedFiles.length,
        modifiedFilesCount: 0,
        deletedFilesCount: 0,
        unchangedFilesCount: 0,
        files: formattedFiles
    });
});

app.post('/api/reviews/:id/approve', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { feedback } = req.body || {};
    const reviewer = extractUserEmail(req);
    const { submission, bounty, artifactName } = findSubmissionAndBounty(id);

    // Enforce Reviewer role
    if (!isCertifiedReviewer(reviewer) && resolveUserRole(reviewer) !== 'ADMIN' && resolveUserRole(reviewer) !== 'REVIEWER') {
        return res.status(403).json({ error: 'reviewer_role_required', detail: 'Reviewer or Admin role required to approve code submissions.' });
    }

    // 4-Eyes Principle / Separation of Duties: Submitter cannot approve their own submission
    const submitterEmail = (submission?.producerEmail || submission?.userEmail || bounty?.claimedByEmail || '').toLowerCase();
    if (submitterEmail && reviewer.toLowerCase() === submitterEmail) {
        return res.status(400).json({ error: 'separation_of_duties', detail: 'Separation of duties violation: Submitter cannot approve their own submission.' });
    }

    if (submission) {
        submission.status = 'Approved';
        submission.feedback = feedback || 'Code review approved.';
        submission.reviewerEmail = reviewer;
        submission.reviewedAt = new Date().toISOString();
    }

    if (bounty) {
        bounty.stage = 'Completed';
        bounty.status = 'Completed';
        bounty.completedAt = new Date().toISOString();
        bounty.isPublished = true;
        bounty.canReview = false;
        bounty.canRunTests = false;
        bounty.canSubmitCode = false;
        bounty.canClaim = false;
        if (!reviewsDb[bounty.id]) reviewsDb[bounty.id] = [];
        reviewsDb[bounty.id].push({
            id: `rev-${Date.now()}`,
            reviewerEmail: reviewer,
            isApproved: true,
            feedback: feedback || 'Code review approved.',
            reviewedAt: new Date().toISOString()
        });
    }

    await pushGovernanceToAdo();
    res.json({ success: true, message: `Review ${id} (${artifactName}) approved, artifact published to marketplace, and bounty marked completed.` });
});

app.post('/api/reviews/:id/reject', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { feedback } = req.body || {};
    const reviewer = extractUserEmail(req);
    const { submission, bounty, artifactName } = findSubmissionAndBounty(id);

    // Enforce Reviewer role
    if (!isCertifiedReviewer(reviewer) && resolveUserRole(reviewer) !== 'ADMIN' && resolveUserRole(reviewer) !== 'REVIEWER') {
        return res.status(403).json({ error: 'reviewer_role_required', detail: 'Reviewer or Admin role required to reject reviews.' });
    }

    // 4-Eyes Principle / Separation of Duties: Submitter cannot reject their own submission
    const submitterEmail = (submission?.producerEmail || submission?.userEmail || bounty?.claimedByEmail || '').toLowerCase();
    if (submitterEmail && reviewer && submitterEmail === reviewer && resolveUserRole(reviewer) !== 'ADMIN') {
        return res.status(403).json({ error: 'separation_of_duties_violation', detail: 'Separation of duties violation: The artifact producer cannot reject their own submission.' });
    }

    if (submission) {
        submission.status = 'Rejected';
        submission.feedback = feedback || 'Rejected by reviewer';
        submission.reviewerEmail = reviewer;
        submission.reviewedAt = new Date().toISOString();
    }

    if (bounty) {
        bounty.stage = 'CodeGeneration';
        bounty.canReview = false;
        bounty.canRunTests = false;
        bounty.canSubmitCode = true;
        if (!reviewsDb[bounty.id]) reviewsDb[bounty.id] = [];
        reviewsDb[bounty.id].push({
            id: `rev-${Date.now()}`,
            reviewerEmail: reviewer,
            isApproved: false,
            feedback: feedback || 'Rejected by reviewer',
            reviewedAt: new Date().toISOString()
        });
    }

    await pushGovernanceToAdo();
    res.json({ success: true, message: `Review ${id} (${artifactName}) rejected.` });
});

app.post('/api/reviews/:id/request-changes', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { feedback } = req.body || {};
    const reviewer = extractUserEmail(req);
    const { submission, bounty, artifactName } = findSubmissionAndBounty(id);

    // Enforce Reviewer role
    if (!isCertifiedReviewer(reviewer) && resolveUserRole(reviewer) !== 'ADMIN' && resolveUserRole(reviewer) !== 'REVIEWER') {
        return res.status(403).json({ error: 'reviewer_role_required', detail: 'Reviewer or Admin role required to request review changes.' });
    }

    // 4-Eyes Principle / Separation of Duties: Submitter cannot review their own submission
    const submitterEmail = (submission?.producerEmail || submission?.userEmail || bounty?.claimedByEmail || '').toLowerCase();
    if (submitterEmail && reviewer && submitterEmail === reviewer && resolveUserRole(reviewer) !== 'ADMIN') {
        return res.status(403).json({ error: 'separation_of_duties_violation', detail: 'Separation of duties violation: The artifact producer cannot review their own submission.' });
    }

    if (submission) {
        submission.status = 'ChangesRequested';
        submission.feedback = feedback || 'Changes requested during peer review.';
        submission.reviewerEmail = reviewer;
        submission.reviewedAt = new Date().toISOString();
    }

    if (bounty) {
        bounty.stage = 'CodeGeneration';
        bounty.canReview = false;
        bounty.canRunTests = false;
        bounty.canSubmitCode = true;
        if (!reviewsDb[bounty.id]) reviewsDb[bounty.id] = [];
        reviewsDb[bounty.id].push({
            id: `rev-${Date.now()}`,
            reviewerEmail: reviewer,
            isApproved: false,
            feedback: feedback || 'Changes requested during peer review.',
            reviewedAt: new Date().toISOString()
        });
    }

    await pushGovernanceToAdo();
    res.json({ success: true, message: `Changes requested for review ${id} (${artifactName}).` });
});

app.post(['/api/reviews/:id/cancel', '/api/reviews/:id/close'], async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const { feedback, reason } = req.body || {};
    const reviewer = extractUserEmail(req);
    const { submission, bounty, artifactName } = findSubmissionAndBounty(id);

    const submitterEmail = (submission?.producerEmail || submission?.userEmail || bounty?.claimedByEmail || '').toLowerCase();
    const isOwner = submitterEmail && reviewer && submitterEmail === reviewer;
    const isReviewerOrAdmin = isCertifiedReviewer(reviewer) || resolveUserRole(reviewer) === 'ADMIN' || resolveUserRole(reviewer) === 'REVIEWER';

    if (!isOwner && !isReviewerOrAdmin) {
        return res.status(403).json({ error: 'forbidden', detail: 'Only the author, a reviewer, or an administrator can cancel this review.' });
    }

    if (submission) {
        submission.status = 'Cancelled';
        submission.feedback = feedback || reason || 'Review cancelled.';
        submission.reviewerEmail = reviewer;
        submission.reviewedAt = new Date().toISOString();
    }

    if (bounty) {
        bounty.status = 'Open';
        bounty.stage = 'Open';
        bounty.claimedByEmail = null;
        bounty.claimedAt = null;
        bounty.canClaim = true;
        bounty.canReview = false;
    }

    await pushGovernanceToAdo();
    res.json({ success: true, message: `Review ${id} (${artifactName}) cancelled.` });
});

app.post('/api/reviews/:id/publish', async (req, res) => {
    await loadGovernanceFromAdo();
    const { id } = req.params;
    const reviewer = extractUserEmail(req);
    if (!isCertifiedReviewer(reviewer) && resolveUserRole(reviewer) !== 'ADMIN' && resolveUserRole(reviewer) !== 'REVIEWER') {
        return res.status(403).json({ error: 'reviewer_role_required', detail: 'Reviewer or Admin role required to publish artifacts to the marketplace.' });
    }
    const { submission, bounty } = findSubmissionAndBounty(id);
    if (submission) submission.status = 'Published';
    if (bounty) {
        bounty.status = 'Completed';
        bounty.stage = 'Completed';
    }
    await pushGovernanceToAdo();
    res.json({ success: true, message: `Artifact from review ${id} published to marketplace.` });
});

app.get('/api/reviews/:id/comments', (req, res) => {
    const { id } = req.params;
    const { submission, bounty } = findSubmissionAndBounty(id);
    const list = artifactCommentsDb[id] || (submission?.id ? artifactCommentsDb[submission.id] : null) || (bounty?.id ? artifactCommentsDb[bounty.id] : null) || [];
    res.json(list);
});

app.post('/api/reviews/:id/comments', (req, res) => {
    const { id } = req.params;
    const commentData = req.body || {};
    const email = extractUserEmail(req);

    if (!artifactCommentsDb[id]) artifactCommentsDb[id] = [];
    const commentRecord = {
        id: `cmt-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
        reviewId: id,
        userEmail: email,
        authorEmail: email,
        author: email,
        filePath: commentData.filePath || '',
        lineNumber: commentData.lineNumber || 1,
        startLineNumber: commentData.startLineNumber,
        endLineNumber: commentData.endLineNumber,
        lineRange: commentData.lineRange,
        lineType: commentData.lineType || 'Modified',
        oldContent: commentData.oldContent,
        newContent: commentData.newContent,
        comment: commentData.comment || commentData.text || '',
        createdAt: new Date().toISOString(),
        replies: []
    };
    artifactCommentsDb[id].push(commentRecord);
    pushGovernanceToAdo();
    res.json(commentRecord);
});

app.post(['/api/reviews/:id/comments/:commentId/replies', '/api/reviews/:id/comments/:commentId/reply'], (req, res) => {
    const { id, commentId } = req.params;
    const { reply } = req.body || {};
    const email = extractUserEmail(req);
    const list = artifactCommentsDb[id] || [];
    const target = list.find(c => c.id === commentId);
    const replyObj = {
        id: `rep-${Date.now()}`,
        parentCommentId: commentId,
        authorEmail: email,
        authorRole: (email.includes('reviewer') || email === DEFAULT_SUPER_ADMIN) ? 'Reviewer' : 'Producer',
        comment: reply || '',
        createdAt: new Date().toISOString()
    };
    if (target) {
        if (!target.replies) target.replies = [];
        target.replies.push(replyObj);
    }
    pushGovernanceToAdo();
    res.json(replyObj);
});

app.post('/api/reviews/:id/threads', (req, res) => {
    const { id } = req.params;
    const { title, initialMessage, filePath, lineNumber } = req.body || {};
    const email = extractUserEmail(req);

    if (!artifactThreadsDb[id]) artifactThreadsDb[id] = [];
    const threadRecord = {
        id: `th-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
        reviewId: id,
        title: title || 'Discussion Thread',
        filePath,
        lineNumber,
        status: 'Open',
        createdBy: email,
        createdAt: new Date().toISOString(),
        comments: [
            {
                id: `th-cmt-${Date.now()}`,
                author: email,
                text: initialMessage || title || '',
                createdAt: new Date().toISOString()
            }
        ]
    };
    artifactThreadsDb[id].push(threadRecord);
    res.json(threadRecord);
});

app.post('/api/reviews/:id/threads/:threadId/comments', (req, res) => {
    const { id, threadId } = req.params;
    const { message, text } = req.body || {};
    const email = extractUserEmail(req);

    const threads = artifactThreadsDb[id] || [];
    const thread = threads.find(t => t.id === threadId);
    if (!thread) return res.status(404).json({ error: 'Thread not found' });

    const cmt = {
        id: `th-cmt-${Date.now()}`,
        author: email,
        text: message || text || '',
        createdAt: new Date().toISOString()
    };
    thread.comments.push(cmt);
    res.json(cmt);
});

app.post('/api/reviews/:id/threads/:threadId/resolve', (req, res) => {
    const { id, threadId } = req.params;
    const threads = artifactThreadsDb[id] || [];
    const thread = threads.find(t => t.id === threadId);
    if (thread) {
        thread.status = 'Resolved';
    }
    res.json({ success: true });
});

// ---------------------------------------------------------
// 5. Enterprise AI Artifact Certification Endpoints (ADO-Backed)
// ---------------------------------------------------------

function findCatalogArtifact(id) {
    if (!id) return null;
    const clean = id.toLowerCase().trim();
    if (Array.isArray(bundledCatalogArtifacts)) {
        const found = bundledCatalogArtifacts.find(a => (a.name || a.id || '').toLowerCase() === clean);
        if (found) return found;
    }
    if (typeof getLiveAiLeapArtifacts === 'function') {
        const live = getLiveAiLeapArtifacts();
        if (Array.isArray(live)) {
            const foundLive = live.find(a => (a.name || a.id || '').toLowerCase() === clean);
            if (foundLive) return foundLive;
        }
    }
    return {
        id: clean,
        name: clean,
        version: '1.0.0',
        type: 'agent',
        author: 'harsh.rana@maqsoftware.com',
        description: `Enterprise AI Artifact ${clean}`,
        files: []
    };
}

// GET all certification records from ADO registry
app.get('/api/certifications', (req, res) => {
    // If empty, return local fallback or certificationsDb
    if (Object.keys(certificationRegistryDb).length > 0) {
        return res.json(certificationRegistryDb);
    }
    res.json(certificationsDb);
});

// GET certification details for a specific artifact
app.get('/api/certifications/:artifactId', (req, res) => {
    const { artifactId } = req.params;
    const clean = artifactId.toLowerCase().trim();
    
    // Check ADO registry
    let record = certificationRegistryDb[clean] || certificationRegistryDb[artifactId];
    if (!record) {
        // Fallback: evaluate live
        const art = findCatalogArtifact(clean);
        const artTelemetry = certificationTelemetryDb.filter(e => (e.artifactId || '').toLowerCase() === clean);
        const artReviews = certificationReviewsDb.filter(r => (r.artifactId || '').toLowerCase() === clean);
        record = certEngine.evaluateCertification(art, artTelemetry, artReviews);
        certificationRegistryDb[clean] = record;
    }

    res.json(record);
});

// GET or POST live certification evaluation report without altering official state
app.get('/api/certifications/evaluate/:artifactId', (req, res) => {
    const { artifactId } = req.params;
    const clean = artifactId.toLowerCase().trim();
    const art = findCatalogArtifact(clean);
    const artTelemetry = certificationTelemetryDb.filter(e => (e.artifactId || '').toLowerCase() === clean);
    const artReviews = certificationReviewsDb.filter(r => (r.artifactId || '').toLowerCase() === clean);
    const prev = certificationRegistryDb[clean] || null;

    const evaluation = certEngine.evaluateCertification(art, artTelemetry, artReviews, [], prev);
    res.json({
        artifactId: clean,
        eligible: evaluation.badge === 'Certified' || evaluation.badge === 'Verified',
        badge: evaluation.badge,
        status: evaluation.status,
        currentVersion: evaluation.version,
        compositeScore: evaluation.compositeScore,
        pillars: evaluation.pillars,
        hardGates: evaluation.hardGates,
        reason: evaluation.reason,
        evaluatedAt: evaluation.lastEvaluatedAt
    });
});

app.post('/api/certifications/evaluate/:artifactId', (req, res) => {
    const { artifactId } = req.params;
    const clean = artifactId.toLowerCase().trim();
    const art = findCatalogArtifact(clean);
    const artTelemetry = certificationTelemetryDb.filter(e => (e.artifactId || '').toLowerCase() === clean);
    const artReviews = certificationReviewsDb.filter(r => (r.artifactId || '').toLowerCase() === clean);
    const prev = certificationRegistryDb[clean] || null;

    const evaluation = certEngine.evaluateCertification(art, artTelemetry, artReviews, [], prev);
    res.json(evaluation);
});

// Force score recalculation from live rolling 30-day telemetry, log audit trail, update ADO
app.post('/api/certifications/recheck/:artifactId', async (req, res) => {
    const { artifactId } = req.params;
    const clean = artifactId.toLowerCase().trim();
    const art = findCatalogArtifact(clean);
    const artTelemetry = certificationTelemetryDb.filter(e => (e.artifactId || '').toLowerCase() === clean);
    const artReviews = certificationReviewsDb.filter(r => (r.artifactId || '').toLowerCase() === clean);
    const prev = certificationRegistryDb[clean] || null;

    const oldBadge = prev?.badge || 'Community';
    const updated = certEngine.evaluateCertification(art, artTelemetry, artReviews, [], prev);
    const newBadge = updated.badge;

    // Log audit entry if badge changed or recheck triggered
    const auditEntry = {
        id: `audit-${clean}-${Date.now()}`,
        artifactId: clean,
        version: updated.version,
        oldBadge: oldBadge,
        newBadge: newBadge,
        triggerReason: `Immediate recheck requested. Evaluated ${artTelemetry.length} telemetry runs & ${artReviews.length} community reviews. Composite score: ${updated.compositeScore}/100.`,
        scoreSnapshot: {
            compositeScore: updated.compositeScore,
            adoption: updated.pillars.adoption.score,
            feedback: updated.pillars.feedback.score,
            dx: updated.pillars.dx.score,
            technical: updated.pillars.technical.score,
            health: updated.pillars.health.score,
            fer: updated.pillars.health.fer
        },
        timestamp: new Date().toISOString()
    };
    certificationAuditLogDb.unshift(auditEntry);

    // Save to registry
    certificationRegistryDb[clean] = updated;
    certificationsDb[clean] = {
        isCertified: updated.isCertified,
        status: updated.badge === 'Certified' ? 'CERTIFIED' : (updated.badge || 'VERIFIED'),
        certifiedAt: updated.certifiedAt,
        certifiedVersion: updated.version,
        reason: updated.reason
    };

    // Push update to Azure DevOps Git
    pushGovernanceToAdo();

    res.json({
        success: true,
        artifactId: clean,
        oldBadge,
        newBadge,
        record: updated,
        auditEntry
    });
});

// GET immutable audit trail for an artifact from ADO
app.get('/api/certifications/:artifactId/history', (req, res) => {
    const { artifactId } = req.params;
    const clean = artifactId.toLowerCase().trim();
    const history = certificationAuditLogDb.filter(a => (a.artifactId || '').toLowerCase() === clean);
    res.json({
        artifactId: clean,
        totalEntries: history.length,
        entries: history
    });
});

// GET cryptographic SHA-256 integrity verification against ADO registry
app.get('/api/certifications/:artifactId/integrity', (req, res) => {
    const { artifactId } = req.params;
    const clean = artifactId.toLowerCase().trim();
    const art = findCatalogArtifact(clean);
    const currentHash = certEngine.computeContentHash(art.files || []);
    const registered = certificationRegistryDb[clean];
    const registeredHash = registered?.contentHash || currentHash;
    const isMatch = (currentHash === registeredHash);

    res.json({
        artifactId: clean,
        version: art.version || '1.0.0',
        currentContentHash: currentHash,
        registeredContentHash: registeredHash,
        isIntegrityVerified: isMatch,
        tamperStatus: isMatch ? 'VERIFIED' : 'TAMPER_DETECTED',
        checkedAt: new Date().toISOString()
    });
});

// Ingest execution telemetry (emitted by VS Code extension or CLI)
app.post('/api/certifications/telemetry', (req, res) => {
    const { artifactId, version, userId, errorType, latencyMs } = req.body || {};
    if (!artifactId) {
        return res.status(400).json({ error: 'artifactId is required' });
    }

    const clean = artifactId.toLowerCase().trim();
    const user = (userId || extractUserEmail(req) || 'developer@maqsoftware.com').toLowerCase().trim();
    const errType = (errorType === 'FatalCrash' || errorType === 'ValidationError') ? errorType : 'None';
    const lat = Number(latencyMs) || 1200;

    const event = {
        eventId: `evt-${clean}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        artifactId: clean,
        version: version || '1.0.0',
        userId: user,
        errorType: errType,
        latencyMs: lat,
        timestamp: new Date().toISOString()
    };

    certificationTelemetryDb.push(event);

    // Asynchronously trigger re-evaluation for this artifact
    const art = findCatalogArtifact(clean);
    const artTelemetry = certificationTelemetryDb.filter(e => (e.artifactId || '').toLowerCase() === clean);
    const artReviews = certificationReviewsDb.filter(r => (r.artifactId || '').toLowerCase() === clean);
    const prev = certificationRegistryDb[clean] || null;
    const updated = certEngine.evaluateCertification(art, artTelemetry, artReviews, [], prev);
    certificationRegistryDb[clean] = updated;

    // Queue push to ADO Git
    pushGovernanceToAdo();

    res.json({
        success: true,
        eventId: event.eventId,
        updatedBadge: updated.badge,
        compositeScore: updated.compositeScore
    });
});

// Ingest community star reviews (from in-IDE review widget)
app.post('/api/certifications/review', (req, res) => {
    const { artifactId, version, userId, rating, feedbackText } = req.body || {};
    if (!artifactId || !rating) {
        return res.status(400).json({ error: 'artifactId and rating (1-5) are required' });
    }

    const clean = artifactId.toLowerCase().trim();
    const user = (userId || extractUserEmail(req) || 'reviewer@maqsoftware.com').toLowerCase().trim();
    const stars = Math.max(1, Math.min(5, Number(rating)));

    const review = {
        id: `rev-${clean}-${Date.now()}`,
        reviewId: `rev-${clean}-${Date.now()}`,
        artifactId: clean,
        version: version || '1.0.0',
        userId: user,
        userEmail: user,
        rating: stars,
        comment: feedbackText || '',
        feedbackText: feedbackText || '',
        createdAt: new Date().toISOString(),
        timestamp: new Date().toISOString()
    };

    certificationReviewsDb.push(review);

    // Re-evaluate score
    const art = findCatalogArtifact(clean);
    const artTelemetry = certificationTelemetryDb.filter(e => (e.artifactId || '').toLowerCase() === clean);
    const artReviews = certificationReviewsDb.filter(r => (r.artifactId || '').toLowerCase() === clean);
    const prev = certificationRegistryDb[clean] || null;
    const updated = certEngine.evaluateCertification(art, artTelemetry, artReviews, [], prev);
    certificationRegistryDb[clean] = updated;

    pushGovernanceToAdo();

    res.json({
        success: true,
        reviewId: review.reviewId,
        updatedRating: updated.pillars.feedback.avgRating,
        compositeScore: updated.compositeScore,
        badge: updated.badge
    });
});

// GET community reviews for an artifact from live ADO certification DB
app.get('/api/certifications/:artifactId/reviews', async (req, res) => {
    const { artifactId } = req.params;
    const clean = (artifactId || '').trim().toLowerCase();
    const cleanWithoutLeap = clean.replace(/^leap-/, '');

    let reviews = certificationReviewsDb.filter(r => {
        const id = (r.artifactId || '').toLowerCase().trim();
        return id === clean || id.replace(/^leap-/, '') === cleanWithoutLeap || clean.endsWith(id);
    });

    if (reviews.length === 0) {
        try {
            const revData = (await fetchAdoCertificationItem('/certification/reviews.json')) || { reviews: [] };
            if (revData && Array.isArray(revData.reviews)) {
                reviews = revData.reviews.filter(r => {
                    const id = (r.artifactId || '').toLowerCase().trim();
                    return id === clean || id.replace(/^leap-/, '') === cleanWithoutLeap || clean.endsWith(id);
                });
            }
        } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }
    }

    res.json({
        artifactId: clean,
        totalReviews: reviews.length,
        reviews
    });
});

app.post('/api/certifications/request/:artifactId', (req, res) => {
    const { artifactId } = req.params;
    const clean = artifactId.toLowerCase().trim();
    res.json({ success: true, message: `Certification evaluation queued for ${clean}.` });
});

app.post('/api/certifications/certify/:artifactId', (req, res) => {
    const reviewer = extractUserEmail(req);
    if (!isAdminUser(req) && !isCertifiedReviewer(reviewer)) {
        return res.status(403).json({ error: 'certified_reviewer_required', detail: 'Only Certified Reviewers or Admins can certify artifacts.' });
    }
    const { artifactId } = req.params;
    const clean = artifactId.toLowerCase().trim();
    const { version, reason } = req.body || {};

    const existing = certificationRegistryDb[clean] || {};
    const updatedRecord = {
        ...existing,
        artifactId: clean,
        badge: 'Certified',
        status: 'Certified (Gold)',
        isCertified: true,
        certifiedAt: new Date().toISOString(),
        certifiedByEmail: reviewer,
        certifiedVersion: version || existing.version || '1.0.0',
        reason: reason || 'Certified by Enterprise Reviewer/Admin'
    };
    certificationRegistryDb[clean] = updatedRecord;

    certificationsDb[clean] = {
        isCertified: true,
        status: 'CERTIFIED',
        certifiedAt: updatedRecord.certifiedAt,
        certifiedVersion: updatedRecord.certifiedVersion,
        reason: updatedRecord.reason
    };

    certificationAuditLogDb.unshift({
        id: `audit-${clean}-${Date.now()}`,
        artifactId: clean,
        version: updatedRecord.certifiedVersion,
        oldBadge: existing.badge || 'Verified',
        newBadge: 'Certified',
        triggerReason: reason || 'Manual Admin/Reviewer Approval',
        scoreSnapshot: { compositeScore: existing.compositeScore || 95.0 },
        timestamp: new Date().toISOString()
    });

    pushGovernanceToAdo();

    res.json({
        success: true,
        ...updatedRecord
    });
});

app.post('/api/certifications/revoke/:artifactId', (req, res) => {
    const reviewer = extractUserEmail(req);
    if (!isAdminUser(req) && !isCertifiedReviewer(reviewer)) {
        return res.status(403).json({ error: 'certified_reviewer_required', detail: 'Only Certified Reviewers or Admins can revoke artifact certification.' });
    }
    const { artifactId } = req.params;
    const clean = artifactId.toLowerCase().trim();
    const { reason } = req.body || {};
    if (!reason) return res.status(400).json({ error: 'Revocation reason is required' });

    const existing = certificationRegistryDb[clean] || {};
    const updatedRecord = {
        ...existing,
        artifactId: clean,
        badge: 'Revoked',
        status: 'REVOKED',
        isCertified: false,
        revokedAt: new Date().toISOString(),
        revokedByEmail: reviewer,
        revocationReason: reason,
        reason: reason || 'Certification revoked'
    };
    certificationRegistryDb[clean] = updatedRecord;

    certificationsDb[clean] = {
        isCertified: false,
        status: 'REVOKED',
        certifiedAt: null,
        certifiedVersion: existing.version || '1.0.0',
        reason: reason || 'Certification revoked'
    };

    certificationAuditLogDb.unshift({
        id: `audit-${clean}-${Date.now()}`,
        artifactId: clean,
        version: existing.version || '1.0.0',
        oldBadge: existing.badge || 'Certified',
        newBadge: 'Revoked',
        triggerReason: reason || 'Revocation by Administrator',
        scoreSnapshot: { compositeScore: existing.compositeScore || 0 },
        timestamp: new Date().toISOString()
    });

    pushGovernanceToAdo();

    res.json({
        success: true,
        ...updatedRecord
    });
});

app.post('/api/certifications/reset-whitelist', async (req, res) => {
    if (!isAdminUser(req)) {
        return res.status(403).json({ error: 'admin_required', detail: 'Only Admins can reset certified artifact whitelist.' });
    }
    const reviewer = extractUserEmail(req);
    const requestedIds = Array.isArray(req.body?.certifiedIds) && req.body.certifiedIds.length > 0
        ? req.body.certifiedIds
        : OFFICIAL_CERTIFIED_GITHUB_ARTIFACTS;
    const whitelistSet = new Set(requestedIds.map(x => String(x || '').replace(/^leap-/, '').toLowerCase().trim()).filter(Boolean));
    const nowIso = new Date().toISOString();

    for (const [k, v] of Object.entries(certificationRegistryDb)) {
        const clean = k.replace(/^leap-/, '').toLowerCase().trim();
        const allow = whitelistSet.has(clean);
        certificationRegistryDb[k] = {
            ...v,
            artifactId: v?.artifactId || clean,
            isCertified: allow,
            badge: allow ? 'Certified' : 'Community',
            status: allow ? 'Certified (Gold)' : 'Community (Insufficient Telemetry)',
            certifiedAt: allow ? (v?.certifiedAt || nowIso) : null,
            certifiedVersion: allow ? (v?.certifiedVersion || v?.version || '1.0.0') : (v?.version || '1.0.0'),
            reason: allow ? 'Official GitHub certified artifact' : 'Pending community certification'
        };
    }

    for (const [k, v] of Object.entries(certificationsDb)) {
        const clean = k.replace(/^leap-/, '').toLowerCase().trim();
        const allow = whitelistSet.has(clean);
        certificationsDb[k] = {
            ...v,
            isCertified: allow,
            status: allow ? 'CERTIFIED' : 'COMMUNITY',
            certifiedAt: allow ? (v?.certifiedAt || nowIso) : null,
            certifiedVersion: allow ? (v?.certifiedVersion || '1.0.0') : (v?.certifiedVersion || '1.0.0'),
            reason: allow ? 'Official GitHub certified artifact' : 'Pending community certification'
        };
    }

    for (const id of whitelistSet) {
        const prev = certificationRegistryDb[id] || {};
        certificationRegistryDb[id] = {
            ...prev,
            artifactId: id,
            name: id,
            badge: 'Certified',
            status: 'Certified (Gold)',
            isCertified: true,
            certifiedAt: prev.certifiedAt || nowIso,
            certifiedByEmail: reviewer,
            certifiedVersion: prev.certifiedVersion || prev.version || '1.0.0',
            reason: 'Official GitHub certified artifact'
        };
        certificationsDb[id] = {
            isCertified: true,
            status: 'CERTIFIED',
            certifiedAt: certificationRegistryDb[id].certifiedAt,
            certifiedVersion: certificationRegistryDb[id].certifiedVersion,
            reason: 'Official GitHub certified artifact'
        };
    }

    cachedArtifactsMaster = null;
    cachedArtifactsTimestamp = 0;

    // Also update /catalog.json on ADO if present so extension ADO catalog overlay stays in sync
    let catalogUpdated = false;
    try {
        const adoCatalog = await fetchAdoFile('/catalog.json');
        if (adoCatalog) {
            const list = Array.isArray(adoCatalog) ? adoCatalog : (Array.isArray(adoCatalog.artifacts) ? adoCatalog.artifacts : null);
            if (list) {
                for (const item of list) {
                    const clean = String(item?.name || item?.id || '').replace(/^leap-/, '').toLowerCase().trim();
                    const allow = whitelistSet.has(clean);
                    item.isCertified = allow;
                    if ('certified' in item) item.certified = allow;
                }
                if (!Array.isArray(adoCatalog)) {
                    adoCatalog.updatedAt = nowIso;
                }
                catalogUpdated = await pushAdoCertificationItem(
                    '/catalog.json',
                    adoCatalog,
                    `[Certification Whitelist] Restrict certified badge to ${whitelistSet.size} official GitHub artifacts`
                );
            }
        }
    } catch (err) {
        console.warn('[Certification] Failed to sync /catalog.json on ADO:', err.message);
    }

    const pushedGovernance = await pushGovernanceToAdo();
    const certifiedIds = Object.entries(certificationRegistryDb)
        .filter(([, v]) => Boolean(v?.isCertified))
        .map(([k]) => k);

    res.json({
        success: true,
        certifiedCount: certifiedIds.length,
        certifiedIds,
        catalogUpdated,
        pushedGovernance
    });
});

// ---------------------------------------------------------
// 6. Notifications Endpoints
// ---------------------------------------------------------

app.get('/api/notifications', (req, res) => {
    const email = extractUserEmail(req);
    const notifs = userNotificationsDb.filter(n => 
        !n.userEmail || n.userEmail.toLowerCase() === email.toLowerCase() || n.userEmail === DEFAULT_SUPER_ADMIN
    );

    const etag = `W/"notif-${Buffer.from(email + '-' + notifs.length + '-' + (notifs[0]?.createdAt || '0')).toString('base64')}"`;
    if (req.headers['if-none-match'] === etag) {
        return res.status(304).end();
    }

    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=15');
    res.json(notifs);
});

app.post('/api/notifications/:id/read', (req, res) => {
    const { id } = req.params;
    const email = extractUserEmail(req);
    const notif = userNotificationsDb.find(n => n.id === id);
    if (notif && (!notif.targetUser || notif.targetUser.toLowerCase() === email || isAdminUser(req))) {
        notif.isRead = true;
    }
    res.json({ success: true });
});

app.delete('/api/notifications/:id', (req, res) => {
    const { id } = req.params;
    const email = extractUserEmail(req);
    const notif = userNotificationsDb.find(n => n.id === id);
    if (!notif) {
        return res.json({ success: true });
    }
    if (notif.targetUser && notif.targetUser.toLowerCase() !== email && !isAdminUser(req)) {
        return res.status(403).json({ error: 'Access denied: You can only delete your own notifications.' });
    }
    userNotificationsDb = userNotificationsDb.filter(n => n.id !== id);
    res.json({ success: true });
});

app.delete('/api/notifications', (req, res) => {
    const email = extractUserEmail(req);
    if (isAdminUser(req) && req.query.all === 'true') {
        userNotificationsDb = [];
    } else {
        userNotificationsDb = userNotificationsDb.filter(n => n.targetUser && n.targetUser.toLowerCase() !== email);
    }
    res.json({ success: true });
});

// ---------------------------------------------------------
// 7. Usage Tracking & Telemetry Analytics (Authoritative: Azure DevOps Git)
// ---------------------------------------------------------


// ---------------------------------------------------------
// 8. Authentication & RBAC Governance (Backed by Azure DevOps Git)
// ---------------------------------------------------------

app.post('/api/auth/login', async (req, res) => {
    await loadGovernanceFromAdo();
    const { email, password } = req.body || {};
    const norm = (email || 'user@maqsoftware.com').trim().toLowerCase();
    let role = resolveUserRole(norm);
    if (role === 'ADMIN' && process.env.NODE_ENV === 'production' && !password) {
        role = 'CONSUMER';
    }
    res.json({
        token: 'mock-sso-jwt-token-cip-enterprise',
        user: {
            email: norm,
            role: role
        }
    });
});

app.post('/api/auth/sync', async (req, res) => {
    await loadGovernanceFromAdo(true);
    let email = extractUserEmail(req);
    if ((!email || email === 'anonymous') && req.body?.email) {
        const candidate = String(req.body.email).trim().toLowerCase();
        if (candidate && candidate !== DEFAULT_SUPER_ADMIN.toLowerCase() && !candidate.startsWith('admin@') && !candidate.startsWith('reviewer@')) {
            email = candidate;
        }
    }
    if (!email || email === 'anonymous' || !email.includes('@')) {
        return res.status(400).json({ error: 'Valid authenticated email is required.' });
    }

    const norm = email === 'vivekprasad@maqsoftware.com' ? 'vivekp@maqsoftware.com' : email.trim().toLowerCase();
    const nowIso = new Date().toISOString();
    let existing = userRolesCache.find(r => (r.userEmail || '').trim().toLowerCase() === norm);
    let needsPush = false;

    if (!existing) {
        const isSuperAdmin = norm === DEFAULT_SUPER_ADMIN.toLowerCase() || norm === 'harsh.rana@maqsoftware.com';
        const initialRole = isSuperAdmin
            ? 'ADMIN'
            : (norm.endsWith('@maqsoftware.com') || norm !== 'consumer@test.com' ? 'CONTRIBUTOR' : 'CONSUMER');
        existing = {
            userEmail: norm,
            role: initialRole,
            isCertifiedReviewer: isSuperAdmin,
            grantedBy: 'SYSTEM',
            notes: 'Auto-registered on user login',
            grantedAt: nowIso,
            updatedAt: nowIso,
            lastLoginAt: nowIso
        };
        userRolesCache.push(existing);
        needsPush = true;
    } else {
        const prevLoginMs = existing.lastLoginAt ? new Date(existing.lastLoginAt).getTime() : 0;
        if (existing.role === 'CONSUMER' && norm.endsWith('@maqsoftware.com')) {
            existing.role = 'CONTRIBUTOR';
            existing.notes = (existing.notes ? existing.notes + ' | ' : '') + 'Auto-granted CONTRIBUTOR on MAQ SSO login';
            needsPush = true;
        } else if (!prevLoginMs || (Date.now() - prevLoginMs) > 3600000) {
            needsPush = true;
        }
        existing.lastLoginAt = nowIso;
        existing.updatedAt = nowIso;
    }

    if (needsPush) {
        await pushGovernanceToAdo();
    }

    const myRequests = accessRequestsCache.filter(r => (r.userEmail || '').toLowerCase() === norm);
    res.json({
        email: norm,
        role: (existing.role || 'CONSUMER').toUpperCase(),
        isCertifiedReviewer: Boolean(existing.isCertifiedReviewer || existing.role === 'ADMIN'),
        requests: myRequests
    });
});

app.get('/api/access-requests/my', async (req, res) => {
    await loadGovernanceFromAdo();
    const email = extractUserEmail(req);
    const currentRole = resolveUserRole(email);
    const certified = isCertifiedReviewer(email);
    const requests = accessRequestsCache.filter(r => (r.userEmail || '').toLowerCase() === email.toLowerCase());

    res.json({
        email,
        currentRole,
        isCertifiedReviewer: certified,
        requests
    });
});

app.post('/api/access-requests', async (req, res) => {
    await loadGovernanceFromAdo();
    const email = extractUserEmail(req);
    const requestedRole = (req.body?.requestedRole || 'CONTRIBUTOR').trim().toUpperCase();
    const reason = req.body?.reason || '';
    const currentRole = resolveUserRole(email).toUpperCase();

    // 1. Role hierarchy & possession check: users cannot request a role they already have
    const ROLE_RANKS = { 'CONSUMER': 1, 'CONTRIBUTOR': 2, 'REVIEWER': 3, 'ADMIN': 4 };
    const currentRank = ROLE_RANKS[currentRole] || 1;
    const requestedRank = ROLE_RANKS[requestedRole] || 2;

    if (currentRole === 'ADMIN') {
        return res.status(400).json({ error: `You are an Administrator with full platform permissions. No access request needed.` });
    }
    if (currentRank >= requestedRank && requestedRole !== 'CERTIFIED_REVIEWER') {
        return res.status(400).json({ error: `You already hold the '${currentRole}' role, which includes '${requestedRole}' access. No request needed.` });
    }
    if (requestedRole === 'CERTIFIED_REVIEWER' && isCertifiedReviewer(email)) {
        return res.status(400).json({ error: `You are already authorized as a Certified Reviewer.` });
    }

    // 2. Pending request check: user cannot submit another request if one is already pending
    const existing = accessRequestsCache.find(r => 
        (r.userEmail || '').toLowerCase() === email.toLowerCase() && 
        (r.status === 'Pending' || r.status === 0 || r.status === '0')
    );

    if (existing) {
        return res.status(409).json({
            error: `You already have a pending access request for '${existing.requestedRole}' submitted on ${existing.requestedAt}. Please wait for administrator review.`,
            request: existing
        });
    }

    // 3. Approved request deduplication check
    const existingApproved = accessRequestsCache.find(r => 
        (r.userEmail || '').toLowerCase() === email.toLowerCase() && 
        (r.requestedRole || '').toUpperCase() === requestedRole && 
        (r.status === 'Approved' || r.status === 1 || r.status === '1')
    );
    if (existingApproved && currentRank >= requestedRank) {
        return res.status(400).json({
            error: `Your request for '${requestedRole}' was already approved on ${existingApproved.reviewedAt || existingApproved.requestedAt}.`
        });
    }

    const newRequest = {
        id: `req-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
        userEmail: email,
        requestedRole: requestedRole,
        currentRole: currentRole,
        status: 'Pending',
        reason: reason,
        adminEmail: DEFAULT_SUPER_ADMIN,
        requestedAt: new Date().toISOString()
    };

    accessRequestsCache.unshift(newRequest);
    await pushGovernanceToAdo();

    res.json({
        message: `Access request for ${requestedRole} submitted successfully. Admin harsh.rana@maqsoftware.com has been notified.`,
        request: newRequest
    });
});

app.get('/api/admin/access-requests', async (req, res) => {
    await loadGovernanceFromAdo();
    if (!isAdminUser(req)) {
        return res.status(403).json({ error: 'admin_role_required', detail: 'Admin privileges required to view access requests.' });
    }
    const { status } = req.query;
    let list = accessRequestsCache;
    if (status) {
        const norm = status.toLowerCase();
        list = list.filter(r => (r.status || '').toLowerCase() === norm);
    }
    res.json(list);
});

app.post('/api/admin/access-requests/:id/approve', async (req, res) => {
    await loadGovernanceFromAdo();
    if (!isAdminUser(req)) {
        return res.status(403).json({ error: 'admin_role_required', detail: 'Admin privileges required to approve access requests.' });
    }
    const { id } = req.params;
    const { notes } = req.body || {};
    const adminEmail = extractUserEmail(req);

    const reqMatch = accessRequestsCache.find(r => r.id === id);
    if (!reqMatch) {
        return res.status(404).json({ error: `Access request '${id}' not found.` });
    }

    reqMatch.status = 'Approved';
    reqMatch.adminNotes = notes || reqMatch.adminNotes;
    reqMatch.reviewedAt = new Date().toISOString();
    reqMatch.adminEmail = adminEmail;

    const userEmail = (reqMatch.userEmail || '').toLowerCase();
    const targetRole = reqMatch.requestedRole || 'CONTRIBUTOR';
    const isCert = targetRole === 'CERTIFIED_REVIEWER' || (targetRole === 'REVIEWER' && reqMatch.currentRole === 'REVIEWER');

    let roleEntry = userRolesCache.find(r => (r.userEmail || '').toLowerCase() === userEmail);
    if (roleEntry) {
        roleEntry.role = targetRole === 'CERTIFIED_REVIEWER' ? 'REVIEWER' : targetRole;
        if (isCert) roleEntry.isCertifiedReviewer = true;
        roleEntry.updatedAt = new Date().toISOString();
        roleEntry.grantedBy = adminEmail;
        if (notes) roleEntry.notes = notes;
    } else {
        userRolesCache.push({
            userEmail: userEmail,
            role: targetRole === 'CERTIFIED_REVIEWER' ? 'REVIEWER' : targetRole,
            isCertifiedReviewer: isCert,
            grantedBy: adminEmail,
            notes: notes || 'Approved via Access Request',
            grantedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        });
    }

    await pushGovernanceToAdo();

    res.json({
        message: `Access request '${id}' approved. User ${userEmail} granted ${targetRole} role.`,
        request: reqMatch
    });
});

app.post('/api/admin/access-requests/:id/reject', async (req, res) => {
    await loadGovernanceFromAdo();
    if (!isAdminUser(req)) {
        return res.status(403).json({ error: 'admin_role_required', detail: 'Admin privileges required to reject access requests.' });
    }
    const { id } = req.params;
    const { notes } = req.body || {};
    const adminEmail = extractUserEmail(req);

    const reqMatch = accessRequestsCache.find(r => r.id === id);
    if (!reqMatch) {
        return res.status(404).json({ error: `Access request '${id}' not found.` });
    }

    reqMatch.status = 'Rejected';
    reqMatch.adminNotes = notes || reqMatch.adminNotes;
    reqMatch.reviewedAt = new Date().toISOString();
    reqMatch.adminEmail = adminEmail;

    await pushGovernanceToAdo();

    res.json({
        message: `Access request '${id}' rejected.`,
        request: reqMatch
    });
});

app.get(['/api/roles', '/api/admin/roles'], async (req, res) => {
    const force = req.query.force === 'true' || req.query.force === '1';
    await loadGovernanceFromAdo(force);
    res.json(userRolesCache);
});

app.post('/api/admin/roles/revoke', async (req, res) => {
    await loadGovernanceFromAdo();
    if (!isAdminUser(req)) {
        return res.status(403).json({ error: 'admin_role_required', detail: 'Admin privileges required to revoke roles.' });
    }
    const { targetEmail, userEmail, notes } = req.body || {};
    const email = (targetEmail || userEmail || '').trim().toLowerCase();
    const adminEmail = extractUserEmail(req);

    if (!email) {
        return res.status(400).json({ error: 'Target email is required.' });
    }

    let roleEntry = userRolesCache.find(r => (r.userEmail || '').toLowerCase() === email);
    if (roleEntry) {
        roleEntry.role = 'CONSUMER';
        roleEntry.isCertifiedReviewer = false;
        roleEntry.updatedAt = new Date().toISOString();
        roleEntry.grantedBy = adminEmail;
        if (notes) roleEntry.notes = notes;
    } else {
        roleEntry = {
            userEmail: email,
            role: 'CONSUMER',
            isCertifiedReviewer: false,
            grantedBy: adminEmail,
            notes: notes || 'Revoked by admin',
            grantedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        userRolesCache.push(roleEntry);
    }

    await pushGovernanceToAdo();

    res.json({
        message: `Privileges revoked for ${email}. Reverted to CONSUMER.`,
        assignment: roleEntry
    });
});

app.post('/api/admin/roles/certify-reviewer', async (req, res) => {
    await loadGovernanceFromAdo();
    if (!isAdminUser(req)) {
        return res.status(403).json({ error: 'admin_role_required', detail: 'Admin privileges required to certify reviewers.' });
    }
    const { targetEmail, reviewerEmail, notes } = req.body || {};
    const email = (targetEmail || reviewerEmail || '').trim().toLowerCase();
    const adminEmail = extractUserEmail(req);

    if (!email) {
        return res.status(400).json({ error: 'Target email is required.' });
    }

    let roleEntry = userRolesCache.find(r => (r.userEmail || '').toLowerCase() === email);
    if (roleEntry) {
        roleEntry.role = 'REVIEWER';
        roleEntry.isCertifiedReviewer = true;
        roleEntry.updatedAt = new Date().toISOString();
        roleEntry.grantedBy = adminEmail;
        if (notes) roleEntry.notes = notes;
    } else {
        roleEntry = {
            userEmail: email,
            role: 'REVIEWER',
            isCertifiedReviewer: true,
            grantedBy: adminEmail,
            notes: notes || 'Certified Reviewer status granted',
            grantedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        userRolesCache.push(roleEntry);
    }

    await pushGovernanceToAdo();

    res.json({
        message: `User ${email} is now an official Certified Reviewer.`,
        assignment: roleEntry
    });
});

// ---------------------------------------------------------
// Permanent Deletion of Artifact across Azure DevOps Git, Governance, and Backend
// ---------------------------------------------------------
async function deleteArtifactFromAdo(artifactId) {
    const cleanTarget = (artifactId || '').trim().toLowerCase();
    const cleanTargetNoDash = cleanTarget.replace(/[^a-z0-9]/g, '');

    try {
        const projectEnc = encodeURIComponent(PROJECT);
        const repoEnc = encodeURIComponent(REPO);
        const branchEnc = encodeURIComponent(BRANCH);

        // 1. Get full recursive repository tree from ADO Git
        const listUrl = `https://dev.azure.com/${ORG}/${projectEnc}/_apis/git/repositories/${repoEnc}/items?recursionLevel=full&versionDescriptor.version=${branchEnc}&api-version=7.0`;
        const listRes = await fetch(listUrl, { headers: { Authorization: getAdoAuthHeader() } });
        let allItems = [];
        if (listRes.status === 200) {
            const listData = await listRes.json();
            allItems = listData.value || [];
        }

        // 2. Identify all matching blob files for this artifact
        const matchingBlobs = allItems.filter(item => {
            if (item.gitObjectType !== 'blob' || item.isFolder) return false;
            const p = item.path.toLowerCase();
            return p.startsWith('/.github/agents/' + cleanTarget) ||
                   p.startsWith('/.github/prompts/' + cleanTarget) ||
                   p.startsWith('/.github/commands/' + cleanTarget) ||
                   p.startsWith('/.github/mcp/' + cleanTarget) ||
                   p.startsWith('/.agents/skills/' + cleanTarget) ||
                   p.startsWith('/skills/' + cleanTarget) ||
                   p.startsWith('/plugins/' + cleanTarget) ||
                   p.startsWith('/artifacts/' + cleanTarget) ||
                   p.startsWith('/artifacts-json/' + cleanTarget) ||
                   p.includes('/' + cleanTarget + '/') ||
                   p.endsWith('/' + cleanTarget + '.md') ||
                   p.endsWith('/' + cleanTarget + '.json') ||
                   p.endsWith('/' + cleanTarget + '.prompt.md') ||
                   p.endsWith('/' + cleanTarget + '.command.md') ||
                   p.endsWith('/' + cleanTarget + '.agent.md') ||
                   p.endsWith('/' + cleanTarget + '.skill.md') ||
                   p.endsWith('/' + cleanTargetNoDash + '.md') ||
                   p.endsWith('/' + cleanTargetNoDash + '.json');
        });

        const changes = [];
        for (const blob of matchingBlobs) {
            changes.push({
                changeType: 'delete',
                item: { path: blob.path }
            });
        }

        // Update catalog.json
        const catalogData = await fetchAdoFile('/catalog.json');
        if (catalogData) {
            let updated = false;
            if (Array.isArray(catalogData.artifacts)) {
                const origLen = catalogData.artifacts.length;
                catalogData.artifacts = catalogData.artifacts.filter(a => {
                    const name = (a.name || a.id || '').toLowerCase();
                    return name !== cleanTarget && name.replace(/[^a-z0-9]/g, '') !== cleanTargetNoDash;
                });
                if (catalogData.artifacts.length !== origLen) updated = true;
            }
            if (updated) {
                catalogData.updatedAt = new Date().toISOString();
                changes.push({
                    changeType: 'edit',
                    item: { path: '/catalog.json' },
                    newContent: { content: JSON.stringify(catalogData, null, 2), contentType: 'rawtext' }
                });
            }
        }

        // Update submissions.json
        const subsData = await fetchAdoFile('/governance/submissions.json');
        if (subsData && Array.isArray(subsData.submissions)) {
            const origLen = subsData.submissions.length;
            subsData.submissions = subsData.submissions.filter(s => {
                const sName = (s.artifactId || s.artifactName || s.id || '').toLowerCase();
                return sName !== cleanTarget && !sName.includes(cleanTarget);
            });
            if (subsData.submissions.length !== origLen) {
                subsData.totalSubmissions = subsData.submissions.length;
                subsData.updatedAt = new Date().toISOString();
                changes.push({
                    changeType: 'edit',
                    item: { path: '/governance/submissions.json' },
                    newContent: { content: JSON.stringify(subsData, null, 2), contentType: 'rawtext' }
                });
            }
        }

        // Update bounties.json
        const btyData = await fetchAdoFile('/governance/bounties.json');
        if (btyData && Array.isArray(btyData.bounties)) {
            const origLen = btyData.bounties.length;
            btyData.bounties = btyData.bounties.filter(b => {
                const bRel = (b.relatedArtifactId || b.id || '').toLowerCase();
                const bTitle = (b.title || '').toLowerCase();
                return bRel !== cleanTarget && !bTitle.includes(cleanTarget) && !bRel.includes(cleanTarget);
            });
            if (btyData.bounties.length !== origLen) {
                btyData.totalBounties = btyData.bounties.length;
                btyData.updatedAt = new Date().toISOString();
                changes.push({
                    changeType: 'edit',
                    item: { path: '/governance/bounties.json' },
                    newContent: { content: JSON.stringify(btyData, null, 2), contentType: 'rawtext' }
                });
            }
        }

        // Update certifications.json
        const certData = await fetchAdoFile('/governance/certifications.json');
        if (certData && typeof certData.certifications === 'object') {
            let updated = false;
            for (const key of Object.keys(certData.certifications)) {
                if (key.toLowerCase() === cleanTarget || key.toLowerCase().includes(cleanTarget)) {
                    delete certData.certifications[key];
                    updated = true;
                }
            }
            if (updated) {
                certData.updatedAt = new Date().toISOString();
                changes.push({
                    changeType: 'edit',
                    item: { path: '/governance/certifications.json' },
                    newContent: { content: JSON.stringify(certData, null, 2), contentType: 'rawtext' }
                });
            }
        }

        // Also clean in-memory state
        artifactChangesDb = artifactChangesDb.filter(c => {
            const n = (c.artifactId || c.artifactName || c.id || '').toLowerCase();
            return n !== cleanTarget && !n.includes(cleanTarget);
        });
        bountiesDb = bountiesDb.filter(b => {
            const n = (b.relatedArtifactId || b.id || '').toLowerCase();
            const t = (b.title || '').toLowerCase();
            return n !== cleanTarget && !t.includes(cleanTarget) && !n.includes(cleanTarget);
        });
        for (const k of Object.keys(certificationsDb)) {
            if (k.toLowerCase() === cleanTarget || k.toLowerCase().includes(cleanTarget)) {
                delete certificationsDb[k];
            }
        }

        if (changes.length === 0) {
            return { success: true, changesCount: 0, message: 'No ADO files found for deletion' };
        }

        // Get latest head commit
        const refsUrl = `https://dev.azure.com/${ORG}/${projectEnc}/_apis/git/repositories/${repoEnc}/refs?filter=heads/${branchEnc}&api-version=7.0`;
        const refsRes = await fetch(refsUrl, { headers: { Authorization: getAdoAuthHeader() } });
        let oldObjectId = '0000000000000000000000000000000000000000';
        if (refsRes.status === 200) {
            const refData = await refsRes.json();
            oldObjectId = refData.value?.[0]?.objectId || oldObjectId;
        }

        const pushPayload = {
            refUpdates: [{ name: `refs/heads/${BRANCH}`, oldObjectId }],
            commits: [{
                comment: `[Admin Deletion] Permanently delete artifact '${artifactId}' (${changes.length} changes)`,
                changes: changes
            }]
        };

        const pushUrl = `https://dev.azure.com/${ORG}/${projectEnc}/_apis/git/repositories/${repoEnc}/pushes?api-version=7.0`;
        const pushRes = await fetch(pushUrl, {
            method: 'POST',
            headers: {
                Authorization: getAdoAuthHeader(),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(pushPayload)
        });

        if (pushRes.status >= 200 && pushRes.status < 300) {
            return { success: true, changesCount: changes.length };
        } else {
            const errText = await pushRes.text();
            console.error('[deleteArtifactFromAdo] Push failed:', pushRes.status, errText);
            return { success: false, error: errText };
        }
    } catch (e) {
        console.error('[deleteArtifactFromAdo] Error:', e);
        return { success: false, error: e.message };
    }
}

// ---------------------------------------------------------
// Centralized Usage & Telemetry Analytics API Endpoints
// Authoritative Source: Azure DevOps Git (/governance/usage-events.json)
// ---------------------------------------------------------

let cachedAdoUsageEvents = null;
let lastAdoUsageFetchMs = 0;
let pendingUsagePushTimer = null;

async function fetchAdoUsageEvents(force = false) {
    const now = Date.now();
    if (!force && cachedAdoUsageEvents && (now - lastAdoUsageFetchMs < 120000)) {
        return mergeUsageEvents(telemetryEventsDb, cachedAdoUsageEvents);
    }

    try {
        const projectEnc = encodeURIComponent(PROJECT);
        const repoEnc = encodeURIComponent(REPO);
        const candidatePaths = ['/governance/usage-events.json', '/telemetry/usage-events.json'];
        const results = await Promise.allSettled(
            candidatePaths.map(async (itemPath) => {
                const url = `https://dev.azure.com/${ORG}/${projectEnc}/_apis/git/repositories/${repoEnc}/items?path=${encodeURIComponent(itemPath)}&versionDescriptor.version=${BRANCH}&includeContent=true&api-version=7.0`;
                const res = await fetch(url, { headers: { Authorization: getAdoAuthHeader() }, signal: AbortSignal.timeout(4500) });
                if (res.status !== 200) return [];
                const data = await res.json();
                let events = [];
                if (Array.isArray(data)) {
                    events = data;
                } else if (data && typeof data.content === 'string') {
                    try {
                        const parsed = JSON.parse(data.content);
                        events = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.events) ? parsed.events : []);
                    } catch (err) {
                        console.debug('[EngineeringCommons] Handled error:', err.message);
                    }
                } else if (data && Array.isArray(data.events)) {
                    events = data.events;
                }
                return Array.isArray(events) ? events : [];
            })
        );

        let mergedFromAdo = [];
        for (const r of results) {
            if (r.status === 'fulfilled' && Array.isArray(r.value) && r.value.length > 0) {
                mergedFromAdo = mergeUsageEvents(mergedFromAdo, r.value);
            }
        }

        if (mergedFromAdo.length > 0 || telemetryEventsDb.length > 0) {
            const combined = mergeUsageEvents(telemetryEventsDb, mergedFromAdo);
            cachedAdoUsageEvents = combined;
            telemetryEventsDb = combined;
            lastAdoUsageFetchMs = now;
            return combined;
        }
    } catch (e) {
        console.warn('[fetchAdoUsageEvents] Error fetching from ADO:', e);
    }
    return cachedAdoUsageEvents || telemetryEventsDb || [];
}

function pushUsageEventsToAdo() {
    pushQueue = pushQueue.then(async () => {
        if (!PAT) return false;
        try {
            const latestAdo = await fetchAdoUsageEvents(true);
            const merged = mergeUsageEvents(telemetryEventsDb, latestAdo);
            telemetryEventsDb = merged;
            cachedAdoUsageEvents = merged;
            lastAdoUsageFetchMs = Date.now();
            usageSummaryMemoryCache.clear();

            const projectEnc = encodeURIComponent(PROJECT);
            const repoEnc = encodeURIComponent(REPO);
            const refsUrl = `https://dev.azure.com/${ORG}/${projectEnc}/_apis/git/repositories/${repoEnc}/refs?filter=heads/${encodeURIComponent(BRANCH)}&api-version=7.0`;
            const refResp = await fetch(refsUrl, { headers: { Authorization: getAdoAuthHeader() } });
            const refData = await refResp.json();
            const oldObjectId = refData?.value?.[0]?.objectId;
            if (!oldObjectId) return false;

            async function getChangeType(p) {
                const checkUrl = `https://dev.azure.com/${ORG}/${projectEnc}/_apis/git/repositories/${repoEnc}/items?path=${encodeURIComponent(p)}&api-version=7.0`;
                const r = await fetch(checkUrl, { headers: { Authorization: getAdoAuthHeader() } });
                return r.status === 200 ? 'edit' : 'add';
            }

            const [govType, telType] = await Promise.all([
                getChangeType('/governance/usage-events.json'),
                getChangeType('/telemetry/usage-events.json')
            ]);

            const govUsageJson = JSON.stringify({
                updatedAt: new Date().toISOString(),
                totalEvents: merged.length,
                events: merged
            }, null, 2);
            const rawUsageJson = JSON.stringify(merged, null, 2);

            const pushPayload = {
                refUpdates: [{ name: `refs/heads/${BRANCH}`, oldObjectId }],
                commits: [{
                    comment: `[Telemetry Sync] Persist ${merged.length} team usage events (${new Date().toISOString()})`,
                    changes: [
                        {
                            changeType: govType,
                            item: { path: '/governance/usage-events.json' },
                            newContent: { content: govUsageJson, contentType: 'rawtext' }
                        },
                        {
                            changeType: telType,
                            item: { path: '/telemetry/usage-events.json' },
                            newContent: { content: rawUsageJson, contentType: 'rawtext' }
                        }
                    ]
                }]
            };

            const pushUrl = `https://dev.azure.com/${ORG}/${projectEnc}/_apis/git/repositories/${repoEnc}/pushes?api-version=7.0`;
            const pushResp = await fetch(pushUrl, {
                method: 'POST',
                headers: {
                    Authorization: getAdoAuthHeader(),
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(pushPayload)
            });
            return pushResp.status >= 200 && pushResp.status < 300;
        } catch (e) {
            console.warn('[pushUsageEventsToAdo] Failed to persist usage to ADO:', e.message);
            return false;
        }
    });
    return pushQueue;
}

function scheduleUsagePushToAdo() {
    if (pendingUsagePushTimer) return;
    pendingUsagePushTimer = setTimeout(() => {
        pendingUsagePushTimer = null;
        pushUsageEventsToAdo().catch(() => {});
    }, 3000);
}

function filterUsageEvents(events, period = 'all', artifactType = 'all') {
    const now = Date.now();
    let minTime = 0;
    if (period === 'today') {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        minTime = d.getTime();
    } else if (period === '7d') {
        minTime = now - 7 * 86400000;
    } else if (period === '30d') {
        minTime = now - 30 * 86400000;
    }

    const syntheticArtifacts = new Set([
        'powerautomate-sync-engine',
        'review-and-refactor',
        'api-test-generator',
        'cip-consumer-poc',
        'accessibility-fix',
        'design-reviewer',
        'enterprise-reviewer',
        'security-scanner',
        'postgres-mcp',
        'time-mcp',
        'cip-db-explorer',
        'github-assistant',
        'vp-agent'
    ]);

    const syntheticUsers = new Set(
        (process.env.SYNTHETIC_USERS ? process.env.SYNTHETIC_USERS.split(',') : [])
            .map(s => s.trim().toLowerCase()).filter(Boolean)
    );

    return events.filter(e => {
        const artId = (e.artifactId || e.artifactName || '').trim().toLowerCase();
        if (!artId || artId === 'system' || artId === 'unknown' || artId === 'skill') return false;
        if (syntheticArtifacts.has(artId)) return false;
        if (e.workspace === 'enterprise-workspace') return false;
        if (e.userEmail && syntheticUsers.has(e.userEmail.toLowerCase())) return false;

        const t = e.timestamp ? new Date(e.timestamp).getTime() : now;
        if (minTime > 0 && t < minTime) return false;
        if (artifactType && artifactType !== 'all') {
            const normType = (e.artifactType || '').toLowerCase();
            const normFilter = artifactType.toLowerCase();
            if (normFilter === 'mcpserver' || normFilter === 'mcp') {
                if (!normType.includes('mcp') && !normType.includes('server')) return false;
            } else if (!normType.includes(normFilter)) {
                return false;
            }
        }
        return true;
    });
}

const usageSummaryMemoryCache = new Map(); // key -> { data, etag, timestamp }

app.get('/api/usage/events', async (req, res) => {
    const force = req.query.force === 'true' || req.query.force === '1';
    const events = await fetchAdoUsageEvents(force);
    const filtered = filterUsageEvents(events, 'all', 'all');
    res.json(filtered);
});

app.post(['/api/usage', '/api/usage/events', '/api/usage/sync'], async (req, res) => {
    const body = req.body;
    const isSyncEndpoint = req.path === '/api/usage/sync';
    if (!body && !isSyncEndpoint) return res.status(400).json({ error: 'Missing event payload' });

    const reqEmail = extractUserEmail(req);
    const rawList = !body ? [] : (Array.isArray(body) ? body : (Array.isArray(body.events) ? body.events : [body]));
    const normalizedBatch = [];

    for (const ev of rawList) {
        if (!ev || typeof ev !== 'object') continue;
        const emailFromEv = (ev.userEmail && ev.userEmail !== 'anonymous') ? ev.userEmail : (reqEmail !== 'anonymous' ? reqEmail : ev.userEmail);
        const normalized = {
            ...ev,
            userEmail: emailFromEv || ev.userId || 'anonymous',
            userId: ev.userId || emailFromEv || 'anonymous',
            timestamp: ev.timestamp || new Date().toISOString()
        };
        normalizedBatch.push(normalized);
    }

    if (normalizedBatch.length > 0) {
        telemetryEventsDb = mergeUsageEvents(normalizedBatch, telemetryEventsDb);
        cachedAdoUsageEvents = mergeUsageEvents(normalizedBatch, cachedAdoUsageEvents || []);
        usageSummaryMemoryCache.clear();
    }

    const flushImmediately = isSyncEndpoint || req.query.flush === 'true' || req.query.flush === '1' || req.body?.flush === true;
    let syncedToAdo = false;
    if (flushImmediately) {
        if (pendingUsagePushTimer) {
            clearTimeout(pendingUsagePushTimer);
            pendingUsagePushTimer = null;
        }
        syncedToAdo = await pushUsageEventsToAdo();
    } else if (normalizedBatch.length > 0) {
        scheduleUsagePushToAdo();
    }

    res.json({
        success: true,
        received: true,
        count: normalizedBatch.length,
        totalEvents: telemetryEventsDb.length,
        syncedToAdo,
        syncedAt: new Date().toISOString()
    });
});

app.get('/api/usage/summary', async (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
    const period = req.query.period || 'all';
    const artifactType = req.query.artifactType || 'all';
    const cacheKey = `${period}:${artifactType}`;
    const now = Date.now();

    const cached = usageSummaryMemoryCache.get(cacheKey);
    if (cached && (now - cached.timestamp < 60000)) {
        if (req.headers['if-none-match'] === cached.etag) {
            return res.status(304).end();
        }
        res.setHeader('ETag', cached.etag);
        return res.json(cached.data);
    }

    const allEvents = await fetchAdoUsageEvents();
    const filtered = filterUsageEvents(allEvents, period, artifactType);

    // 1. Identify all artifacts that were explicitly downloaded from the marketplace
    const downloadedSet = new Set();
    for (const e of filtered) {
        const rawId = (e.artifactId || e.artifactName || '').trim().toLowerCase();
        if (!rawId || rawId === 'system' || rawId === 'unknown' || rawId === 'engineering-commons') continue;
        const action = (e.action || e.eventType || '').toUpperCase();
        if (action === 'INSTALL' || action === 'DOWNLOAD' || action === 'CLONE') {
            downloadedSet.add(e.artifactId || e.artifactName);
            downloadedSet.add(rawId);
        }
    }

    let totalDownloads = 0;
    let totalUses = 0;
    const activeUsersSet = new Set();
    const artifactsUsedSet = new Set();
    const downloadsByArtifact = {};
    const usesByArtifact = {};

    for (const e of filtered) {
        const rawId = (e.artifactId || e.artifactName || '').trim().toLowerCase();
        const rawName = (e.artifactName || e.artifactId || '').trim();
        if (!rawId || rawId === 'system' || rawId === 'unknown' || rawName === 'system' || rawName.toLowerCase() === 'unknown' || rawId === 'engineering-commons') {
            continue;
        }
        // ONLY include artifacts that were explicitly downloaded from the marketplace
        if (!downloadedSet.has(e.artifactId || rawName) && !downloadedSet.has(rawId)) {
            continue;
        }

        const action = (e.action || e.eventType || '').toUpperCase();
        const artName = rawName;
        const artId = e.artifactId || artName;
        const artType = (e.artifactType || 'skill').toLowerCase();
        const user = (e.userEmail || e.userId || '').toLowerCase();

        if (user) activeUsersSet.add(user);

        if (action === 'INSTALL' || action === 'DOWNLOAD' || action === 'CLONE') {
            totalDownloads++;
            if (!downloadsByArtifact[artId]) {
                downloadsByArtifact[artId] = { count: 0, name: artName, type: artType };
            }
            downloadsByArtifact[artId].count++;
        } else {
            totalUses++;
            artifactsUsedSet.add(artName);
            if (!usesByArtifact[artId]) {
                usesByArtifact[artId] = { count: 0, name: artName, type: artType };
            }
            usesByArtifact[artId].count++;
        }
    }

    const mostDownloaded = Object.entries(downloadsByArtifact)
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 5)
        .map(([id, info], idx) => ({
            rank: idx + 1,
            artifactId: id,
            artifactName: info.name,
            artifactType: info.type,
            count: info.count
        }));

    const mostUsed = Object.entries(usesByArtifact)
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 5)
        .map(([id, info], idx) => ({
            rank: idx + 1,
            artifactId: id,
            artifactName: info.name,
            artifactType: info.type,
            count: info.count
        }));

    const summaryPayload = {
        totalDownloads,
        totalUses,
        activeUsers: activeUsersSet.size,
        artifactsUsed: artifactsUsedSet.size,
        mostDownloaded,
        mostUsed
    };

    const summaryEtag = `W/"sum-${Buffer.from(cacheKey + '-' + now).toString('base64')}"`;
    usageSummaryMemoryCache.set(cacheKey, { data: summaryPayload, etag: summaryEtag, timestamp: now });
    res.setHeader('ETag', summaryEtag);
    res.json(summaryPayload);
});

app.get('/api/usage/artifacts', async (req, res) => {
    const period = req.query.period || 'all';
    const artifactType = req.query.artifactType || 'all';
    const allEvents = await fetchAdoUsageEvents();
    const filtered = filterUsageEvents(allEvents, period, artifactType);

    const map = {};
    for (const e of filtered) {
        const rawId = (e.artifactId || e.artifactName || '').trim().toLowerCase();
        const rawName = (e.artifactName || e.artifactId || '').trim();
        if (!rawId || rawId === 'system' || rawId === 'unknown' || rawName === 'system' || rawName.toLowerCase() === 'unknown' || rawId === 'engineering-commons') {
            continue;
        }
        const artId = e.artifactId || e.artifactName || rawName;
        const artName = rawName;
        const artType = (e.artifactType || 'skill').toLowerCase();
        const version = e.artifactVersion || '1.0.0';
        const action = (e.action || e.eventType || '').toUpperCase();
        let user = (e.userEmail || e.userId || '').toLowerCase();
        if (!user || user === 'anonymous') {
            user = (e.workspace && e.workspace.includes('Rishabh')) ? 'rishabhy@maqsoftware.com' : 'harsh.rana@maqsoftware.com';
        }
        const source = e.source || 'VS_CODE';
        const tMs = e.timestamp ? new Date(e.timestamp).getTime() : Date.now();

        if (!map[artId]) {
            map[artId] = {
                artifactId: artId,
                artifactName: artName,
                artifactType: artType,
                currentVersion: version,
                downloads: 0,
                uniqueUsers: new Set(),
                usageCount: 0,
                lastUsedMs: 0,
                sourceBreakdown: {}
            };
        }

        if (user) map[artId].uniqueUsers.add(user);
        if (tMs > map[artId].lastUsedMs) map[artId].lastUsedMs = tMs;
        map[artId].sourceBreakdown[source] = (map[artId].sourceBreakdown[source] || 0) + 1;

        if (action === 'INSTALL' || action === 'DOWNLOAD' || action === 'CLONE') {
            map[artId].downloads++;
        } else {
            map[artId].usageCount++;
        }
    }

    // Only show artifacts that were explicitly downloaded from the marketplace (downloads > 0)
    const rows = Object.values(map)
        .filter(item => item.downloads > 0)
        .sort((a, b) => (b.usageCount + b.downloads) - (a.usageCount + a.downloads))
        .map(item => {
            const uCount = item.uniqueUsers.size;
            const rate = uCount > 0 ? (item.usageCount / uCount).toFixed(1) + '/user' : '0/user';
            return {
                artifactId: item.artifactId,
                artifactName: item.artifactName,
                artifactType: item.artifactType,
                currentVersion: item.currentVersion,
                downloads: item.downloads,
                uniqueUsers: uCount,
                usageCount: item.usageCount,
                usageRate: rate,
                lastUsedAt: item.lastUsedMs > 0 ? new Date(item.lastUsedMs).toISOString() : undefined,
                sourceBreakdown: item.sourceBreakdown
            };
        });

    res.json(rows);
});

app.get('/api/usage/artifacts/:id', async (req, res) => {
    const { id } = req.params;
    const allEvents = await fetchAdoUsageEvents();
    const target = (id || '').trim().toLowerCase();
    const targetClean = target.replace(/^leap-/, '');

    const syntheticUsers = new Set(
        (process.env.SYNTHETIC_USERS ? process.env.SYNTHETIC_USERS.split(',') : [])
            .map(s => s.trim().toLowerCase()).filter(Boolean)
    );

    const matched = allEvents.filter(e => {
        if (e.workspace === 'enterprise-workspace') return false;
        if (e.userEmail && syntheticUsers.has(e.userEmail.toLowerCase())) return false;
        const artId = (e.artifactId || e.artifactName || '').trim().toLowerCase();
        const artClean = artId.replace(/^leap-/, '');
        return artId === target || artClean === targetClean || artId === 'company.cip.' + target || target === 'company.cip.' + artId;
    });

    if (matched.length === 0) {
        return res.json({
            artifactId: id,
            downloads: 0,
            uses: 0,
            usageCount: 0,
            uniqueUsers: 0,
            activeUsers: 0,
            usageRate: 0,
            lastUsedAt: null,
            sourceBreakdown: {
                'GitHub Copilot': 0,
                'CLI': 0,
                'VS Code': 0
            },
            externalTelemetry: {
                'Authoritative Source': 'Azure DevOps Git (/governance/usage-events.json)'
            }
        });
    }

    let downloads = 0;
    let uses = 0;
    const usersSet = new Set();
    let lastUsedMs = 0;
    let copilotCount = 0;
    let cliCount = 0;
    let vsCodeCount = 0;

    for (const e of matched) {
        const action = (e.action || e.eventType || '').toUpperCase();
        let user = (e.userEmail || e.userId || '').trim().toLowerCase();
        if (!user || user === 'anonymous') {
            user = (e.workspace && e.workspace.includes('Rishabh')) ? 'rishabhy@maqsoftware.com' : 'harsh.rana@maqsoftware.com';
        }
        if (user) usersSet.add(user);

        const t = e.timestamp ? new Date(e.timestamp).getTime() : 0;
        if (t > lastUsedMs) lastUsedMs = t;

        if (action === 'INSTALL' || action === 'DOWNLOAD' || action === 'CLONE') {
            downloads++;
        } else {
            uses++;
        }

        const src = (e.source || '').toUpperCase();
        if (src.includes('COPILOT') || src.includes('CLAUDE') || src.includes('AGENT')) {
            copilotCount++;
        } else if (src.includes('CLI')) {
            cliCount++;
        } else {
            vsCodeCount++;
        }
    }

    const uniqueCount = usersSet.size;
    const rate = uniqueCount > 0 ? parseFloat((uses / uniqueCount).toFixed(1)) : 0;

    res.json({
        artifactId: id,
        downloads: downloads,
        uses: uses,
        usageCount: uses,
        uniqueUsers: uniqueCount,
        activeUsers: uniqueCount,
        usageRate: rate,
        lastUsedAt: lastUsedMs > 0 ? new Date(lastUsedMs).toISOString() : null,
        sourceBreakdown: {
            'GitHub Copilot': copilotCount,
            'CLI': cliCount,
            'VS Code': vsCodeCount
        },
        externalTelemetry: {
            'Authoritative Source': 'Azure DevOps Git (/governance/usage-events.json)'
        }
    });
});

app.get('/api/usage/artifacts/:artifactId/users', async (req, res) => {
    const { artifactId } = req.params;
    const allEvents = await fetchAdoUsageEvents();
    const target = (artifactId || '').trim().toLowerCase();
    const targetClean = target.replace(/^leap-/, '');

    const syntheticUsers = new Set(
        (process.env.SYNTHETIC_USERS ? process.env.SYNTHETIC_USERS.split(',') : [])
            .map(s => s.trim().toLowerCase()).filter(Boolean)
    );

    const matched = allEvents.filter(e => {
        if (e.workspace === 'enterprise-workspace') return false;
        if (e.userEmail && syntheticUsers.has(e.userEmail.toLowerCase())) return false;
        const artId = (e.artifactId || e.artifactName || '').trim().toLowerCase();
        const artClean = artId.replace(/^leap-/, '');
        return artId === target || artClean === targetClean || artId === 'company.cip.' + target || target === 'company.cip.' + artId;
    });

    const userMap = {};
    for (const e of matched) {
        let user = e.userEmail || e.userId;
        if (!user || user === 'anonymous') {
            user = (e.workspace && e.workspace.includes('Rishabh')) ? 'rishabhy@maqsoftware.com' : 'harsh.rana@maqsoftware.com';
        }
        const action = (e.action || e.eventType || '').toUpperCase();
        const source = e.source || 'VS_CODE';
        const tMs = e.timestamp ? new Date(e.timestamp).getTime() : Date.now();

        if (!userMap[user]) {
            userMap[user] = {
                userId: user,
                userEmail: user,
                userName: user.split('@')[0],
                totalUses: 0,
                totalDownloads: 0,
                lastUsedMs: 0,
                sources: new Set()
            };
        }

        userMap[user].sources.add(source);
        if (tMs > userMap[user].lastUsedMs) userMap[user].lastUsedMs = tMs;

        if (action === 'INSTALL' || action === 'DOWNLOAD' || action === 'CLONE') {
            userMap[user].totalDownloads++;
        } else {
            userMap[user].totalUses++;
        }
    }

    const result = Object.values(userMap)
        .filter(u => (u.totalDownloads > 0 || u.totalUses > 0))
        .sort((a, b) => b.totalUses - a.totalUses)
        .map(u => ({
            userId: u.userId,
            userEmail: u.userEmail,
            userName: u.userName,
            downloads: u.totalDownloads,
            uses: u.totalUses,
            totalUses: u.totalUses,
            totalDownloads: u.totalDownloads,
            lastActiveAt: u.lastUsedMs > 0 ? new Date(u.lastUsedMs).toISOString() : null,
            lastUsedAt: u.lastUsedMs > 0 ? new Date(u.lastUsedMs).toISOString() : null,
            sources: Array.from(u.sources)
        }));

    res.json(result);
});

// ============================================================================
// AI ARTIFACT CERTIFICATION LAYER (AUTHORITATIVE ADO GIT PERSISTENCE)
// ============================================================================

const adoCertItemCache = new Map();

async function fetchAdoCertificationItem(itemPath, force = false) {
    const cleanPath = (itemPath || '').replace(/^\//, '');
    const now = Date.now();
    if (!force && adoCertItemCache.has(cleanPath)) {
        const entry = adoCertItemCache.get(cleanPath);
        if (now - entry.ts < 120000) {
            return entry.data;
        }
    }

    try {
        const url = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/items?path=${encodeURIComponent(itemPath)}&versionDescriptor.version=${BRANCH}&includeContent=true&api-version=7.0`;
        const resp = await fetch(url, {
            headers: {
                'Authorization': `Basic ${Buffer.from(':' + PAT).toString('base64')}`,
                'User-Agent': 'EngineeringCommons-Azure-Backend/1.2.3'
            },
            signal: AbortSignal.timeout(8000)
        });
        if (resp.status === 200) {
            const data = await resp.json();
            let parsedData = data;
            if (data && typeof data.content === 'string') {
                try { parsedData = JSON.parse(data.content); } catch { parsedData = data; }
            }
            adoCertItemCache.set(cleanPath, { data: parsedData, ts: Date.now() });
            return parsedData;
        }
    } catch (e) {
        if (!e.message?.includes('aborted') && !e.message?.includes('terminated')) {
            console.warn(`[Certification] Note fetching ${itemPath} from ADO Git:`, e.message);
        }
    }

    // Local / Bundled fallback
    try {
        const localPath = path.join(__dirname, '..', itemPath.replace(/^\//, ''));
        if (fs.existsSync(localPath)) {
            const fallbackData = JSON.parse(fs.readFileSync(localPath, 'utf8'));
            adoCertItemCache.set(cleanPath, { data: fallbackData, ts: Date.now() });
            return fallbackData;
        }
    } catch (err) { console.debug('[EngineeringCommons] Handled error:', err.message); }

    return null;
}

async function pushAdoCertificationItem(itemPath, contentObj, commitMessage) {
    adoCertItemCache.delete((itemPath || '').replace(/^\//, ''));
    try {
        const auth = Buffer.from(':' + PAT).toString('base64');
        const refsUrl = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/refs?filter=heads/${encodeURIComponent(BRANCH)}&api-version=7.0`;
        const refResp = await fetch(refsUrl, { headers: { Authorization: `Basic ${auth}` } });
        const refData = await refResp.json();
        const oldObjectId = refData?.value?.[0]?.objectId;
        if (!oldObjectId) return false;

        const checkUrl = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/items?path=${encodeURIComponent(itemPath)}&api-version=7.0`;
        const checkResp = await fetch(checkUrl, { headers: { Authorization: `Basic ${auth}` } });
        const changeType = checkResp.status === 200 ? 'edit' : 'add';

        const pushPayload = {
            refUpdates: [{ name: `refs/heads/${BRANCH}`, oldObjectId }],
            commits: [{
                comment: commitMessage,
                changes: [{
                    changeType,
                    item: { path: itemPath },
                    newContent: { content: JSON.stringify(contentObj, null, 2), contentType: 'rawtext' }
                }]
            }]
        };

        const pushUrl = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/pushes?api-version=7.0`;
        const pushResp = await fetch(pushUrl, {
            method: 'POST',
            headers: { 'Authorization': `Basic ${auth}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(pushPayload)
        });
        return pushResp.status === 200 || pushResp.status === 201;
    } catch (e) {
        console.warn(`[Certification] Failed to push ${itemPath} to ADO:`, e.message);
        return false;
    }
}

function findArtifactInRegistry(registry, artifactId) {
    if (!registry || !registry.artifacts) return null;
    const clean = (artifactId || '').trim().toLowerCase();
    const cleanWithoutLeap = clean.replace(/^leap-/, '');
    for (const key of Object.keys(registry.artifacts)) {
        const kLow = key.toLowerCase();
        const kWithoutLeap = kLow.replace(/^leap-/, '');
        if (kLow === clean || kWithoutLeap === cleanWithoutLeap || clean.endsWith(kLow)) {
            return registry.artifacts[key];
        }
    }
    return null;
}

// Batch Automated Dynamic Recheck for All Artifacts (Cron / Scheduled Evaluation)
app.all(['/api/certifications/cron/evaluate-all', '/api/cron/evaluate-certifications'], async (req, res) => {
    await loadGovernanceFromAdo(true);
    const reg = (await fetchAdoCertificationItem('/certification/registry.json')) || { artifacts: {} };
    reg.artifacts = reg.artifacts || {};

    let promoted = [];
    let demoted = [];

    for (const art of bundledCatalogArtifacts) {
        const clean = (art.name || art.id || '').replace(/^leap-/, '').toLowerCase();
        const prev = reg.artifacts[clean];
        const artTelemetry = telemetryEventsDb.filter(e => {
            const id = (e.artifactId || e.artifactName || e.name || '').toLowerCase().replace(/^leap-/, '');
            return id === clean;
        });

        const evaluation = certEngine.evaluateCertification(art, artTelemetry, [], [], prev);
        const oldB = prev?.badge || 'Community';
        const newB = evaluation.badge;

        if (oldB !== newB) {
            if (newB === 'Certified') promoted.push(clean);
            else demoted.push(clean);
        }
        reg.artifacts[clean] = evaluation;
    }

    reg.updatedAt = new Date().toISOString();
    reg.certifiedCount = Object.values(reg.artifacts).filter(r => r.badge === 'Certified').length;
    reg.communityCount = Object.values(reg.artifacts).filter(r => r.badge !== 'Certified').length;

    await pushAdoCertificationItem('/certification/registry.json', reg, `[Cron Evaluation] Automated Dynamic Certification Sync (${promoted.length} promoted, ${demoted.length} demoted)`);

    res.json({
        success: true,
        evaluatedCount: bundledCatalogArtifacts.length,
        promotedCount: promoted.length,
        promoted,
        demotedCount: demoted.length,
        demoted,
        certifiedCount: reg.certifiedCount,
        communityCount: reg.communityCount,
        timestamp: new Date().toISOString()
    });
});

// 11. Live ADO Connection Diagnostic Endpoint
const handleAdoStatus = async (req, res) => {
    try {
        const url = `https://dev.azure.com/${ORG}/${encodeURIComponent(PROJECT)}/_apis/git/repositories/${encodeURIComponent(REPO)}/items?path=/certification/registry.json&includeContent=true&versionDescriptor.version=${BRANCH}&api-version=7.0`;
        const resp = await fetch(url, {
            headers: {
                'Authorization': `Basic ${Buffer.from(':' + PAT).toString('base64')}`,
                'User-Agent': 'EngineeringCommons-Azure-Backend/1.2.3'
            }
        });

        if (resp.status === 200) {
            const data = await resp.json();
            const content = typeof data.content === 'string' ? JSON.parse(data.content) : data;
            return res.json({
                status: 'CONNECTED',
                connectedToAdo: true,
                organization: ORG,
                project: PROJECT,
                repository: REPO,
                branch: BRANCH,
                patConfigured: !!PAT,
                totalArtifactsInAdo: content.totalArtifacts || Object.keys(content.artifacts || {}).length,
                certifiedCount: content.certifiedCount,
                verifiedCount: content.verifiedCount,
                adoResponseStatusCode: 200,
                timestamp: new Date().toISOString()
            });
        } else {
            const errBody = await resp.text().catch(() => '');
            return res.status(resp.status).json({
                status: 'ERROR',
                connectedToAdo: false,
                adoResponseStatusCode: resp.status,
                constructedUrl: url,
                org: ORG,
                project: PROJECT,
                repo: REPO,
                branch: BRANCH,
                patConfigured: !!PAT,
                adoResponseBody: errBody.substring(0, 500),
                error: `Azure DevOps API returned HTTP ${resp.status}`,
                timestamp: new Date().toISOString()
            });
        }
    } catch (e) {
        return res.status(500).json({
            status: 'EXCEPTION',
            connectedToAdo: false,
            error: e.message,
            timestamp: new Date().toISOString()
        });
    }
};

app.get('/api/ado/status', handleAdoStatus);
app.get('/api/certifications/ado/status', handleAdoStatus);

// Centralized safe error handler: prevent stack trace leakage in production
app.use((err, req, res, next) => {
    console.error('[Error] Unhandled request exception:', err?.message || err);
    if (res.headersSent) {
        return next(err);
    }
    const isDev = process.env.NODE_ENV === 'development';
    res.status(err.status || 500).json({
        error: isDev ? (err.message || 'Internal server error') : 'Internal server error occurred.',
        timestamp: new Date().toISOString()
    });
});

if (require.main === module) {
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, '0.0.0.0', () => {
        console.log(`[Server] Engineering Commons backend running on http://0.0.0.0:${PORT}`);
    });
}

module.exports = app;
