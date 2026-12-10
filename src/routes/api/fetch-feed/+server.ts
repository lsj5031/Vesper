import { error as httpError, isHttpError } from '@sveltejs/kit';
import { XMLParser } from 'fast-xml-parser';
import type { RequestHandler } from './$types';
import { API_CONFIG, RSS_CONFIG } from '$lib/config';
import { logger } from '$lib/logger';

// Simple in-memory rate limiting
const rateLimit = new Map<string, { count: number, resetTime: number }>();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 30; // Max 30 requests per minute per IP
const MAX_FEED_RESPONSE_BYTES = 2_000_000; // 2MB cap on upstream feed bodies
const RAW_PROXY_TIMEOUT_MS = 15_000; // raw mode (archive recovery snapshots) timeout
// Raw mode SSRF boundary: only archive hosts used by gap recovery may be proxied.
// Exact host or a subdomain of one of these; never widen this list to arbitrary URLs.
const RAW_PROXY_ALLOWED_HOSTS = [
    'web.archive.org',
    'data.commoncrawl.org',
    'arquivo.pt',
    'archive.ph',
    'archive.today',
    'archive.is',
    'archive.md',
    'archive.vn'
] as const;

function isSafeUrl(urlString: string): boolean {
    let parsedUrl;
    try {
        parsedUrl = new URL(urlString);
    } catch {
        return false;
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        return false;
    }

    const hostname = parsedUrl.hostname.toLowerCase();

    // Cloudflare Workers natively block SSRF by restricting fetch() 
    // to standard ports and preventing routing to internal networks.
    // However, we still explicitly block known internal IP formats in the hostname just in case.
    if (
        hostname === 'localhost' ||
        hostname === '::1' ||
        hostname.startsWith('127.') ||
        hostname.startsWith('10.') ||
        hostname.startsWith('192.168.') ||
        hostname === '169.254.169.254'
    ) {
        return false;
    }

    // Block 172.16.0.0/12 explicitly formatted
    if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(hostname)) {
        return false;
    }

    // Block local IPv6 explicitly formatted
    if (hostname.startsWith('fc00:') || hostname.startsWith('fd00:') || hostname.startsWith('fe80:')) {
        return false;
    }

    return true;
}

function isAllowedRawProxyHost(urlString: string): boolean {
    let hostname: string;
    try {
        hostname = new URL(urlString).hostname.toLowerCase().replace(/\.$/, '');
    } catch {
        return false;
    }
    return RAW_PROXY_ALLOWED_HOSTS.some(
        (allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`)
    );
}

async function fetchWithValidatedRedirects(
    startUrl: string,
    validate: (url: string) => boolean,
    timeoutMs: number,
    extraHeaders: Record<string, string> = {}
): Promise<Response> {
    let current = startUrl;
    for (let hop = 0; hop <= 5; hop++) {
        const res = await fetch(current, {
            method: 'GET',
            headers: {
                'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
                ...extraHeaders
            },
            redirect: 'manual',
            signal: AbortSignal.timeout(timeoutMs)
        });
        if (![301, 302, 303, 307, 308].includes(res.status)) return res;
        const location = res.headers.get('location');
        if (!location) return res;
        const next = new URL(location, current).toString();
        if (!validate(next)) {
            throw httpError(403, `Blocked redirect to disallowed URL: ${next}`);
        }
        current = next;
    }
    throw httpError(502, 'Too many redirects');
}

function rawContentType(upstreamContentType: string | null): string {
    if (!upstreamContentType) return 'text/plain; charset=utf-8';
    const mime = upstreamContentType.split(';')[0].trim().toLowerCase();
    const isTextLike =
        mime.startsWith('text/') ||
        mime === 'application/xml' ||
        mime.endsWith('+xml') ||
        mime === 'application/json' ||
        mime.endsWith('+json');
    return isTextLike ? upstreamContentType : 'text/plain; charset=utf-8';
}

// Same CORS allowlist as JSON mode below; shared so raw and JSON behave identically.
function addCorsHeaders(headers: Record<string, string>, request: Request, origin: string): void {
    const requestOrigin = request.headers.get('origin');
    if (requestOrigin) {
        const allowedOrigins = ['http://localhost:5173', 'http://localhost:4173', origin];
        if (allowedOrigins.includes(requestOrigin) || requestOrigin.startsWith('tauri://') || requestOrigin.startsWith('file://')) {
            headers['Access-Control-Allow-Origin'] = requestOrigin;
        }
    }
}

// Some feeds ship malformed XML (unclosed CDATA, `<link/>http...` fragments, etc.)
// This lightly normalizes common cases so the parser can recover.
function cleanupMalformedXml(xml: string): string {
    let cleaned = xml.replace(/<(link|guid)\s*\/>\s*(https?:\/\/[^\s<]+)/gi, '<$1>$2</$1>');
    cleaned = cleaned.replace(/\]\]\s*>/g, ']]>'); // normalize spaced CDATA endings

    const openCdata = (cleaned.match(/<!\[CDATA\[/g) || []).length;
    const closeCdata = (cleaned.match(/\]\]>/g) || []).length;
    if (openCdata > closeCdata) {
        cleaned += ']]>'.repeat(openCdata - closeCdata);
    }

    return cleaned;
}

const xmlParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    allowBooleanAttributes: true,
    trimValues: true
});

type XmlRecord = Record<string, unknown>;

type NormalizedFeedItem = {
    title: string;
    link: string;
    guid: string;
    pubDate: string;
    isoDate: string;
    dateEstimated?: boolean; // true when isoDate was synthesized (parseDate failed/empty)
    'content:encoded': string;
    content: string;
    summary: string;
    'dc:creator': string;
    author: string;
};

type NormalizedFeed = {
    title: string;
    link: string;
    description: string;
    items: NormalizedFeedItem[];
};

function asRecord(value: unknown): XmlRecord | null {
    return typeof value === 'object' && value !== null ? (value as XmlRecord) : null;
}

function getTextValue(value: unknown): string {
    if (typeof value === 'string') return value;

    const record = asRecord(value);
    if (!record) return '';

    for (const key of ['#text', '$text', 'cdata', '_']) {
        const candidate = record[key];
        if (typeof candidate === 'string') return candidate;
    }

    return '';
}

function getLinkValue(value: unknown): string {
    if (typeof value === 'string') return value;

    if (Array.isArray(value)) {
        for (const entry of value) {
            const link = getLinkValue(entry);
            if (link) return link;
        }
        return '';
    }

    const record = asRecord(value);
    if (!record) return '';

    if (typeof record.href === 'string') return record.href;
    return getTextValue(record);
}

function isRedirectLike(value: unknown): value is { status: number; location: string } {
    const record = asRecord(value);
    return record !== null && typeof record.status === 'number' && typeof record.location === 'string';
}

function toArray<T>(value: T | T[] | undefined): T[] {
    if (Array.isArray(value)) return value;
    return value !== undefined ? [value] : [];
}

function parseDate(value: unknown): string | undefined {
    if (!value) return undefined;

    const dateValue =
        typeof value === 'string' || typeof value === 'number' || value instanceof Date
            ? value
            : getTextValue(value);
    if (!dateValue) return undefined;

    const d = new Date(dateValue);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function normalizeFeed(text: string): NormalizedFeed {
    const parsed = asRecord(xmlParser.parse(cleanupMalformedXml(text))) ?? {};
    const rss = asRecord(parsed.rss);
    const channel = rss?.channel ?? parsed.feed ?? parsed.rdf;
    const root = (Array.isArray(channel) ? asRecord(channel[0]) : asRecord(channel)) ?? {};

    const itemsRaw = root.item || root.entry || [];
    const items = toArray(itemsRaw).map((itemRaw): NormalizedFeedItem => {
        const item = asRecord(itemRaw) ?? {};
        const linkValue = item.link;
        const link = getLinkValue(linkValue);

        const contentEncoded =
            item['content:encoded'] ??
            (asRecord(item.content)?.['#text'] ??
                asRecord(item.content)?.['$text'] ??
                asRecord(item.content)?.['cdata']) ??
            item.content;

        const summary =
            item.description ??
            (asRecord(item.summary)?.['#text'] ?? asRecord(item.summary)?.['$text']) ??
            item.summary ??
            '';
        const summaryText = typeof summary === 'string' ? summary : '';
        const contentText = typeof contentEncoded === 'string' ? contentEncoded : summaryText;

        const pubDate = item.pubDate || item.published || item.updated;
        const isoDate = parseDate(item.isoDate || pubDate);

        return {
            title: getTextValue(item.title),
            link,
            guid: getTextValue(item.guid) || getTextValue(item.id),
            pubDate: typeof pubDate === 'string' ? pubDate : '',
            isoDate: isoDate ?? '',
            dateEstimated: isoDate ? undefined : true,
            'content:encoded': typeof contentEncoded === 'string' ? contentEncoded : '',
            content: contentText,
            summary: summaryText,
            'dc:creator': getTextValue(item['dc:creator']) || getTextValue(item.creator) || getTextValue(item.author),
            author: getTextValue(item.author) || getTextValue(item['dc:creator'])
        };
    });

    return {
        title: getTextValue(root.title),
        link: getLinkValue(root.link),
        description: getTextValue(root.description) || getTextValue(root.subtitle),
        items
    };
}

async function readBodyWithCap(response: Response): Promise<string> {
    if (!response.body) return response.text();

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            total += value.byteLength;
            if (total > MAX_FEED_RESPONSE_BYTES) {
                await reader.cancel();
                throw httpError(413, 'Feed response too large');
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
}

// Raw mode body read: same 2MB cap as JSON mode. Fall back to text() (e.g. a
// body-less mocked/204 response) while still enforcing the byte cap there.
async function readRawBodyWithCap(response: Response): Promise<string> {
    if (!response.body) {
        const text = await response.text();
        if (new TextEncoder().encode(text).byteLength > MAX_FEED_RESPONSE_BYTES) {
            throw httpError(413, 'Feed response too large');
        }
        return text;
    }
    return readBodyWithCap(response);
}

export const GET: RequestHandler = async ({ url, getClientAddress, request }) => {
    // 1. Rate Limiting Check
    try {
        const ip = getClientAddress();
        const now = Date.now();
        const entry = rateLimit.get(ip);
        if (!entry || entry.resetTime < now) {
            rateLimit.set(ip, { count: 1, resetTime: now + RATE_LIMIT_WINDOW });
        } else if (entry.count >= RATE_LIMIT_MAX) {
            throw httpError(429, 'Too many requests');
        } else {
            entry.count++;
        }
    } catch (e) {
        // getClientAddress might throw if adapter-node is misconfigured, fail open but warn
        if (isHttpError(e)) throw e;
        logger.warn('Could not determine client IP for rate limiting');
    }

    const feedUrl = url.searchParams.get('url');
    const refresh = url.searchParams.get('refresh') === 'true';

    if (!feedUrl) {
        throw httpError(400, 'Missing url parameter');
    }

    // 2. SSRF Protection
    if (!isSafeUrl(feedUrl)) {
        logger.warn(`[fetch-feed] Blocked attempt to fetch unsafe URL: ${feedUrl}`);
        throw httpError(403, 'Fetching this URL is forbidden for security reasons.');
    }

    // Raw mode (?raw=1): pass an archive snapshot body straight through, never the
    // JSON feed shape. Rate limiting and isSafeUrl above apply exactly as in JSON
    // mode; the hostname allowlist below is the additional SSRF boundary here.
    if (url.searchParams.get('raw') === '1') {
        const rawTextResponse = (body: string, status: number): Response => {
            const headers: Record<string, string> = {
                'Content-Type': 'text/plain; charset=utf-8',
                // Snapshots are immutable-ish, but no-store avoids pinning an
                // upstream error or partial body in a shared/browser cache.
                'Cache-Control': 'no-store'
            };
            addCorsHeaders(headers, request, url.origin);
            return new Response(body, { status, headers });
        };

        if (!isAllowedRawProxyHost(feedUrl)) {
            logger.warn(`[fetch-feed raw] Blocked attempt to proxy disallowed host: ${feedUrl}`);
            return rawTextResponse('Forbidden: raw proxy host not allowed', 403);
        }

        let upstream: Response;
        try {
            upstream = await fetchWithValidatedRedirects(feedUrl, (u) => isSafeUrl(u) && isAllowedRawProxyHost(u), RAW_PROXY_TIMEOUT_MS);
        } catch (err: unknown) {
            const name = err instanceof Error ? err.name : undefined;
            logger.error(`[fetch-feed raw] Failed to fetch ${feedUrl}`, err, 'fetch-feed');
            if (isHttpError(err)) {
                return rawTextResponse(err.body?.message ?? 'Request failed', err.status);
            }
            if (name === 'AbortError' || name === 'TimeoutError') {
                return rawTextResponse(`Feed request timeout after ${RAW_PROXY_TIMEOUT_MS / 1000} seconds`, 504);
            }
            return rawTextResponse(`Failed to fetch feed: ${err instanceof Error ? err.message : String(err)}`, 502);
        }

        let body: string;
        try {
            // Same 2MB cap as JSON mode: abort/stream-cancel past the cap => 413,
            // taking precedence over any upstream status pass-through.
            body = await readRawBodyWithCap(upstream);
        } catch (err: unknown) {
            if (isHttpError(err) && err.status === 413) {
                return rawTextResponse('Feed response too large', 413);
            }
            logger.error(`[fetch-feed raw] Failed to read response for ${feedUrl}`, err, 'fetch-feed');
            return rawTextResponse(`Failed to fetch feed: ${err instanceof Error ? err.message : String(err)}`, 502);
        }

        const headers: Record<string, string> = {
            'Content-Type': rawContentType(upstream.headers.get('content-type')),
            'Cache-Control': 'no-store'
        };
        addCorsHeaders(headers, request, url.origin);

        const status = upstream.status >= 100 && upstream.status <= 599 ? upstream.status : 502;
        const nullBodyStatus = status === 204 || status === 205 || status === 304;
        return new Response(nullBodyStatus ? null : body, { status, headers });
    }

    try {
        const response = await fetchWithValidatedRedirects(feedUrl, (u) => isSafeUrl(u), RSS_CONFIG.FETCH_TIMEOUT_MS, {
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*;q=0.9',
            ...(refresh ? { 'Cache-Control': 'no-cache' } : {})
        });

        if (!response.ok) {
            throw httpError(response.status, `Feed returned ${response.status}`);
        }

        const text = await readBodyWithCap(response);
        let feedData;
        try {
            feedData = normalizeFeed(text);
        } catch (parseErr: unknown) {
            logger.error(`Parse error for ${feedUrl}`, parseErr, 'fetch-feed');
            throw httpError(502, `Failed to parse feed: ${parseErr instanceof Error ? parseErr.message : 'Unknown error'}`);
        }

        const headers: Record<string, string> = {
            'Content-Type': 'application/json; charset=utf-8'
        };

        // 3. CORS Protection
        addCorsHeaders(headers, request, url.origin);

        if (!refresh) {
            headers['Cache-Control'] = `max-age=${API_CONFIG.CACHE_MAX_AGE}`;
        } else {
            headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
        }

        return new Response(JSON.stringify(feedData), { headers });
    } catch (err: unknown) {
        if (isHttpError(err) || isRedirectLike(err)) {
            throw err;
        }

        const message = err instanceof Error ? err.message : String(err);
        const name = err instanceof Error ? err.name : undefined;

        logger.error(`Failed to fetch feed ${feedUrl}`, err, 'fetch-feed');

        if (name === 'AbortError' || name === 'TimeoutError') {
            throw httpError(504, `Feed request timeout after ${RSS_CONFIG.FETCH_TIMEOUT_MS / 1000} seconds`);
        }

        throw httpError(502, `Failed to fetch feed: ${message}`);
    }
};
