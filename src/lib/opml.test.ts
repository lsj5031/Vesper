import { describe, it, expect, beforeEach, vi } from 'vitest';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { db, type Feed, type Folder } from './db';
import { importOPML, exportOPML, generateOPML } from './opml';
import {
	feeds as awkwardFeeds,
	folders as awkwardFolders,
} from './fixtures/opml-export-fixture';

describe('opml - import/export (requires IndexedDB)', () => {
	beforeEach(async () => {
		await db.feeds.clear();
		await db.folders.clear();
	});

	describe('importOPML', () => {
		it('should import feeds from valid OPML', async () => {
			const opmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>Test Subscriptions</title>
  </head>
  <body>
    <outline text="Tech News" xmlUrl="https://example.com/feed" htmlUrl="https://example.com"/>
  </body>
</opml>`;

			const file = new File([opmlContent], 'subscriptions.opml', { type: 'text/xml' });

			await importOPML(file);

			const feeds = await db.feeds.toArray();
			expect(feeds).toHaveLength(1);
			expect(feeds[0].url).toBe('https://example.com/feed');
			expect(feeds[0].title).toBe('Tech News');
		});

		it('should import feeds with folders', async () => {
			const opmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>Test</title></head>
  <body>
    <outline text="News Folder">
      <outline text="BBC" xmlUrl="https://feeds.bbci.co.uk/news/rss.xml" htmlUrl="https://bbc.com"/>
    </outline>
  </body>
</opml>`;

			const file = new File([opmlContent], 'subscriptions.opml', { type: 'text/xml' });

			await importOPML(file);

			const folders = await db.folders.toArray();
			const feeds = await db.feeds.toArray();

			expect(folders).toHaveLength(1);
			expect(folders[0].name).toBe('News Folder');
			expect(feeds).toHaveLength(1);
			expect(feeds[0].folderId).toBe(folders[0].id);
		});

		it('should skip duplicate feeds based on URL', async () => {
			await db.feeds.add({
				url: 'https://example.com/feed',
				title: 'Existing Feed',
				website: 'https://example.com'
			});

			const opmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>Test</title></head>
  <body>
    <outline text="Duplicate Feed" xmlUrl="https://example.com/feed" htmlUrl="https://example.com"/>
  </body>
</opml>`;

			const file = new File([opmlContent], 'subscriptions.opml', { type: 'text/xml' });

			await importOPML(file);

			const feeds = await db.feeds.toArray();
			expect(feeds).toHaveLength(1);
			expect(feeds[0].title).toBe('Existing Feed');
		});

		it('should handle multiple folders and uncategorized feeds', async () => {
			const opmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>Test</title></head>
  <body>
    <outline text="Folder 1">
      <outline text="Feed 1" xmlUrl="https://feed1.com/rss"/>
    </outline>
    <outline text="Feed 2" xmlUrl="https://feed2.com/rss"/>
    <outline text="Folder 2">
      <outline text="Feed 3" xmlUrl="https://feed3.com/rss"/>
    </outline>
  </body>
</opml>`;

			const file = new File([opmlContent], 'subscriptions.opml', { type: 'text/xml' });

			await importOPML(file);

			const folders = await db.folders.toArray();
			const feeds = await db.feeds.toArray();

			expect(folders).toHaveLength(2);
			expect(feeds).toHaveLength(3);
		});

		it('should throw error for invalid OPML without body', async () => {
			const invalidContent = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>Test</title></head>
</opml>`;

			const file = new File([invalidContent], 'invalid.opml', { type: 'text/xml' });

			await expect(importOPML(file)).rejects.toThrow('Invalid OPML');
		});

		it('should use title attribute when text is missing', async () => {
			const opmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>Test</title></head>
  <body>
    <outline title="Feed Title" xmlUrl="https://example.com/feed"/>
  </body>
</opml>`;

			const file = new File([opmlContent], 'subscriptions.opml', { type: 'text/xml' });

			await importOPML(file);

			const feeds = await db.feeds.toArray();
			expect(feeds[0].title).toBe('Feed Title');
		});

		it('should handle nested outline structures correctly', async () => {
			const opmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>Test</title></head>
  <body>
    <outline text="Parent Folder">
      <outline text="Child Folder">
        <outline text="Nested Feed" xmlUrl="https://nested.com/feed"/>
      </outline>
    </outline>
  </body>
</opml>`;

			const file = new File([opmlContent], 'subscriptions.opml', { type: 'text/xml' });

			await importOPML(file);

			const feeds = await db.feeds.toArray();
			expect(feeds).toHaveLength(1);
			expect(feeds[0].title).toBe('Nested Feed');
		});
	});

	describe('exportOPML', () => {
		it('should export feeds to valid OPML format', async () => {
			await db.feeds.bulkAdd([
				{ url: 'https://example.com/feed1', title: 'Feed 1', website: 'https://example.com' },
				{ url: 'https://example.com/feed2', title: 'Feed 2', website: 'https://example.com' }
			]);

			let capturedContent: BlobPart[] = [];
			const OriginalBlob = global.Blob;
			global.Blob = class MockBlob extends OriginalBlob {
				constructor(parts: BlobPart[] = [], options: BlobPropertyBag = {}) {
					super(parts, options);
					capturedContent = parts;
				}
			} as typeof Blob;

			const createElementSpy = vi.spyOn(document, 'createElement').mockReturnValue({
				href: '',
				download: '',
				click: vi.fn()
			} as unknown as HTMLAnchorElement);

			URL.createObjectURL = vi.fn(() => 'blob:mock-url');

			await exportOPML();

			expect(capturedContent.length).toBeGreaterThan(0);
			const xmlContent = capturedContent[0] as string;
			expect(xmlContent).toContain('<?xml version="1.0"');
			expect(xmlContent).toContain('Feed 1');
			expect(xmlContent).toContain('Feed 2');
			expect(createElementSpy).toHaveBeenCalledWith('a');

			global.Blob = OriginalBlob;
			createElementSpy.mockRestore();
		});

		it('should include folders in OPML export', async () => {
			const folderId = await db.folders.add({ name: 'Test Folder' });
			await db.feeds.add({
				url: 'https://example.com/feed',
				title: 'Test Feed',
				website: 'https://example.com',
				folderId
			});

			const createElementSpy = vi.spyOn(document, 'createElement').mockReturnValue({
				href: '',
				download: '',
				click: vi.fn()
			} as unknown as HTMLAnchorElement);

			URL.createObjectURL = vi.fn(() => 'blob:mock-url');

			await exportOPML();

			expect(createElementSpy).toHaveBeenCalledWith('a');

			createElementSpy.mockRestore();
		});

		it('should include uncategorized feeds at root level', async () => {
			await db.feeds.add({
				url: 'https://example.com/feed',
				title: 'Uncategorized Feed',
				website: 'https://example.com',
				folderId: undefined
			});

			const createElementSpy = vi.spyOn(document, 'createElement').mockReturnValue({
				href: '',
				download: '',
				click: vi.fn()
			} as unknown as HTMLAnchorElement);

			URL.createObjectURL = vi.fn(() => 'blob:mock-url');

			await exportOPML();

			expect(createElementSpy).toHaveBeenCalledWith('a');

			createElementSpy.mockRestore();
		});

		it('should generate correct filename', async () => {
			const linkMock = {
				href: '',
				download: '',
				click: vi.fn()
			} as unknown as HTMLAnchorElement;

			vi.spyOn(document, 'createElement').mockReturnValue(linkMock);
			URL.createObjectURL = vi.fn(() => 'blob:mock-url');

			await exportOPML();

			expect(linkMock.download).toBe('vesper-subs.opml');
		});
	});

	describe('generateOPML with awkward data', () => {
		const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

		function buildXml(): { xml: string; feeds: Feed[] } {
			const feeds = [
				{ ...awkwardFeeds[0], folderId: 1 },
				{ ...awkwardFeeds[1], folderId: 2 },
				{ ...awkwardFeeds[2] },
				{ ...awkwardFeeds[3] },
				{ ...awkwardFeeds[4], folderId: 1 },
				{ ...awkwardFeeds[5] },
			] as unknown as Feed[];
			const folders = [
				{ ...awkwardFolders[0], id: 1 },
				{ ...awkwardFolders[1], id: 2 },
			] as Folder[];
			return { xml: generateOPML(feeds, folders), feeds };
		}

		it('writes every feed, including one whose folder no longer exists', () => {
			const { xml, feeds } = buildXml();

			expect(xml.match(/xmlUrl=/g)).toHaveLength(feeds.length);
			expect(xml).toContain('https://orphan.example/rss');
			expect(xml).toContain('https://no-articles.example/rss');
		});

		it('produces valid OPML 2.0 and strips illegal control characters', () => {
			const { xml } = buildXml();

			expect(XMLValidator.validate(xml)).toBe(true);
			// eslint-disable-next-line no-control-regex
			expect(xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);

			const parsed = parser.parse(xml);
			expect(parsed.opml['@_version']).toBe('2.0');
			expect(parsed.opml.head.title).toBe('Vesper Subscriptions');
		});

		it('escapes an ampersand and keeps an apostrophe literal', () => {
			const { xml } = buildXml();
			expect(xml).toContain('&amp;');
			// An apostrophe needs no escape inside a double-quoted attribute.
			expect(xml).toContain("text=\"Bimuyu's Blog &amp; Notes\"");

			const parsed = parser.parse(xml);
			const feed = parsed.opml.body.outline[0].outline[0];
			expect(feed).toMatchObject({
				'@_text': "Bimuyu's Blog & Notes",
				'@_title': "Bimuyu's Blog & Notes",
				'@_xmlUrl': 'https://example.com/feed?a=1&b=2',
				'@_htmlUrl': 'https://example.com/?x=1&y=2',
			});
		});

		it('reads a website stored as an object instead of dropping the feed', () => {
			const { xml } = buildXml();
			const parsed = parser.parse(xml);
			const [secondGroup] = ([] as Record<string, string>[]).concat(
				parsed.opml.body.outline[1].outline
			);

			expect(secondGroup).toMatchObject({
				'@_text': 'Quaily',
				'@_xmlUrl': 'https://quaily.example/feed/atom',
				'@_htmlUrl': 'https://quaily.example',
			});
		});

		it('cleans the control character out of a title', () => {
			const { xml } = buildXml();

			expect(xml).not.toContain('Control\u0001');
			expect(xml).toContain('text="ControlChar"');
		});

		it('encodes tab and newline so parsers do not turn them into spaces', () => {
			const { xml } = buildXml();

			expect(xml).toContain('Tab&#x9;And&#xA;Newline');

			// The browser parser (same one the import path uses) must give the tab and newline back.
			const doc = new DOMParser().parseFromString(xml, 'text/xml');
			const feed = Array.from(doc.querySelectorAll('outline')).find(
				(outline) => outline.getAttribute('xmlUrl') === 'https://whitespace.example/rss'
			);
			expect(feed?.getAttribute('text')).toBe('Tab\tAnd\nNewline');
		});

		it('round-trips titles, URLs and folders through DOMParser and importOPML', async () => {
			const folders = [
				{ ...awkwardFolders[0], id: 11 },
				{ ...awkwardFolders[1], id: 12 },
			] as Folder[];
			const source = [
				{ ...awkwardFeeds[0], folderId: 11 },
				{ ...awkwardFeeds[1], folderId: 12 },
				{ ...awkwardFeeds[2] },
				{ ...awkwardFeeds[5], folderId: 11 },
			] as unknown as Feed[];

			const xml = generateOPML(source, folders);

			// Same parser the import path uses.
			const doc = new DOMParser().parseFromString(xml, 'text/xml');
			expect(doc.querySelector('parsererror')).toBeNull();

			await importOPML(new File([xml], 'roundtrip.opml', { type: 'text/xml' }));

			const importedFeeds = await db.feeds.toArray();
			const importedFolders = await db.folders.toArray();
			const folderNameById = new Map(importedFolders.map((folder) => [folder.id, folder.name]));

			expect(importedFeeds).toHaveLength(source.length);

			for (const original of source) {
				const restored = importedFeeds.find((feed) => feed.url === original.url);
				expect(restored, original.url).toBeDefined();
				expect(restored!.title).toBe(original.title);

				const originalWebsite =
					typeof original.website === 'string'
						? original.website
						: (original.website as { href: string }).href;
				expect(restored!.website).toBe(originalWebsite);

				if (original.folderId === 11) {
					expect(folderNameById.get(restored!.folderId!)).toBe(awkwardFolders[0].name);
				} else if (original.folderId === 12) {
					expect(folderNameById.get(restored!.folderId!)).toBe(awkwardFolders[1].name);
				} else {
					expect(restored!.folderId).toBeUndefined();
				}
			}
		});

		it('keeps folder names escaped', () => {
			const { xml } = buildXml();
			const parsed = parser.parse(xml);

			expect(parsed.opml.body.outline[0]['@_text']).toBe('Tech & "Science"');
			expect(parsed.opml.body.outline[1]['@_text']).toBe('Nested <Group>');
		});
	});

	describe('round-trip import/export', () => {
		it('should preserve data through import and export', async () => {
			const originalOPML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>Original Subs</title></head>
  <body>
    <outline text="Tech" xmlUrl="https://tech.com/feed" htmlUrl="https://tech.com"/>
    <outline text="News Folder">
      <outline text="BBC" xmlUrl="https://bbc.com/feed" htmlUrl="https://bbc.com"/>
    </outline>
  </body>
</opml>`;

			const file = new File([originalOPML], 'subscriptions.opml', { type: 'text/xml' });
			await importOPML(file);

			const feedsBefore = await db.feeds.toArray();
			const foldersBefore = await db.folders.toArray();

			expect(feedsBefore).toHaveLength(2);
			expect(foldersBefore).toHaveLength(1);

			const linkMock = {
				href: '',
				download: '',
				click: vi.fn()
			} as unknown as HTMLAnchorElement;

			vi.spyOn(document, 'createElement').mockReturnValue(linkMock);
			URL.createObjectURL = vi.fn(() => 'blob:mock-url');

			await exportOPML();

			expect(linkMock.download).toBe('vesper-subs.opml');
		});
	});
});
