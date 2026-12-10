import { db, type Feed, type Folder } from './db';
import { logger } from './logger';

// Characters that are not legal in XML 1.0 documents.
// eslint-disable-next-line no-control-regex
const XML_INVALID_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/**
 * Coerces a stored feed field to text.
 * Some feeds store `website` (and rare `title`) as a parsed Atom link object,
 * e.g. { href, rel, type }, so accept a string, a link object, or nothing.
 */
function textValue(value: unknown): string {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        if (typeof record.href === 'string') return record.href;
        if (typeof record.url === 'string') return record.url;
        if (typeof record['#text'] === 'string') return record['#text'];
    }
    return '';
}

function escapeXml(value: unknown): string {
    return textValue(value)
        .replace(XML_INVALID_CHARS, '')
        .replace(/&/g, '&amp;')
        // Parsers normalize literal tab/LF/CR in attributes to spaces; keep them as references.
        .replace(/\t/g, '&#x9;')
        .replace(/\n/g, '&#xA;')
        .replace(/\r/g, '&#xD;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

export interface ImportProgress {
    current: number;
    total: number;
    currentFile: string;
}

/**
 * Imports feeds and folders from an OPML file.
 *
 * Parses the OPML XML structure and adds feeds/folders to the database.
 * Skips feeds that already exist (based on URL).
 *
 * @param file - The OPML file to import
 * @param onProgress - Optional callback to report import progress
 * @throws {Error} If the OPML is invalid (missing body element)
 *
 * @example
 * ```ts
 * const fileInput = document.querySelector('input[type="file"]');
 * await importOPML(fileInput.files[0], (progress) => {
 *     console.log(`Importing ${progress.current}/${progress.total}: ${progress.currentFile}`);
 * });
 * ```
 */
export async function importOPML(file: File, onProgress?: (progress: ImportProgress) => void) {
    const text = await file.text();
    const parser = new DOMParser();
    const xml = parser.parseFromString(text, 'text/xml');
    
    if (xml.querySelector('parsererror')) throw new Error('Invalid OPML: XML parse error');

    const body = xml.querySelector('body');
    if (!body) throw new Error('Invalid OPML: missing body element');

    // First pass: count total items
    const countItems = (node: Element): number => {
        let count = 0;
        for (const child of Array.from(node.children)) {
            if (child.tagName.toLowerCase() === 'outline') {
                const xmlUrl = child.getAttribute('xmlUrl');
                if (xmlUrl) {
                    count++;
                } else {
                    count += countItems(child);
                }
            }
        }
        return count;
    };

    const totalItems = countItems(body);
    let processedItems = 0;

    // Pre-load existing feeds and folders for O(1) lookups
    const existingFeeds = await db.feeds.toArray();
    const existingFeedUrls = new Set(existingFeeds.map(f => f.url));

    const existingFolders = await db.folders.toArray();
    const folderNameToId = new Map<string, number>();
    existingFolders.forEach(f => {
        if (f.id !== undefined) {
            folderNameToId.set(f.name, f.id);
        }
    });

    const processOutline = async (node: Element, parentFolderId?: number) => {
        const xmlUrl = node.getAttribute('xmlUrl');
        const textAttr = node.getAttribute('text') || node.getAttribute('title');

        if (xmlUrl) {
            // It's a feed
            try {
                if (!existingFeedUrls.has(xmlUrl)) {
                    await db.feeds.add({
                        url: xmlUrl,
                        title: textAttr || 'Untitled',
                        website: node.getAttribute('htmlUrl') || '',
                        folderId: parentFolderId
                    });
                    existingFeedUrls.add(xmlUrl);
                }
                processedItems++;
                onProgress?.({
                    current: processedItems,
                    total: totalItems,
                    currentFile: textAttr || 'Untitled'
                });
            } catch (e) {
                logger.error('Failed to import feed', e, 'OPML');
                processedItems++;
                onProgress?.({
                    current: processedItems,
                    total: totalItems,
                    currentFile: textAttr || 'Untitled'
                });
            }
        } else if (Array.from(node.children).some(c => c.tagName.toLowerCase() === 'outline')) {
            // It's likely a folder
            let folderId = parentFolderId;
            if (textAttr) {
                // Create folder
                const existingFolderId = folderNameToId.get(textAttr);
                if (existingFolderId !== undefined) {
                    folderId = existingFolderId;
                } else {
                    const newFolderId = await db.folders.add({ name: textAttr });
                    folderId = newFolderId;
                    if (newFolderId !== undefined) {
                        folderNameToId.set(textAttr, newFolderId);
                    }
                }
            }
            
            // Process children
            for (const child of Array.from(node.children)) {
                if (child.tagName.toLowerCase() === 'outline') {
                    await processOutline(child, folderId);
                }
            }
        }
    };

    const outlines = body.children;
    for (const node of Array.from(outlines)) {
        if (node.tagName.toLowerCase() === 'outline') {
            await processOutline(node);
        }
    }

    onProgress?.({
        current: totalItems,
        total: totalItems,
        currentFile: 'Complete'
    });
}

function feedOutline(feed: Feed, indent: string): string {
    const title = escapeXml(feed.title);
    const xmlUrl = escapeXml(feed.url);
    const htmlUrl = escapeXml(feed.website);
    return `\n${indent}<outline type="rss" text="${title}" title="${title}" xmlUrl="${xmlUrl}" htmlUrl="${htmlUrl}"/>`;
}

/**
 * Builds an OPML 2.0 document for every feed in the given lists.
 *
 * Feeds go inside their folder. Feeds with no folder, or with a folder id
 * that no longer exists, go at the root of the body so no feed is dropped.
 */
export function generateOPML(feeds: readonly Feed[], folders: readonly Folder[]): string {
    let opml = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>Vesper Subscriptions</title>
    <dateCreated>${new Date().toUTCString()}</dateCreated>
  </head>
  <body>`;

    const knownFolderIds = new Set(folders.map((folder) => folder.id));

    for (const folder of folders) {
        // A folder with no stored id cannot own feeds; its feeds fall through to the root.
        if (folder.id === undefined) continue;

        const folderName = escapeXml(folder.name);
        opml += `\n    <outline text="${folderName}" title="${folderName}">`;
        for (const feed of feeds.filter((f) => f.folderId === folder.id)) {
            opml += feedOutline(feed, '      ');
        }
        opml += `\n    </outline>`;
    }

    const rootFeeds = feeds.filter(
        (feed) => feed.folderId === undefined || !knownFolderIds.has(feed.folderId)
    );
    for (const feed of rootFeeds) {
        opml += feedOutline(feed, '    ');
    }

    opml += `\n  </body>\n</opml>`;
    return opml;
}

/**
 * Exports feeds and folders to an OPML file.
 *
 * Generates an OPML XML document from the database and triggers a download.
 * Organizes feeds by folder, with uncategorized feeds at the root level.
 *
 * @example
 * ```ts
 * exportOPML(); // Triggers browser download of vesper-subs.opml
 * ```
 */
export async function exportOPML() {
    const feeds = await db.feeds.toArray();
    const folders = await db.folders.toArray();
    const opml = generateOPML(feeds, folders);
    
    const blob = new Blob([opml], { type: 'text/xml' });
    const url = URL.createObjectURL(blob);
    
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vesper-subs.opml';
    a.click();
    URL.revokeObjectURL(url);
}
