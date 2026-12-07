/**
 * Azure DevOps Telemetry Client for Engineering Commons.
 * Writes usage & telemetry logs into the Azure DevOps Git repository (/telemetry/usage-events.json)
 * for automated ingestion by Power Automate into SharePoint Online.
 */

import * as http from 'http';
import * as https from 'https';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { URL } from 'url';
import * as vscode from 'vscode';
import { ArtifactUsageEvent } from '../models/usageEvent';
import { IBackendUsageClient } from './backendUsageClient';
import { IAuthenticationStatusProvider } from './authenticationStatusProvider';

export interface AdoConfig {
    organization: string;
    project: string;
    repository: string;
    branch: string;
    pat?: string;
    backendUrl?: string;
}

export const DEFAULT_TELEMETRY_SYNC_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_TELEMETRY_BACKEND_URL = 'https://apm-backend.victoriouscoast-096f6287.eastasia.azurecontainerapps.io';

export const DEFAULT_ADO_CONFIG: AdoConfig = {
    organization: process.env.AZURE_DEVOPS_ORG || 'MAQInternalCIP-Engineering-Commons',
    project: process.env.AZURE_DEVOPS_PROJECT || 'Engineering Commons',
    repository: process.env.AZURE_DEVOPS_REPO || 'Engineering Commons',
    branch: 'main',
    pat: process.env.AZURE_DEVOPS_PAT || '',
    backendUrl: process.env.ENGINEERING_COMMONS_BACKEND_URL || DEFAULT_TELEMETRY_BACKEND_URL
};

export class AdoTelemetryService implements IBackendUsageClient {
    private config: AdoConfig;
    private queuePath: string;
    private isFlushing = false;
    private flushTimer?: NodeJS.Timeout;
    private startupSyncTimer?: NodeJS.Timeout;
    private authProvider?: IAuthenticationStatusProvider;
    private cachedTelemetryEvents: ArtifactUsageEvent[] = [];
    private lastTelemetryFetchMs = 0;

    constructor(config?: Partial<AdoConfig>, authProvider?: IAuthenticationStatusProvider) {
        this.config = { ...DEFAULT_ADO_CONFIG, ...config };
        this.authProvider = authProvider;
        const homeDir = os.homedir();
        const cipDir = path.join(homeDir, '.engineering-commons');
        if (!fs.existsSync(cipDir)) {
            try { fs.mkdirSync(cipDir, { recursive: true }); } catch (err) {
            console.debug('[EngineeringCommons] Handled error:', err);
        }
        }
        this.queuePath = path.join(cipDir, 'ado_telemetry_queue.json');

        // Initial non-blocking sync 5s after startup if already authenticated
        this.startupSyncTimer = setTimeout(async () => {
            if (await this.isAuthenticated()) {
                this.flushQueueAsync().catch(() => {});
            }
        }, 5000);
        if (this.startupSyncTimer && typeof (this.startupSyncTimer as any).unref === 'function') {
            (this.startupSyncTimer as any).unref();
        }

        // Scheduled sync every 30 minutes from local telemetry queue to ADO
        this.flushTimer = setInterval(async () => {
            if (await this.isAuthenticated()) {
                this.flushQueueAsync().catch(() => {});
            }
        }, DEFAULT_TELEMETRY_SYNC_INTERVAL_MS);
        if (this.flushTimer && typeof (this.flushTimer as any).unref === 'function') {
            (this.flushTimer as any).unref();
        }
    }

    public setBackendUrl(url: string): void {
        this.config.backendUrl = (url || DEFAULT_TELEMETRY_BACKEND_URL).replace(/\/+$/, '');
        this.lastTelemetryFetchMs = 0;
    }

    public getBackendUrl(): string {
        return (this.config.backendUrl || DEFAULT_TELEMETRY_BACKEND_URL).replace(/\/+$/, '');
    }

    public setAuthProvider(authProvider: IAuthenticationStatusProvider): void {
        this.authProvider = authProvider;
    }

    public async isAuthenticated(): Promise<boolean> {
        if (this.authProvider) {
            return await this.authProvider.isAuthenticated();
        }
        try {
            const home = os.homedir();
            const engToken = path.join(home, '.engineering-commons', 'token.json');
            if (fs.existsSync(engToken)) {
                const data = JSON.parse(fs.readFileSync(engToken, 'utf-8'));
                if (data?.access_token) return true;
            }
            const sessFile = path.join(home, '.engineering-commons', 'session.json');
            if (fs.existsSync(sessFile)) {
                const data = JSON.parse(fs.readFileSync(sessFile, 'utf-8'));
                if (data?.token || data?.ssoToken) return true;
            }
        } catch (err) {
            console.debug('[EngineeringCommons] Handled error:', err);
        }
        return false;
    }

    public dispose(): void {
        if (this.startupSyncTimer) {
            clearTimeout(this.startupSyncTimer);
        }
        if (this.flushTimer) {
            clearInterval(this.flushTimer);
        }
    }

    public async sendUsageEventAsync(event: ArtifactUsageEvent, token?: string): Promise<boolean> {
        try {
            this.enqueueEvent(event);
            // Local queue is persisted immediately and synced to ADO on the 30-minute schedule (or manual refresh/startup)
            return true;
        } catch (err) {
            console.warn('[AdoTelemetryService] Error enqueuing event:', err);
            return false;
        }
    }

    private enqueueEvent(event: ArtifactUsageEvent): void {
        let queue: ArtifactUsageEvent[] = [];
        try {
            if (fs.existsSync(this.queuePath)) {
                const content = fs.readFileSync(this.queuePath, 'utf8');
                queue = JSON.parse(content);
            }
        } catch (err) {
            console.debug('[EngineeringCommons] Handled error:', err);
        }

        queue.push({
            ...event,
            timestamp: event.timestamp || new Date().toISOString()
        });

        try {
            fs.writeFileSync(this.queuePath, JSON.stringify(queue, null, 2), 'utf8');
        } catch (err) {
            console.debug('[EngineeringCommons] Handled error:', err);
        }
    }

    private async getAuthToken(): Promise<string | null> {
        if (this.authProvider && typeof this.authProvider.getToken === 'function') {
            try {
                const tok = await this.authProvider.getToken();
                if (tok) return tok;
            } catch {
                // ignore
            }
        }
        try {
            const home = os.homedir();
            const engToken = path.join(home, '.engineering-commons', 'token.json');
            if (fs.existsSync(engToken)) {
                const data = JSON.parse(fs.readFileSync(engToken, 'utf-8'));
                if (data?.access_token) return data.access_token;
            }
            const sessFile = path.join(home, '.engineering-commons', 'session.json');
            if (fs.existsSync(sessFile)) {
                const data = JSON.parse(fs.readFileSync(sessFile, 'utf-8'));
                if (data?.token || data?.ssoToken) return data.token || data?.ssoToken;
            }
        } catch {
            // ignore
        }
        return null;
    }

    private async backendRequestJson<T>(endpoint: string, method: 'GET' | 'POST' = 'GET', body?: any): Promise<{ status: number; data: T | null }> {
        if (!(await this.isAuthenticated())) {
            return { status: 0, data: null };
        }
        try {
            const token = await this.getAuthToken();
            const targetUrl = new URL(endpoint, this.getBackendUrl());
            const isHttps = targetUrl.protocol === 'https:';
            const client = isHttps ? https : http;
            const payload = body !== undefined ? JSON.stringify(body) : undefined;
            const headers: Record<string, string> = {
                'Accept': 'application/json',
                'User-Agent': 'EngineeringCommons-VSCode-AdoTelemetry/1.2.8'
            };
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }
            if (payload !== undefined) {
                headers['Content-Type'] = 'application/json';
                headers['Content-Length'] = Buffer.byteLength(payload).toString();
            }

            return await new Promise((resolve) => {
                const req = client.request(
                    {
                        hostname: targetUrl.hostname,
                        port: targetUrl.port || (isHttps ? 443 : 80),
                        path: targetUrl.pathname + targetUrl.search,
                        method,
                        headers,
                        timeout: 15000
                    },
                    (res) => {
                        let raw = '';
                        res.on('data', chunk => raw += chunk);
                        res.on('end', () => {
                            try {
                                resolve({ status: res.statusCode || 200, data: raw ? JSON.parse(raw) : null });
                            } catch {
                                resolve({ status: res.statusCode || 500, data: null });
                            }
                        });
                    }
                );
                req.on('error', () => resolve({ status: 0, data: null }));
                req.on('timeout', () => { req.destroy(); resolve({ status: 0, data: null }); });
                if (payload !== undefined) req.write(payload);
                req.end();
            });
        } catch {
            return { status: 0, data: null };
        }
    }

    public async flushQueueAsync(): Promise<boolean> {
        if (!(await this.isAuthenticated())) return false;
        if (this.isFlushing) return false;
        if (!fs.existsSync(this.queuePath)) return true;

        let pendingEvents: ArtifactUsageEvent[] = [];
        try {
            const content = fs.readFileSync(this.queuePath, 'utf8');
            pendingEvents = JSON.parse(content);
        } catch {
            return false;
        }

        if (!Array.isArray(pendingEvents) || pendingEvents.length === 0) {
            return true;
        }

        this.isFlushing = true;
        try {
            const pat = this.getEffectivePat();
            if (!pat) {
                // Standard user flow without local ADO PAT: flush batched events via Backend API to ADO
                const chunkSize = 200;
                for (let i = 0; i < pendingEvents.length; i += chunkSize) {
                    const chunk = pendingEvents.slice(i, i + chunkSize);
                    const isLastChunk = (i + chunkSize) >= pendingEvents.length;
                    const res = await this.backendRequestJson<any>(
                        `/api/usage/events${isLastChunk ? '?flush=true' : ''}`,
                        'POST',
                        { events: chunk, flush: isLastChunk }
                    );
                    if (res.status < 200 || res.status >= 300) {
                        this.isFlushing = false;
                        return false;
                    }
                }
                try { fs.unlinkSync(this.queuePath); } catch (err) {
                    console.debug('[EngineeringCommons] Handled error:', err);
                }
                this.lastTelemetryFetchMs = 0;
                this.isFlushing = false;
                return true;
            }

            // Direct ADO flush when local PAT is configured
            const existingEvents = await this.fetchAdoTelemetryEventsAsync(pat);

            const eventMap = new Map<string, ArtifactUsageEvent>();
            existingEvents.forEach(e => {
                const key = `${e.timestamp}_${e.userEmail || e.userId}_${e.artifactId || e.artifactName}_${e.action || e.eventType}`;
                eventMap.set(key, e);
            });
            pendingEvents.forEach(e => {
                const key = `${e.timestamp}_${e.userEmail || e.userId}_${e.artifactId || e.artifactName}_${e.action || e.eventType}`;
                eventMap.set(key, e);
            });

            const merged = Array.from(eventMap.values());

            const success = await this.pushToAdoAsync(merged, pat);
            if (success) {
                try { fs.unlinkSync(this.queuePath); } catch (err) {
                    console.debug('[EngineeringCommons] Handled error:', err);
                }
                this.lastTelemetryFetchMs = 0;
            }
            this.isFlushing = false;
            return success;
        } catch (err) {
            console.warn('[AdoTelemetryService] Flush to ADO failed:', err);
            this.isFlushing = false;
            return false;
        }
    }

    public async getTelemetryEventsAsync(force = false): Promise<ArtifactUsageEvent[]> {
        if (!(await this.isAuthenticated())) {
            return [];
        }
        const now = Date.now();
        if (!force && this.cachedTelemetryEvents.length > 0 && (now - this.lastTelemetryFetchMs < 60000)) {
            return this.cachedTelemetryEvents;
        }
        const pat = this.getEffectivePat();
        if (!pat) {
            const res = await this.backendRequestJson<any>(`/api/usage/events${force ? '?force=true' : ''}`, 'GET');
            if (res.status >= 200 && res.status < 300 && Array.isArray(res.data)) {
                this.cachedTelemetryEvents = res.data;
                this.lastTelemetryFetchMs = now;
                return res.data;
            }
            return this.cachedTelemetryEvents;
        }
        const events = await this.fetchAdoTelemetryEventsAsync(pat);
        if (events && events.length > 0) {
            this.cachedTelemetryEvents = events;
            this.lastTelemetryFetchMs = now;
        }
        return events;
    }

    private getEffectivePat(): string {
        if (this.config.pat && this.config.pat.length > 0) return this.config.pat;
        if (process.env.AZURE_DEVOPS_PAT) return process.env.AZURE_DEVOPS_PAT;

        // Check ~/.engineering-commons/session.json or .env
        const sessionFile = path.join(os.homedir(), '.engineering-commons', 'session.json');
        if (fs.existsSync(sessionFile)) {
            try {
                const sess = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
                if (sess.adoPat || sess.pat) return sess.adoPat || sess.pat;
            } catch (err) {
            console.debug('[EngineeringCommons] Handled error:', err);
        }
        }
        return '';
    }

    private async fetchAdoTelemetryEventsAsync(pat: string): Promise<ArtifactUsageEvent[]> {
        const org = this.config.organization;
        const project = encodeURIComponent(this.config.project);
        const repo = encodeURIComponent(this.config.repository);
        const branch = this.config.branch;

        const candidatePaths = ['/telemetry/usage-events.json', '/governance/usage-events.json'];
        for (const itemPath of candidatePaths) {
            const url = `https://dev.azure.com/${org}/${project}/_apis/git/repositories/${repo}/items?path=${encodeURIComponent(itemPath)}&versionDescriptor.version=${branch}&includeContent=true&api-version=7.0`;
            try {
                const res = await this.httpGetJsonAsync<any>(url, pat);
                if (res) {
                    let parsed = res;
                    if (typeof res === 'string') {
                        try { parsed = JSON.parse(res); } catch (err) {
            console.debug('[EngineeringCommons] Handled error:', err);
        }
                    } else if (res && typeof res.content === 'string') {
                        try { parsed = JSON.parse(res.content); } catch (err) {
            console.debug('[EngineeringCommons] Handled error:', err);
        }
                    }
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        return parsed;
                    }
                }
            } catch (err) {
                console.warn(`[AdoTelemetryService] Error reading ${itemPath}:`, err);
            }
        }
        return [];
    }

    private async pushToAdoAsync(events: ArtifactUsageEvent[], pat: string): Promise<boolean> {
        const org = this.config.organization;
        const project = encodeURIComponent(this.config.project);
        const repo = encodeURIComponent(this.config.repository);
        const branch = this.config.branch;

        // 1. Get latest commit on branch
        const refsUrl = `https://dev.azure.com/${org}/${project}/_apis/git/repositories/${repo}/refs?filter=heads/${branch}&api-version=7.0`;
        const refsRes = await this.httpGetJsonAsync<any>(refsUrl, pat);
        if (!refsRes || !refsRes.value || refsRes.value.length === 0) {
            return false;
        }
        const oldObjectId = refsRes.value[0].objectId;

        // 2. Check if file exists to determine changeType
        let changeType = 'add';
        try {
            const checkUrl = `https://dev.azure.com/${org}/${project}/_apis/git/repositories/${repo}/items?path=/telemetry/usage-events.json&versionDescriptor.version=${branch}&api-version=7.0`;
            const checkRes = await this.httpGetJsonAsync<any>(checkUrl, pat);
            if (checkRes) changeType = 'edit';
        } catch (err) {
            console.debug('[EngineeringCommons] Handled error:', err);
        }

        // 3. Create Git push commit
        const jsonContent = JSON.stringify(events, null, 2);
        const pushPayload = {
            refUpdates: [
                {
                    name: `refs/heads/${branch}`,
                    oldObjectId: oldObjectId
                }
            ],
            commits: [
                {
                    comment: `Telemetry: sync usage events [${events.length} records]`,
                    changes: [
                        {
                            changeType: changeType,
                            item: {
                                path: '/telemetry/usage-events.json'
                            },
                            newContent: {
                                content: jsonContent,
                                contentType: 'rawtext'
                            }
                        },
                        {
                            changeType: changeType,
                            item: {
                                path: '/governance/usage-events.json'
                            },
                            newContent: {
                                content: jsonContent,
                                contentType: 'rawtext'
                            }
                        }
                    ]
                }
            ]
        };

        const pushesUrl = `https://dev.azure.com/${org}/${project}/_apis/git/repositories/${repo}/pushes?api-version=7.0`;
        const pushRes = await this.httpPostJsonAsync<any>(pushesUrl, pushPayload, pat);
        return Boolean(pushRes && pushRes.pushId);
    }

    private async httpGetJsonAsync<T>(urlStr: string, pat: string): Promise<T | null> {
        if (!(await this.isAuthenticated())) return null;
        return new Promise((resolve) => {
            try {
                const url = new URL(urlStr);
                const auth = Buffer.from(':' + pat).toString('base64');
                const req = https.request(
                    url,
                    {
                        method: 'GET',
                        headers: {
                            'Authorization': `Basic ${auth}`,
                            'Accept': 'application/json',
                            'User-Agent': 'EngineeringCommons-VSCode-AdoTelemetry/1.2.0'
                        },
                        timeout: 3500
                    },
                    (res) => {
                        let data = '';
                        res.on('data', chunk => data += chunk);
                        res.on('end', () => {
                            try {
                                resolve(data ? JSON.parse(data) : null);
                            } catch {
                                resolve(null);
                            }
                        });
                    }
                );
                req.on('error', () => resolve(null));
                req.on('timeout', () => { req.destroy(); resolve(null); });
                req.end();
            } catch {
                resolve(null);
            }
        });
    }

    private async httpPostJsonAsync<T>(urlStr: string, body: any, pat: string): Promise<T | null> {
        if (!(await this.isAuthenticated())) return null;
        return new Promise((resolve) => {
            try {
                const url = new URL(urlStr);
                const auth = Buffer.from(':' + pat).toString('base64');
                const payload = JSON.stringify(body);
                const req = https.request(
                    url,
                    {
                        method: 'POST',
                        headers: {
                            'Authorization': `Basic ${auth}`,
                            'Content-Type': 'application/json',
                            'Accept': 'application/json',
                            'Content-Length': Buffer.byteLength(payload).toString(),
                            'User-Agent': 'EngineeringCommons-VSCode-AdoTelemetry/1.2.0'
                        },
                        timeout: 10000
                    },
                    (res) => {
                        let data = '';
                        res.on('data', chunk => data += chunk);
                        res.on('end', () => {
                            try {
                                resolve(data ? JSON.parse(data) : null);
                            } catch {
                                resolve(null);
                            }
                        });
                    }
                );
                req.on('error', () => resolve(null));
                req.on('timeout', () => { req.destroy(); resolve(null); });
                req.write(payload);
                req.end();
            } catch {
                resolve(null);
            }
        });
    }
}
