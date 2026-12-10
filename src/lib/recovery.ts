// Pure helpers for automatic feed-gap recovery (no network, no DB).

export function buildPagedUrls(feedUrl: string, maxPage = 5): string[] {
    let parsed: URL;
    try { parsed = new URL(feedUrl); } catch { return []; }
    const existing = Number(parsed.searchParams.get('paged'));
    const start = Number.isFinite(existing) && existing >= 1 ? Math.floor(existing) + 1 : 2;
    const urls: string[] = [];
    for (let n = start; n <= maxPage; n++) {
        const clone = new URL(parsed.toString());
        clone.searchParams.set('paged', String(n));
        urls.push(clone.toString());
    }
    return urls;
}

export function waybackVariants(url: string): string[] {
    const out: string[] = [];
    const push = (v: string) => { if (v && !out.includes(v)) out.push(v); };
    push(url);
    try {
        const u = new URL(url);
        const toggled = new URL(u.toString());
        toggled.pathname = u.pathname.endsWith('/') ? u.pathname.replace(/\/+$/, '') || '/' : u.pathname + '/';
        push(toggled.toString());
        const swapped = new URL(u.toString());
        swapped.protocol = u.protocol === 'https:' ? 'http:' : 'https:';
        push(swapped.toString());
    } catch {
        push(url.endsWith('/') ? url.replace(/\/+$/, '') : url + '/');
        if (/^https:\/\//i.test(url)) push(url.replace(/^https:\/\//i, 'http://'));
        else if (/^http:\/\//i.test(url)) push(url.replace(/^http:\/\//i, 'https://'));
    }
    return out;
}

function toYmd(iso: string): string {
    return String(iso).replace(/[^0-9]/g, '').slice(0, 8);
}

export function cdxQueryUrl(variant: string, fromIso: string, toIso: string): string {
    return 'https://web.archive.org/cdx/search/cdx?url=' + encodeURIComponent(variant) + '&from=' + toYmd(fromIso) + '&to=' + toYmd(toIso) + '&output=json&fl=timestamp&filter=statuscode:200&collapse=timestamp:8';
}

export function parseWarcPayload(text: string): string {
    if (!text) return '';
    const headerEnd = text.indexOf('\r\n\r\n');
    const searchFrom = headerEnd >= 0 ? headerEnd + 4 : 0;
    const haystacks = [text.slice(searchFrom), text];
    for (const hay of haystacks) {
        const lower = hay.toLowerCase();
        const candidates = [lower.indexOf('<?xml'), lower.indexOf('<rss'), lower.indexOf('<feed')].filter((i) => i >= 0);
        if (candidates.length === 0) continue;
        let payload = hay.slice(Math.min(...candidates));
        const rssEnd = payload.lastIndexOf('</rss>');
        const feedEnd = payload.lastIndexOf('</feed>');
        const end = Math.max(rssEnd >= 0 ? rssEnd + '</rss>'.length : -1, feedEnd >= 0 ? feedEnd + '</feed>'.length : -1);
        if (end > 0) payload = payload.slice(0, end);
        return payload.trim();
    }
    return '';
}

const ENTITY_MAP: Record<string, string> = {
    '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': String.fromCharCode(39), '&#x27;': String.fromCharCode(39),
};

export function extractArchiveTodayXml(html: string): string {
    if (!html) return '';
    const match = html.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
    if (!match) return '';
    let decoded = match[1];
    for (const entity of Object.keys(ENTITY_MAP)) decoded = decoded.split(entity).join(ENTITY_MAP[entity]);
    decoded = decoded.split('&amp;').join('&');
    const trimmed = decoded.trim();
    return trimmed.includes('<') ? trimmed : '';
}

export function isGapCovered(oldestRecoveredIso: string | undefined, gapOlderIso: string | undefined): boolean {
    return !!oldestRecoveredIso && !!gapOlderIso && oldestRecoveredIso <= gapOlderIso;
}

export const RECOVERY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** True while a recovery attempt for the current gap is too recent to retry. */
export function recoveryCooldownActive(
    lastAttemptAt: number | undefined,
    gapDetectedAt: number | undefined,
    now: number = Date.now()
): boolean {
    if (lastAttemptAt === undefined) return false;
    if (gapDetectedAt !== undefined && lastAttemptAt < gapDetectedAt) return false;
    return now - lastAttemptAt < RECOVERY_COOLDOWN_MS;
}
