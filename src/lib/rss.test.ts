import { describe, it, expect, vi } from "vitest";

// rss.ts imports UI stores, which pull in Skeleton (.svelte components that
// vitest cannot load here). The pure helpers under test don't need them.
vi.mock("./stores", async () => {
    const { writable } = await import("svelte/store");
    return {
        refreshProgress: writable(null),
        userSettings: writable({}),
    };
});

import { detectFeedGap, parseFeedXml, type FeedGapInput } from "./rss";

const BASE: FeedGapInput = {
    incomingGuids: ["new-1", "new-2"],
    existingGuids: new Set(["old-1", "old-2"]),
    windowSize: 20,
    prevWindowSize: 20,
    baselineCount: 50,
    incomingMinRealIsoDate: "2026-01-10T00:00:00.000Z",
    storedNewestIsoDate: "2026-01-01T00:00:00.000Z",
};

describe("detectFeedGap", () => {
    it("returns false with no baseline", () => {
        expect(detectFeedGap({ ...BASE, baselineCount: 0 })).toBe(false);
    });

    it("returns false when an incoming guid overlaps existing", () => {
        expect(
            detectFeedGap({ ...BASE, incomingGuids: ["new-1", "old-1"] })
        ).toBe(false);
    });

    it("returns false when the window shrank", () => {
        expect(detectFeedGap({ ...BASE, windowSize: 10, prevWindowSize: 20 })).toBe(false);
    });

    it("returns true for disjoint window entirely after stored newest", () => {
        expect(detectFeedGap(BASE)).toBe(true);
        expect(detectFeedGap({ ...BASE, prevWindowSize: undefined })).toBe(true);
    });

    it("returns false when incoming min date is not after stored newest", () => {
        expect(
            detectFeedGap({ ...BASE, incomingMinRealIsoDate: "2026-01-01T00:00:00.000Z" })
        ).toBe(false);
        expect(
            detectFeedGap({ ...BASE, incomingMinRealIsoDate: "2025-12-31T00:00:00.000Z" })
        ).toBe(false);
    });

    it("returns false when either date is missing", () => {
        expect(detectFeedGap({ ...BASE, incomingMinRealIsoDate: undefined })).toBe(false);
        expect(detectFeedGap({ ...BASE, storedNewestIsoDate: undefined })).toBe(false);
    });
});

describe("parseFeedXml dateEstimated", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Example</title>
    <link>https://example.com/</link>
    <description>Example feed</description>
    <item>
      <title>Dated</title>
      <link>https://example.com/dated</link>
      <guid>dated-1</guid>
      <pubDate>Wed, 01 Jan 2026 00:00:00 GMT</pubDate>
      <description>Dated item</description>
    </item>
    <item>
      <title>Dateless</title>
      <link>https://example.com/dateless</link>
      <guid>dateless-1</guid>
      <description>Item without a date</description>
    </item>
    <item>
      <title>Bad date</title>
      <link>https://example.com/bad-date</link>
      <guid>bad-date-1</guid>
      <pubDate>not-a-date</pubDate>
      <description>Item with an invalid date</description>
    </item>
  </channel>
</rss>`;

    it("marks dateless and invalid-date items as estimated, dated items as not", () => {
        const feed = parseFeedXml(xml);
        const byGuid = new Map(feed.items.map((item) => [item.guid, item]));

        expect(byGuid.get("dated-1")?.dateEstimated).toBeFalsy();
        expect(byGuid.get("dated-1")?.isoDate).toBe("2026-01-01T00:00:00.000Z");

        expect(byGuid.get("dateless-1")?.dateEstimated).toBe(true);
        expect(byGuid.get("dateless-1")?.isoDate).toBeTruthy();

        expect(byGuid.get("bad-date-1")?.dateEstimated).toBe(true);
        expect(byGuid.get("bad-date-1")?.isoDate).toBeTruthy();
    });
});
