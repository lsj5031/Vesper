<script lang="ts">
import Dexie, { liveQuery, type Observable } from "dexie";
import { onDestroy } from "svelte";
import { fly } from "svelte/transition";
import { quintOut } from "svelte/easing";
import {
    db,
    type Article,
    type Feed,
    deleteFeedData,
    markArticlesAsRead,
    markArticlesAsUnread,
    markFeedAsRead,
} from "../db";
import {
    selectedFeedId,
    selectedArticleId,
    searchQuery,
    refreshProgress,
    themeMode,
    activePane,
    userSettings,
} from "../stores";
import { refreshAllFeeds, syncFeed } from "../rss";
import { formatDistanceToNow } from "date-fns";
import { tokenize } from "../search";
import { logger } from "../logger";
import { showConfirm } from "../confirm";
import { motionDuration, prefersReducedMotion, scrollBehavior } from "../motion";

// TODO(integrator): drop shim once R1 adds Article.recovered/recoveredFrom to db.ts
type RecoveredFields = { recovered?: boolean; recoveredFrom?: string };

function isRecovered(article: Article): boolean {
    return (article as Article & RecoveredFields).recovered === true;
}

function recoveredFrom(article: Article): string | undefined {
    return (article as Article & RecoveredFields).recoveredFrom;
}

let filterStatus: "all" | "unread" = "all";
let selectedIds = new Set<number>();
let selectedVisibleCount = 0;
let visibleIds = new Set<number>();
let selectionMode = false;
let hasSelection = false;
let showActionMenu = false;
let isDark = true;
const MAX_ANIMATED_LIST_ITEMS = 16;

let pageCount = 1;
let articlesTotalStore: Observable<number | undefined> | undefined;
const searchMeta: { total: number | undefined } = { total: undefined };
    function setSearchMeta(total: number | undefined) {
        searchMeta.total = total;
    }
let lastCriteriaKey = "";
let gapFeeds: Feed[] = [];

$: isDark = $themeMode === "dark";

// We need reactive queries for feeds and articles
let articlesStore: Observable<Article[]> | undefined;
const feedsStore = liveQuery(() => db.feeds.toArray());
let feedTitleMap: Record<number, string> = {};

import { ARTICLE_CONFIG } from "../config";

$: {
    const criteriaKey = `${$selectedFeedId}|${filterStatus}|${$searchQuery}`;
    if (criteriaKey !== lastCriteriaKey) {
        lastCriteriaKey = criteriaKey;
        pageCount = 1;
        setSearchMeta(undefined);
    }
}

$: {
    const fid = $selectedFeedId;
    const status = filterStatus;
    const query = $searchQuery;
    const pages = pageCount;
    const limitCount = ARTICLE_CONFIG.MAX_RESULTS * pages;

    articlesStore = liveQuery(async () => {
        // 1. Search takes precedence if active
        const searchTokens = tokenize(query);

        if (searchTokens.length > 0) {
            // Use the longest token first to keep the candidate set as small as possible.
            const [firstToken, ...remainingTokens] = searchTokens.toSorted(
                (left, right) => right.length - left.length
            );

            // Get candidates from DB using index (cap to avoid large in-memory scans)
            const candidateIds = Array.from(
                new Set(
                    (await db.articles
                        .where("words")
                        .startsWith(firstToken)
                        .limit(ARTICLE_CONFIG.MAX_RESULTS * 2 * pages) // allow some headroom before secondary filtering
                        .primaryKeys()) as number[]
                )
            );

            if (candidateIds.length === 0) {
                setSearchMeta(0);
                return [];
            }

            // If we have multiple tokens, we must intersect in memory (or multiple queries)
            // For "apple banana", we got IDs for "apple*". Now filter those candidates.
            // But 'words' index helps us find candidates. To filter further, we need to fetch them.
            // OR we can fetch the full objects now and filter in JS.

            let results = await db.articles
                .where("id")
                .anyOf(candidateIds)
                .toArray();

            results.sort((left, right) => right.isoDate.localeCompare(left.isoDate));

            // Refine results for other tokens in memory
            if (remainingTokens.length > 0) {
                results = results.filter((a) =>
                    remainingTokens.every((t) => a.words?.some((w) => w.startsWith(t)))
                );
            }

            // Apply Feed Filter if not searching globally
            // (Optional: usually search is global. Let's keep it global for now as per typical UX)
            // If you want scoped search, you'd filter `results` by feedId here.

            // Apply Read/Unread filter
            if (status === "unread") {
                results = results.filter((a) => a.read === 0);
            }

            setSearchMeta(results.length);
            return results.slice(0, limitCount);
        }

        if (fid === "all") {
            if (status === "unread") {
                return db.articles
                    .where("[read+isoDate]")
                    .between([0, Dexie.minKey], [0, Dexie.maxKey])
                    .reverse()
                    .limit(limitCount)
                    .toArray();
            }

            return db.articles.orderBy("isoDate").reverse().limit(limitCount).toArray();
        }

        if (fid === "starred") {
            if (status === "unread") {
                return db.articles
                    .where("[starred+read+isoDate]")
                    .between([1, 0, Dexie.minKey], [1, 0, Dexie.maxKey])
                    .reverse()
                    .limit(limitCount)
                    .toArray();
            }

            return db.articles
                .where("[starred+isoDate]")
                .between([1, Dexie.minKey], [1, Dexie.maxKey])
                .reverse()
                .limit(limitCount)
                .toArray();
        }

        if (typeof fid === "number") {
            if (status === "unread") {
                return db.articles
                    .where("[feedId+read+isoDate]")
                    .between([fid, 0, Dexie.minKey], [fid, 0, Dexie.maxKey])
                    .reverse()
                    .limit(limitCount)
                    .toArray();
            }

            return db.articles
                .where("[feedId+isoDate]")
                .between([fid, Dexie.minKey], [fid, Dexie.maxKey])
                .reverse()
                .limit(limitCount)
                .toArray();
        }

        return [];
    });
}

$: {
    const fid = $selectedFeedId;
    const status = filterStatus;
    const query = $searchQuery;

    articlesTotalStore = liveQuery(async () => {
        if (tokenize(query).length > 0) {
            return undefined;
        }

        if (fid === "all") {
            if (status === "unread") {
                return db.articles
                    .where("[read+isoDate]")
                    .between([0, Dexie.minKey], [0, Dexie.maxKey])
                    .count();
            }

            return db.articles.count();
        }

        if (fid === "starred") {
            if (status === "unread") {
                return db.articles
                    .where("[starred+read+isoDate]")
                    .between([1, 0, Dexie.minKey], [1, 0, Dexie.maxKey])
                    .count();
            }

            return db.articles
                .where("[starred+isoDate]")
                .between([1, Dexie.minKey], [1, Dexie.maxKey])
                .count();
        }

        if (typeof fid === "number") {
            if (status === "unread") {
                return db.articles
                    .where("[feedId+read+isoDate]")
                    .between([fid, 0, Dexie.minKey], [fid, 0, Dexie.maxKey])
                    .count();
            }

            return db.articles
                .where("[feedId+isoDate]")
                .between([fid, Dexie.minKey], [fid, Dexie.maxKey])
                .count();
        }

        return undefined;
    });
}

$: {
    const feeds: Feed[] = $feedsStore || [];
    feedTitleMap = feeds.reduce(
        (acc, feed) => {
            if (feed.id !== undefined) {
                acc[feed.id] = feed.title;
            }
            return acc;
        },
        {} as Record<number, string>
    );
}

// Feed Error Handling
let currentFeed: Feed | undefined;
let stopCurrentFeed: (() => void) | undefined;

$: {
    const fid = $selectedFeedId;
    stopCurrentFeed?.();
    if (typeof fid === "number") {
        const subscription = liveQuery(() => db.feeds.get(fid)).subscribe((value) => {
            currentFeed = value;
        });
        stopCurrentFeed = () => subscription.unsubscribe();
    } else {
        currentFeed = undefined;
        stopCurrentFeed = undefined;
    }
}

onDestroy(() => {
    stopCurrentFeed?.();
});

async function deleteCurrentFeed() {
    if (!currentFeed?.id) return;

    const confirmed = await showConfirm({
        title: "Delete Feed?",
        message: `Delete "${currentFeed.title}"? This action cannot be undone.`,
        confirmText: "Delete",
        cancelText: "Cancel",
        isDangerous: true,
    });
    if (!confirmed) return;

    const id = currentFeed.id;
    await deleteFeedData(id);
    $selectedFeedId = "all";
}

async function retryCurrentFeed() {
    if (!currentFeed?.id) return;
    try {
        await syncFeed(currentFeed, 50, true);
    } catch (e) {
        logger.error("Retry failed", e, "ArticleList");
    }
}

async function enableDirectFetchAndRetry() {
    if (!currentFeed?.id) return;
    // Enable Direct Fetch Mode
    userSettings.update((settings) => ({
        ...settings,
        useDirectFetch: true,
    }));
    // Retry with override to ensure Direct Fetch is used immediately
    try {
        await syncFeed(currentFeed, 50, true, true);
    } catch (e) {
        logger.error("Enable Direct Fetch & Retry failed", e, "ArticleList");
    }
}

// Check if error is about proxy availability
function isProxyError(error: string | undefined): boolean {
    return Boolean(
        error?.includes("Feed proxy not available") || error?.includes("No feed proxy configured")
    );
}

function hasActiveGap(feed: Feed | undefined): boolean {
    if (!feed) return false;
    return Boolean(feed.gapDetectedAt && feed.gapDismissedAt !== feed.gapDetectedAt);
}

function gapDateLabel(iso: string | undefined): string | undefined {
    if (!iso) return undefined;
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? undefined : date.toLocaleDateString();
}

function gapBannerText(feed: Feed): string {
    const from = gapDateLabel(feed.gapFrom);
    const to = gapDateLabel(feed.gapTo);
    const between = from && to ? ` between ${from} and ${to}` : "";
    const windowPart = feed.lastWindowSize
        ? ` — it only carries its latest ${feed.lastWindowSize} articles.`
        : " — it only carries its latest articles.";
    return `You may have missed articles from this source${between}${windowPart}`;
}

async function dismissGap(feed: Feed | undefined) {
    if (!feed || feed.id === undefined) return;
    if (!feed.gapDetectedAt) return;
    await db.feeds.update(feed.id, { gapDismissedAt: feed.gapDetectedAt });
}

async function dismissAllGaps() {
    await Promise.all(gapFeeds.map((feed) => dismissGap(feed)));
}

function reviewFirstGapFeed() {
    const first = gapFeeds[0];
    if (first?.id !== undefined) {
        $selectedFeedId = first.id;
    }
}

// Helper for date
const formatDate = (iso: string) => {
    try {
        return formatDistanceToNow(new Date(iso), { addSuffix: true });
    } catch {
        return "recently";
    }
};

$: {
    const articles: Article[] = $articlesStore || [];
    visibleIds = new Set(articles.map((a) => a.id).filter((id): id is number => id !== undefined));

    const pruned = new Set(Array.from(selectedIds).filter((id) => visibleIds.has(id)));
    if (pruned.size !== selectedIds.size) {
        selectedIds = pruned;
    }

    selectedVisibleCount = pruned.size;
}

$: hasSelection = selectedVisibleCount > 0;
$: totalVisible = visibleIds.size;
$: allVisibleSelected = totalVisible > 0 && selectedVisibleCount === totalVisible;

$: gapFeeds = ($feedsStore || []).filter((feed) => hasActiveGap(feed));

$: isSearchActive = tokenize($searchQuery).length > 0;
$: totalArticlesForDisplay = isSearchActive ? searchMeta.total : $articlesTotalStore;
$: hasMoreArticles =
    totalArticlesForDisplay !== undefined &&
    ($articlesStore?.length ?? 0) < totalArticlesForDisplay;

function selectArticle(id: number | undefined) {
    if (id !== undefined) {
        $selectedArticleId = id;
    }
}

function commitSelectionChange() {
    selectedIds = new Set(selectedIds);
}

function toggleSelection(id: number | undefined) {
    if (id === undefined) return;
    if (selectedIds.has(id)) {
        selectedIds.delete(id);
    } else {
        selectedIds.add(id);
    }
    commitSelectionChange();
}

function toggleSelectAll() {
    const articles: Article[] = $articlesStore || [];
    if (selectedVisibleCount === articles.length) {
        clearSelection();
    } else {
        selectedIds = new Set(
            articles.map((a) => a.id).filter((id): id is number => id !== undefined)
        );
    }
}

function clearSelection() {
    if (selectedIds.size === 0) return;
    selectedIds.clear();
    commitSelectionChange();
}

async function markSelectedRead() {
    if (selectedIds.size === 0) return;
    await markArticlesAsRead(Array.from(selectedIds));
    clearSelection();
}

async function markSelectedUnread() {
    if (selectedIds.size === 0) return;
    await markArticlesAsUnread(Array.from(selectedIds));
    clearSelection();
}

async function markAllRead() {
    const articles: Article[] = $articlesStore || [];
    const ids = articles.map((a) => a.id).filter((id): id is number => id !== undefined);

    if (ids.length === 0) return;

    await markArticlesAsRead(ids);
}

async function markAllUnread() {
    const articles: Article[] = $articlesStore || [];
    const ids = articles.map((a) => a.id).filter((id): id is number => id !== undefined);

    if (ids.length === 0) return;

    await markArticlesAsUnread(ids);
}

async function markFeedRead() {
    if (typeof $selectedFeedId !== "number") return;
    await markFeedAsRead($selectedFeedId);
}

function isArticleSelected(id: number | undefined): boolean {
    return id !== undefined && selectedIds.has(id);
}

function scrollToArticle(id: number, align: "start" | "end" | "center" | "nearest" = "center") {
    setTimeout(() => {
        const container = document.getElementById("article-list-scroll-container");
        const element = document.getElementById("article-list-item-" + id);

        if (container && element) {
            const elementTop = element.offsetTop;
            const elementHeight = element.offsetHeight;
            const containerHeight = container.clientHeight;
            const currentScroll = container.scrollTop;

            let targetScroll = currentScroll;

            if (align === "start") {
                targetScroll = elementTop;
            } else if (align === "end") {
                targetScroll = elementTop - containerHeight + elementHeight;
            } else if (align === "center") {
                targetScroll = elementTop - containerHeight / 2 + elementHeight / 2;
            } else if (align === "nearest") {
                if (elementTop < currentScroll) {
                    targetScroll = elementTop;
                } else if (elementTop + elementHeight > currentScroll + containerHeight) {
                    targetScroll = elementTop - containerHeight + elementHeight;
                }
            }

            container.scrollTo({ top: targetScroll, behavior: scrollBehavior() });
        }
    }, 10);
}

let lastKey = "";
let lastKeyTime = 0;

function handleListKeydown(e: KeyboardEvent) {
    // Don't trigger when typing in input fields
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
    }

    // Global shortcuts - work regardless of active pane
    // Refresh all feeds on 'r'
    if (e.key === "r" || e.key === "R") {
        if (!$refreshProgress) {
            refreshAllFeeds();
        }
        return;
    }

    // Toggle all/unread filter on 'u'
    if (e.key === "u") {
        filterStatus = filterStatus === "all" ? "unread" : "all";
        e.preventDefault();
        return;
    }

    // Jump to starred articles on '*'
    if (e.key === "*") {
        $selectedFeedId = "starred";
        e.preventDefault();
        return;
    }

    // Jump to all articles on 'a'
    if (e.key === "a") {
        $selectedFeedId = "all";
        e.preventDefault();
        return;
    }

    // Toggle star on selected article (s) when list is active
    if (
        $activePane === "list" &&
        (e.key === "s" || e.key === "S") &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
    ) {
        if (typeof $selectedArticleId === "number") {
            db.articles
                .where("id")
                .equals($selectedArticleId)
                .modify((a) => {
                    a.starred = a.starred === 1 ? 0 : 1;
                })
                .catch((err) => logger.error("Failed to toggle star", err, "ArticleList"));
        }
        e.preventDefault();
        return;
    }

    // Open original link (o) when list is active
    if (
        $activePane === "list" &&
        (e.key === "o" || e.key === "O") &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
    ) {
        const articleId = $selectedArticleId;
        if (typeof articleId === "number") {
            db.articles
                .get(articleId)
                .then((article) => {
                    if (article?.link) {
                        window.open(article.link, "_blank");
                    }
                })
                .catch((err) => logger.error("Failed to open article link", err, "ArticleList"));
        }
        e.preventDefault();
        return;
    }

    // Pane-specific navigation - only when list is active
    if ($activePane === "list") {
        if (e.key === "l" || e.key === "ArrowRight") {
            activePane.set("reader");
            e.preventDefault();
            return;
        }
    } else {
        // If not active, ignore remaining list-specific navigation
        return;
    }

    const articles: Article[] = $articlesStore || [];
    if (articles.length === 0) return;

    // Top (gg) and Bottom (G)
    if (e.key === "G") {
        const lastId = articles[articles.length - 1].id;
        if (lastId !== undefined) {
            $selectedArticleId = lastId;
            scrollToArticle(lastId, "end");
        }
        return;
    }

    // Check 'gg' sequence
    if (e.key === "g") {
        const now = Date.now();
        if (lastKey === "g" && now - lastKeyTime < 500) {
            // gg -> Top
            const firstId = articles[0].id;
            if (firstId !== undefined) {
                $selectedArticleId = firstId;
                scrollToArticle(firstId, "start");
            }
            lastKey = "";
            return;
        }
        lastKey = "g";
        lastKeyTime = now;
        // Don't return here, allows single 'g' binding if we had one (we don't yet)
        return;
    } else {
        // Reset sequence if other key pressed (except modifiers?)
        lastKey = "";
    }

    // Navigation: j (next), k (previous)
    if (e.key === "j" || e.key === "k" || e.key === "ArrowDown" || e.key === "ArrowUp") {
        const currentIndex = articles.findIndex((a) => a.id === $selectedArticleId);
        let newIndex = currentIndex;

        if (e.key === "j" || e.key === "ArrowDown") {
            newIndex = currentIndex < 0 ? 0 : currentIndex + 1;
            if (newIndex >= articles.length) newIndex = articles.length - 1;
        } else if (e.key === "k" || e.key === "ArrowUp") {
            newIndex = currentIndex - 1;
            if (newIndex < 0) newIndex = 0;
        }

        if (newIndex >= 0 && newIndex < articles.length) {
            const newArticleId = articles[newIndex].id;
            if (newArticleId !== undefined) {
                $selectedArticleId = newArticleId;
                // Smart alignment: when going down, position at top; when going up, position at bottom
                const align = e.key === "j" || e.key === "ArrowDown" ? "start" : "end";
                scrollToArticle(newArticleId, align);
            }
        }
        e.preventDefault();
    }
}

function handleWindowClick(event: MouseEvent) {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (showActionMenu && !target.closest("#article-actions-menu")) {
        showActionMenu = false;
    }
}
</script>

<svelte:window on:keydown={handleListKeydown} on:click={handleWindowClick} />

<div
    class="h-full flex flex-col transition-shadow duration-200"
    on:focusin={() => activePane.set("list")}
    class:ring-2={$activePane === "list"}
    class:ring-inset={$activePane === "list"}
    class:ring-o3-teal={$activePane === "list"}
    class:ring-opacity-50={$activePane === "list"}
    style={`background:${$themeMode === "dark" ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-paper)"};color:${$themeMode === "dark" ? "var(--o3-color-palette-white)" : "var(--o3-color-palette-black-90)"}`}
>
    {#if currentFeed?.error}
        <div
            class="bg-o3-claret text-white px-4 py-3 flex flex-col gap-2 shrink-0 border-b"
            class:border-o3-black-80={isDark}
            class:border-o3-black-30={!isDark}
        >
            <div class="flex items-start gap-2">
                <span class="text-xl font-bold">!</span>
                <div class="flex-1 min-w-0">
                    <h3 class="font-bold text-sm uppercase tracking-wider">Feed Error</h3>
                    <p class="text-sm opacity-90 break-words">{currentFeed.error}</p>
                </div>
            </div>
            <div class="flex gap-3 pl-6 flex-wrap">
                {#if isProxyError(currentFeed.error) && !$userSettings.useDirectFetch}
                    <button
                        class="px-3 py-1 bg-o3-teal text-white text-xs font-bold uppercase tracking-wider hover:bg-o3-teal/80"
                        on:click={enableDirectFetchAndRetry}
                    >
                        Enable Direct Fetch & Retry
                    </button>
                {:else}
                    <button
                        class="px-3 py-1 bg-white text-o3-claret text-xs font-bold uppercase tracking-wider hover:bg-o3-white"
                        on:click={retryCurrentFeed}
                    >
                        Retry
                    </button>
                {/if}
                <button
                    class="px-3 py-1 bg-o3-black-20 text-white text-xs font-bold uppercase tracking-wider hover:bg-o3-black-40"
                    on:click={deleteCurrentFeed}
                >
                    Remove Feed
                </button>
            </div>
        </div>
    {/if}

    {#if typeof $selectedFeedId === "number" && currentFeed && hasActiveGap(currentFeed)}
        <div
            class="bg-o3-teal text-o3-black-90 px-4 py-3 flex flex-col gap-2 shrink-0 border-b"
            class:border-o3-black-80={isDark}
            class:border-o3-black-30={!isDark}
            role="status"
            aria-live="polite"
        >
            <div class="flex items-start gap-2">
                <span class="text-xl font-bold">!</span>
                <div class="flex-1 min-w-0">
                    <h3 class="font-bold text-sm uppercase tracking-wider">Feed gap</h3>
                    <p class="text-sm opacity-90 break-words">{gapBannerText(currentFeed)}</p>
                </div>
            </div>
            <div class="flex gap-2 pl-6 flex-wrap">
                <button
                    class="px-3 py-1 bg-white text-o3-black-90 text-xs font-bold uppercase tracking-wider hover:bg-o3-white"
                    on:click={() => dismissGap(currentFeed)}
                >
                    Dismiss
                </button>
            </div>
        </div>
    {:else if $selectedFeedId === "all" && gapFeeds.length > 0}
        <div
            class="bg-o3-teal text-o3-black-90 px-4 py-3 flex flex-col gap-2 shrink-0 border-b"
            class:border-o3-black-80={isDark}
            class:border-o3-black-30={!isDark}
            role="status"
            aria-live="polite"
        >
            <div class="flex items-start gap-2">
                <span class="text-xl font-bold">!</span>
                <div class="flex-1 min-w-0">
                    <h3 class="font-bold text-sm uppercase tracking-wider">Feed gaps</h3>
                    <p class="text-sm opacity-90 break-words">
                        {gapFeeds.length} feed(s) may have gaps — articles published while you were
                        away may not be available.
                    </p>
                </div>
            </div>
            <div class="flex gap-2 pl-6 flex-wrap">
                <button
                    class="px-3 py-1 bg-o3-black-90 text-white text-xs font-bold uppercase tracking-wider hover:bg-o3-black-80"
                    on:click={reviewFirstGapFeed}
                >
                    Review
                </button>
                <button
                    class="px-3 py-1 bg-white text-o3-black-90 text-xs font-bold uppercase tracking-wider hover:bg-o3-white"
                    on:click={dismissAllGaps}
                >
                    Dismiss all
                </button>
            </div>
        </div>
    {/if}

    <!-- Toolbar -->
    <div
        class="px-4 py-3 relative z-10 shrink-0"
        style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-paper)"};border-bottom: 1px solid ${isDark ? "var(--o3-color-palette-black-80)" : "var(--o3-color-palette-black-20)"}`}
    >
        <div class="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div class="flex items-center gap-2 min-w-0"></div>

            <div class="flex items-center gap-3 flex-wrap justify-end">
                <!-- Filter Buttons -->
                <div
                    class="flex rounded-full overflow-hidden text-xs font-semibold"
                    class:border={isDark}
                    class:border-o3-black-60={isDark}
                    style={isDark
                        ? "background: rgba(0, 0, 0, 0.25)"
                        : "background: rgb(255, 255, 255); border: 1px solid var(--o3-color-palette-black-10)"}
                >
                    <button
                        class="px-4 py-1.5 uppercase tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-o3-teal"
                        class:bg-o3-teal={filterStatus === "all"}
                        class:text-o3-black-90={filterStatus === "all"}
                        class:text-o3-black-40={filterStatus !== "all" && isDark}
                        class:text-o3-black-60={filterStatus !== "all" && !isDark}
                        on:click={() => (filterStatus = "all")}
                        aria-pressed={filterStatus === "all"}
                        aria-label="Show all articles"
                    >
                        All
                    </button>
                    <div
                        class="w-px"
                        class:bg-o3-black-60={isDark}
                        style={!isDark ? "background: var(--o3-color-palette-black-10)" : ""}
                    ></div>
                    <button
                        class="px-4 py-1.5 uppercase tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-o3-teal"
                        class:bg-o3-teal={filterStatus === "unread"}
                        class:text-o3-black-90={filterStatus === "unread"}
                        class:text-o3-black-40={filterStatus !== "unread" && isDark}
                        class:text-o3-black-60={filterStatus !== "unread" && !isDark}
                        on:click={() => (filterStatus = "unread")}
                        aria-pressed={filterStatus === "unread"}
                        aria-label="Show unread articles"
                    >
                        Unread
                    </button>
                </div>

                <!-- Batch Mode Toggle & Actions Menu -->
                <div class="flex items-center gap-3">
                    <button
                        class="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide transition-all rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-o3-teal"
                        class:bg-o3-teal={selectionMode}
                        class:text-o3-black-90={selectionMode}
                        class:border={!selectionMode}
                        class:border-o3-teal={!selectionMode}
                        class:text-o3-teal={!selectionMode}
                        style={!selectionMode
                            ? isDark
                                ? "border-opacity: 0.4; background: rgba(17, 153, 142, 0.05)"
                                : "border-opacity: 0.3; background: rgba(17, 153, 142, 0.03)"
                            : ""}
                        on:click={() => {
                            selectionMode = !selectionMode;
                            if (!selectionMode) {
                                clearSelection();
                            }
                        }}
                        title={selectionMode ? "Exit selection mode" : "Enter selection mode"}
                    >
                        {selectionMode ? "Done" : "Batch"}
                    </button>

                    <div id="article-actions-menu" class="relative">
                        <button
                            class="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors rounded text-o3-black-40 hover:text-o3-black-60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-o3-black-50"
                            class:hover:text-o3-black-50={isDark}
                            on:click={() => (showActionMenu = !showActionMenu)}
                            aria-expanded={showActionMenu}
                            aria-haspopup="menu"
                            title="More actions"
                        >
                            Actions
                        </button>
                        {#if showActionMenu}
                            <div
                                class="absolute right-0 mt-2 w-52 border rounded overflow-hidden shadow-lg z-20"
                                class:bg-o3-black-80={isDark}
                                class:border-o3-black-40={isDark}
                                class:bg-o3-white={!isDark}
                                class:border-o3-black-10={!isDark}
                            >
                                <button
                                    class="block w-full text-left px-4 py-2.5 text-sm transition"
                                    class:text-o3-paper={isDark}
                                    class:hover:bg-o3-black-70={isDark}
                                    class:text-o3-black-80={!isDark}
                                    class:hover:bg-o3-black-10={!isDark}
                                    on:click={async () => {
                                        showActionMenu = false;
                                        await markAllRead();
                                    }}
                                >
                                    Mark visible as read ({totalVisible})
                                </button>
                                <button
                                    class="block w-full text-left px-4 py-2.5 text-sm transition"
                                    class:text-o3-paper={isDark}
                                    class:hover:bg-o3-black-70={isDark}
                                    class:text-o3-black-80={!isDark}
                                    class:hover:bg-o3-black-10={!isDark}
                                    on:click={async () => {
                                        showActionMenu = false;
                                        await markAllUnread();
                                    }}
                                >
                                    Mark visible as unread
                                </button>
                                {#if typeof $selectedFeedId === "number"}
                                    <button
                                        class="block w-full text-left px-4 py-2.5 text-sm transition"
                                        class:text-o3-paper={isDark}
                                        class:hover:bg-o3-black-70={isDark}
                                        class:text-o3-black-80={!isDark}
                                        class:hover:bg-o3-black-10={!isDark}
                                        on:click={async () => {
                                            showActionMenu = false;
                                            await markFeedRead();
                                        }}
                                    >
                                        Mark entire feed as read
                                    </button>
                                {/if}
                            </div>
                        {/if}
                    </div>
                </div>
            </div>
        </div>
    </div>

    <!-- Selection Mode Toolbar -->
    {#if selectionMode}
        <div
            class="px-4 py-3 z-10"
            style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-paper)"};border-bottom: 1px solid ${isDark ? "var(--o3-color-palette-black-80)" : "var(--o3-color-palette-black-10)"}`}
        >
            <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <!-- Selection Info -->
                <div class="flex items-baseline gap-3">
                    <span
                        class="text-2xl font-headline font-bold leading-none"
                        class:text-o3-paper={isDark}
                        class:text-o3-black-90={!isDark}
                    >
                        {selectedVisibleCount}
                    </span>
                    <span
                        class="text-xs uppercase tracking-widest font-bold"
                        class:text-o3-black-50={isDark}
                        class:text-o3-black-60={!isDark}
                    >
                        selected of {totalVisible}
                    </span>
                </div>

                <!-- Action Buttons -->
                <div class="flex items-center gap-3 flex-wrap">
                    <!-- Select All Toggle -->
                    <button
                        class="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-o3-teal"
                        class:border={true}
                        class:border-o3-teal={true}
                        class:text-o3-teal={true}
                        style={isDark
                            ? "border-opacity: 0.4; background: rgba(17, 153, 142, 0.05)"
                            : "border-opacity: 0.3; background: rgba(17, 153, 142, 0.03)"}
                        on:click={toggleSelectAll}
                        title={allVisibleSelected
                            ? "Clear all selections"
                            : "Select everything in view"}
                        disabled={totalVisible === 0}
                        aria-disabled={totalVisible === 0}
                    >
                        {allVisibleSelected ? "Deselect All" : "Select All"}
                    </button>

                    <div class="flex gap-1">
                        <!-- Mark Read (Primary) -->
                        <button
                            class="px-4 py-1.5 text-xs font-semibold uppercase tracking-wide transition-all rounded bg-o3-teal text-o3-black-90 hover:bg-o3-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-o3-black-50 disabled:opacity-50 disabled:cursor-not-allowed"
                            on:click={markSelectedRead}
                            disabled={!hasSelection}
                            aria-disabled={!hasSelection}
                            title="Mark selected as read"
                        >
                            Read
                        </button>

                        <!-- Mark Unread (Secondary) -->
                        <button
                            class="px-4 py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors rounded border border-o3-teal text-o3-teal focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-o3-teal hover:bg-o3-teal/10 disabled:opacity-50 disabled:cursor-not-allowed"
                            style={isDark ? "border-opacity: 0.5" : "border-opacity: 0.4"}
                            on:click={markSelectedUnread}
                            disabled={!hasSelection}
                            aria-disabled={!hasSelection}
                            title="Mark selected as unread"
                        >
                            Unread
                        </button>

                        <!-- Clear (Tertiary) -->
                        <button
                            class="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors rounded text-o3-black-40 hover:text-o3-black-60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-o3-black-50 disabled:opacity-50 disabled:cursor-not-allowed"
                            class:hover:text-o3-black-50={isDark}
                            on:click={clearSelection}
                            disabled={!hasSelection}
                            aria-disabled={!hasSelection}
                            title="Clear selection"
                        >
                            Clear
                        </button>
                    </div>
                </div>
            </div>
        </div>
    {/if}

    <!-- List - flex-1 with min-h-0 enables overflow scrolling -->
    <div
        id="article-list-scroll-container"
        class="flex-1 overflow-y-auto overflow-x-hidden min-h-0 relative"
        style="overflow-x: hidden !important;"
    >
        {#if $articlesStore}
            {#each $articlesStore as article, i (article.id)}
                <div
                    id={"article-list-item-" + article.id}
                    in:fly={{
                        y: prefersReducedMotion() ? 0 : 20,
                        duration: i < MAX_ANIMATED_LIST_ITEMS ? motionDuration(240) : 0,
                        delay: i < MAX_ANIMATED_LIST_ITEMS ? motionDuration(i * 16) : 0,
                        easing: quintOut,
                    }}
                    class="relative w-full flex items-stretch border-b group transition-colors duration-200"
                    class:bg-o3-black-80={$selectedArticleId === article.id &&
                        $themeMode === "dark"}
                    class:bg-o3-black-10={$selectedArticleId === article.id &&
                        $themeMode !== "dark"}
                    class:hover:bg-o3-black-80={$selectedArticleId !== article.id &&
                        $themeMode === "dark"}
                    class:hover:bg-o3-black-10={$selectedArticleId !== article.id &&
                        $themeMode !== "dark"}
                    class:selected-article={isArticleSelected(article.id)}
                    style={`border-color: ${isArticleSelected(article.id) ? "transparent" : $themeMode === "dark" ? "rgba(255, 255, 255, 0.1)" : "var(--o3-color-palette-black-30)"}`}
                >
                    <button
                        class="flex-1 text-left p-4 relative min-w-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-o3-teal active:scale-[0.99] transition-transform duration-100"
                        on:click={() =>
                            selectionMode ? toggleSelection(article.id) : selectArticle(article.id)}
                        aria-label={`Read article: ${article.title}`}
                    >
                        {#if article.read === 0}
                            <span class="absolute top-4 right-4 badge-unread">New</span>
                        {/if}

                        <div class="text-xs text-o3-teal mb-1 font-bold uppercase tracking-wide">
                            {feedTitleMap[article.feedId] || "Unknown"}
                        </div>

                        <h3
                            class="font-headline font-bold text-lg leading-snug mb-2"
                            class:text-o3-paper={$themeMode === "dark"}
                            class:text-o3-black-90={$themeMode !== "dark"}
                            class:group-hover:text-o3-white={$themeMode === "dark"}
                        >
                            {article.title}
                        </h3>

                        <div
                            class="text-sm line-clamp-2 mb-2 font-body leading-relaxed"
                            class:text-o3-black-20={$themeMode === "dark"}
                            class:text-o3-black-70={$themeMode !== "dark"}
                        >
                            {article.snippet}
                        </div>

                        <div
                            class="flex items-center gap-2 text-[10px] uppercase tracking-wider font-bold"
                            class:text-o3-black-40={$themeMode === "dark"}
                            class:text-o3-black-70={$themeMode !== "dark"}
                        >
                            <span>{formatDate(article.isoDate)}</span>
                            {#if isRecovered(article)}
                                <span
                                    class="text-[10px] px-1.5 py-0.5 rounded-sm font-bold uppercase tracking-wider border border-o3-teal text-o3-teal"
                                    title={recoveredFrom(article)
                                        ? `Recovered from ${recoveredFrom(article)}`
                                        : undefined}
                                >
                                    Recovered
                                </span>
                            {/if}
                        </div>
                    </button>

                    {#if article.link}
                        <a
                            href={article.link}
                            target="_blank"
                            rel="external noopener noreferrer"
                            class="absolute bottom-2 right-2 z-20 o3-button o3-button--ghost o3-button--small o3-button-icon o3-button-icon--outside-page o3-button-icon--icon-only opacity-0 group-hover:opacity-100 transition-all"
                            data-o3-theme={$themeMode === "dark" ? "inverse" : "standard"}
                            on:click|stopPropagation
                            title="Open in New Tab"
                            aria-label="Open in New Tab"
                        >
                            <span class="o3-button-icon__label">Open</span>
                        </a>
                    {/if}
                </div>
            {/each}

            {#if $articlesStore.length === 0}
                <div class="p-8 text-center text-o3-black-40 italic">No articles found.</div>
            {/if}
        {:else}
            <div class="p-8 text-center text-o3-black-40">Loading...</div>
        {/if}
    </div>

    {#if $articlesStore}
        <div
            class="px-4 py-3 shrink-0 flex items-center justify-between gap-3"
            style={`border-top: 1px solid ${isDark ? "var(--o3-color-palette-black-80)" : "var(--o3-color-palette-black-20)"}`}
        >
            <span
                class="text-xs uppercase tracking-widest font-bold"
                class:text-o3-black-50={isDark}
                class:text-o3-black-60={!isDark}
            >
                {#if totalArticlesForDisplay !== undefined}
                    Showing {$articlesStore.length} of {totalArticlesForDisplay}
                {:else}
                    Showing {$articlesStore.length}
                {/if}
            </span>
            {#if hasMoreArticles}
                <button
                    class="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors rounded border border-o3-teal text-o3-teal focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-o3-teal hover:bg-o3-teal/10"
                    style={isDark ? "border-opacity: 0.5" : "border-opacity: 0.4"}
                    on:click={() => (pageCount += 1)}
                >
                    Load more
                </button>
            {/if}
        </div>
    {/if}
</div>

<style>
/* Default (Light Mode) Selection */
:global(.selected-article) {
    background: rgba(17, 153, 142, 0.12) !important;
    /* Make border transparent so it blends with background - removes "white bar" artifact */
    border-color: transparent !important;
    /* Optional: Keep a subtle side marker or inset if needed, but for now simplify */
    box-shadow: inset 3px 0 0 0 var(--o3-color-palette-teal) !important;
}

/* Dark Mode Selection */
:global([data-theme="vesper"] .selected-article) {
    background: rgba(17, 153, 142, 0.15) !important;
    border-color: transparent !important;
    box-shadow: inset 3px 0 0 0 var(--o3-color-palette-teal) !important;
}
</style>