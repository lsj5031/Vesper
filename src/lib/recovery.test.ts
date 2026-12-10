import { describe, it, expect } from 'vitest';
import { buildPagedUrls, waybackVariants, cdxQueryUrl, parseWarcPayload, extractArchiveTodayXml, isGapCovered, recoveryCooldownActive } from './recovery';

describe('buildPagedUrls', () => {
    it('adds paged=2..5 preserving existing query', () => {
        const urls = buildPagedUrls('https://example.com/feed?foo=bar&x=1');
        expect(urls).toHaveLength(4);
        expect(urls[0]).toContain('paged=2');
        expect(urls[0]).toContain('foo=bar');
        expect(urls[3]).toContain('paged=5');
    });
    it('starts after existing paged param', () => {
        const urls = buildPagedUrls('https://example.com/feed?paged=3&foo=bar', 5);
        expect(urls).toHaveLength(2);
        expect(urls[0]).toContain('paged=4');
        expect(urls[1]).toContain('paged=5');
        expect(urls[0]).toContain('foo=bar');
    });
    it('respects maxPage and invalid url', () => {
        expect(buildPagedUrls('https://e.com/feed', 2)).toHaveLength(1);
        expect(buildPagedUrls('not a url')).toEqual([]);
    });
});

describe('waybackVariants', () => {
    it('original, slash toggled, scheme swapped, deduped', () => {
        const v = waybackVariants('https://example.com/feed');
        expect(v[0]).toBe('https://example.com/feed');
        expect(v).toContain('https://example.com/feed/');
        expect(v).toContain('http://example.com/feed');
        expect(new Set(v).size).toBe(v.length);
    });
    it('strips trailing slash variant', () => {
        const v = waybackVariants('http://example.com/feed/');
        expect(v).toContain('http://example.com/feed');
        expect(v).toContain('https://example.com/feed/');
    });
});

describe('cdxQueryUrl', () => {
    it('encodes url and yyyymmdd dates', () => {
        const u = cdxQueryUrl('https://example.com/feed?a=b&c=d', '2026-01-01T00:00:00.000Z', '2026-02-03T00:00:00.000Z');
        expect(u).toContain('url=' + encodeURIComponent('https://example.com/feed?a=b&c=d'));
        expect(u).toContain('from=20260101');
        expect(u).toContain('to=20260203');
        expect(u).toContain('output=json');
        expect(u).toContain('filter=statuscode:200');
        expect(u).toContain('collapse=timestamp:8');
    });
});

describe('parseWarcPayload', () => {
    it('extracts xml after http headers inside warc, strips trailer', () => {
        const xml = '<?xml version="1.0"?><rss version="2.0"><channel><title>T</title></channel></rss>';
        const warc = 'WARC/1.0\r\nContent-Type: application/warc-record\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: text/xml\r\n\r\n' + xml + '\r\nWARC-TRAILER-LINE\r\n';
        expect(parseWarcPayload(warc)).toBe(xml);
    });
    it('finds rss without xml decl', () => {
        const rss = '<rss><channel></channel></rss>';
        expect(parseWarcPayload('HTTP/1.1 200 OK\r\n\r\n' + rss + 'trailer')).toBe(rss);
    });
    it('returns empty when no xml payload', () => {
        expect(parseWarcPayload('WARC/1.0\r\n\r\nno feed here')).toBe('');
        expect(parseWarcPayload('')).toBe('');
    });
    it('handles atom feed end tag', () => {
        const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title></feed>';
        expect(parseWarcPayload('<?xml version="1.0"?>' + atom + '\n\n\r\nDONE')).toBe('<?xml version="1.0"?>' + atom);
    });
});

describe('extractArchiveTodayXml', () => {
    it('unescapes entities in pre block', () => {
        const html = '<html><pre class="x">&lt;?xml version=&quot;1.0&quot;?&gt;&lt;rss&gt;&lt;channel&gt;&lt;/channel&gt;&lt;/rss&gt;</pre></html>';
        const out = extractArchiveTodayXml(html);
        expect(out).toContain('<?xml');
        expect(out).toContain('<rss>');
        expect(out).not.toContain('&lt;');
    });
    it('returns empty for non-xml pre and missing pre', () => {
        expect(extractArchiveTodayXml('<pre>just plain text</pre>')).toBe('');
        expect(extractArchiveTodayXml('<div>no pre</div>')).toBe('');
        expect(extractArchiveTodayXml('')).toBe('');
    });
    it('decodes amp and apostrophe', () => {
        const out = extractArchiveTodayXml('<pre>&lt;a&gt;fish &amp; chips &#39;x&#39;</pre>');
        expect(out).toBe('<a>fish & chips \'x\'');
    });
});

describe('isGapCovered', () => {
    it('boundaries', () => {
        expect(isGapCovered('2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')).toBe(true);
        expect(isGapCovered('2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z')).toBe(true);
        expect(isGapCovered('2026-01-03T00:00:00.000Z', '2026-01-02T00:00:00.000Z')).toBe(false);
        expect(isGapCovered(undefined, '2026-01-02T00:00:00.000Z')).toBe(false);
        expect(isGapCovered('2026-01-01T00:00:00.000Z', undefined)).toBe(false);
        expect(isGapCovered(undefined, undefined)).toBe(false);
    });
});
describe('recoveryCooldownActive', () => {
    const detected = 1_000_000_000;
    const hour = 60 * 60 * 1000;
    it('no attempt yet -> not cooling down', () => {
        expect(recoveryCooldownActive(undefined, detected, detected)).toBe(false);
    });
    it('attempt before this gap was detected -> not cooling down', () => {
        expect(recoveryCooldownActive(detected - hour, detected, detected + hour)).toBe(false);
    });
    it('attempt 1h ago for current gap -> cooling down', () => {
        expect(recoveryCooldownActive(detected, detected, detected + hour)).toBe(true);
    });
    it('attempt 25h ago -> cooldown expired, retry allowed', () => {
        expect(recoveryCooldownActive(detected, detected, detected + 25 * hour)).toBe(false);
    });
    it('exactly at cooldown boundary -> expired', () => {
        expect(recoveryCooldownActive(detected, detected, detected + 24 * hour)).toBe(false);
    });
});
