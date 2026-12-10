<script lang="ts">
import { liveQuery } from "dexie";
import { db, deleteFeedData, type Article } from "../db";
import { selectedArticleId, themeMode, activePane, selectedFeedId } from "../stores";
import { format } from "date-fns";
import { fly } from "svelte/transition";
import { quintOut } from "svelte/easing";
import { showConfirm } from "../confirm";
import { prefersReducedMotion, scrollBehavior } from "../motion";

type ReaderArticle = Article & { content: string };

// TODO(integrator): drop shim once R1 adds Article.recovered/recoveredFrom to db.ts
type RecoveredFields = { recovered?: boolean; recoveredFrom?: string };

function isRecovered(article: ReaderArticle): boolean {
    return (article as ReaderArticle & RecoveredFields).recovered === true;
}

function recoveredFrom(article: ReaderArticle): string | undefined {
    return (article as ReaderArticle & RecoveredFields).recoveredFrom;
}

// READ-ONLY query - just fetch the article
$: articleStore = liveQuery(async () => {
    if (!$selectedArticleId) return null;

    return db.transaction("r", db.articles, db.articleBodies, async () => {
        const article = await db.articles.get($selectedArticleId);
        if (!article) return null;

        const body = await db.articleBodies.get($selectedArticleId);
        return {
            ...article,
            content: body?.content ?? article.content ?? "",
        } satisfies ReaderArticle;
    });
});

$: currentFeed = liveQuery(async () => {
    if (!$articleStore?.feedId) return null;
    return await db.feeds.get($articleStore.feedId);
});

// SEPARATE side effect for marking as read
// This runs outside liveQuery context, so it's safe to write
$: {
    if ($selectedArticleId && $articleStore && $articleStore.read === 0) {
        db.articles
            .update($selectedArticleId, { read: 1 })
            .catch((err) => console.error("Failed to mark as read:", err));
    }
}

async function toggleStar(article: Pick<Article, "id" | "starred">) {
    await db.articles.update(article.id!, { starred: article.starred ? 0 : 1 });
}

async function unsubscribeFeed() {
    const feed = $currentFeed;
    if (!feed?.id) return;

    const confirmed = await showConfirm({
        title: "Unsubscribe?",
        message: `Unsubscribe from "${feed.title}"?`,
        confirmText: "Unsubscribe",
        cancelText: "Cancel",
        isDangerous: true,
    });
    if (!confirmed) return;

    const id = feed.id;
    await deleteFeedData(id);
    $selectedFeedId = "all";
}

let scrollContainer: HTMLElement;

$: if ($selectedArticleId && scrollContainer) {
    scrollContainer.scrollTop = 0;
}

let lastKey = "";
let lastKeyTime = 0;

function handleKeydown(event: KeyboardEvent) {
    // Don't trigger when typing in input fields
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
        return;
    }

    // Focus Switching: h -> List
    if ($activePane === "reader") {
        if (event.key === "h" || event.key === "ArrowLeft") {
            activePane.set("list");
            event.preventDefault();
            return;
        }
    } else {
        // Not active
        return;
    }

    // Open original link (o key)
    if ((event.key === "o" || event.key === "O") && $articleStore?.link) {
        window.open($articleStore.link, "_blank");
        event.preventDefault();
        return;
    }

    // Toggle star (s key)
    if ((event.key === "s" || event.key === "S") && $articleStore) {
        toggleStar($articleStore);
        event.preventDefault();
        return;
    }

    // Unsubscribe from feed (Shift+U key)
    if (event.key === "U" && $currentFeed) {
        unsubscribeFeed();
        event.preventDefault();
        return;
    }

    // Scroll down page (space key)
    if (event.code === "Space" && $articleStore) {
        event.preventDefault();
        const pageHeight = scrollContainer.clientHeight;
        // Shift+Space = Page Up, Space = Page Down (standard browser behavior, but we might trap it)
        if (event.shiftKey) {
            scrollContainer.scrollBy({ top: -pageHeight * 0.8, behavior: scrollBehavior() });
        } else {
            scrollContainer.scrollBy({ top: pageHeight * 0.8, behavior: scrollBehavior() });
        }
        return;
    }

    // Vim Scroll
    const step = 150;
    if (event.key === "j") {
        scrollContainer.scrollBy({ top: step, behavior: scrollBehavior() });
    }
    if (event.key === "k") {
        scrollContainer.scrollBy({ top: -step, behavior: scrollBehavior() });
    }

    if (event.key === "G") {
        scrollContainer.scrollTo({ top: scrollContainer.scrollHeight, behavior: scrollBehavior() });
    }

    if (event.key === "g") {
        const now = Date.now();
        if (lastKey === "g" && now - lastKeyTime < 500) {
            scrollToTop();
            lastKey = "";
        } else {
            lastKey = "g";
            lastKeyTime = now;
        }
        return; // Don't reset lastKey below
    } else {
        lastKey = "";
    }
}

function scrollToTop() {
    scrollContainer?.scrollTo({ top: 0, behavior: scrollBehavior() });
}
</script>

<svelte:window on:keydown={handleKeydown} />

<div
    bind:this={scrollContainer}
    tabindex="-1"
    on:focusin={() => activePane.set("reader")}
    class="h-full overflow-y-auto min-h-0 relative outline-none transition-shadow duration-200"
    class:ring-2={$activePane === "reader"}
    class:ring-inset={$activePane === "reader"}
    class:ring-o3-teal={$activePane === "reader"}
    class:ring-opacity-50={$activePane === "reader"}
    style={`background: var(--vesper-surface);color:${$themeMode === "dark" ? "var(--o3-color-palette-black-20)" : "var(--o3-color-palette-black-90)"};`}
    role="main"
    aria-label="Article Content"
>
    {#if $articleStore}
        {#key $articleStore.id}
            <article
                in:fly={{
                    y: prefersReducedMotion() ? 0 : 15,
                    duration: prefersReducedMotion() ? 0 : 400,
                    delay: prefersReducedMotion() ? 0 : 100,
                    easing: quintOut,
                }}
                class="w-full px-8 py-12 border"
                class:bg-o3-black-80={$themeMode === "dark"}
                class:bg-o3-paper={$themeMode !== "dark"}
                class:border-o3-black-30={$themeMode === "dark"}
                class:border-o3-black-10={$themeMode !== "dark"}
            >
                <!-- Header -->
                <header
                    class="mb-10 pb-8 border-b"
                    class:border-o3-black-30={$themeMode === "dark"}
                    class:border-o3-black-20={$themeMode !== "dark"}
                >
                    <div class="flex justify-between items-start mb-6">
                        <div class="flex items-center gap-4">
                            <span
                                class="bg-o3-paper text-o3-teal px-2 py-1 text-xs font-bold uppercase tracking-widest"
                            >
                                News
                            </span>
                            {#if isRecovered($articleStore)}
                                <span
                                    class="text-[10px] px-1.5 py-0.5 rounded-sm font-bold uppercase tracking-wider border border-o3-teal text-o3-teal"
                                    title={recoveredFrom($articleStore)
                                        ? `Recovered from ${recoveredFrom($articleStore)}`
                                        : undefined}
                                >
                                    Recovered
                                </span>
                            {/if}
                            {#if $currentFeed}
                                <button
                                    class="text-xs text-o3-claret hover:underline uppercase tracking-widest font-bold opacity-60 hover:opacity-100 transition-opacity"
                                    on:click={unsubscribeFeed}
                                >
                                    Unsubscribe
                                </button>
                            {/if}
                        </div>
                        <button
                            on:click={() => toggleStar($articleStore)}
                            aria-label={$articleStore.starred ? "Unstar article" : "Star article"}
                            aria-pressed={$articleStore.starred === 1}
                        >
                            {#if $articleStore.starred}
                                <span
                                    class="text-o3-claret text-2xl inline-block transition-transform active:scale-125"
                                    >★</span
                                >
                            {:else}
                                <span
                                    class="text-2xl transition-colors inline-block transition-transform active:scale-125"
                                    class:text-o3-white-60={$themeMode === "dark"}
                                    class:text-o3-black-50={$themeMode !== "dark"}
                                    class:hover:text-o3-white={$themeMode === "dark"}
                                    class:hover:text-o3-black-90={$themeMode !== "dark"}>☆</span
                                >
                            {/if}
                        </button>
                    </div>

                    <h1
                        class="text-4xl md:text-5xl font-headline font-bold leading-tight mb-6"
                        class:text-o3-white={$themeMode === "dark"}
                        class:text-o3-black-90={$themeMode !== "dark"}
                    >
                        {$articleStore.title}
                    </h1>

                    <div
                        class="flex items-center text-sm font-bold uppercase tracking-widest"
                        class:text-o3-black-40={$themeMode === "dark"}
                        class:text-o3-black-70={$themeMode !== "dark"}
                    >
                        {#if typeof $articleStore.author === "string" && $articleStore.author.trim().length > 0}
                            <span
                                >By <span class="text-o3-teal border-b border-o3-teal"
                                    >{$articleStore.author}</span
                                ></span
                            >
                        {/if}
                        <time class="ml-auto"
                            >{format(new Date($articleStore.isoDate), "MMMM d, yyyy")}</time
                        >
                    </div>

                    <div class="mt-4">
                        {#if $articleStore.link}
                            <a
                                href={$articleStore.link}
                                target="_blank"
                                rel="external noopener noreferrer"
                                class="text-xs text-o3-teal hover:text-o3-white transition-colors"
                            >
                                Read Original ↗
                            </a>
                        {:else}
                            <span class="text-xs text-o3-black-50">Original link unavailable</span>
                        {/if}
                    </div>
                </header>

                <!-- Content -->
                <div class="prose-vesper">
                    <!-- RSS content is sanitized before storage in src/lib/rss.ts. -->
                    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
                    {@html $articleStore.content}
                </div>

                <footer
                    class="mt-20 pt-10 text-center border-t"
                    class:border-o3-black-30={$themeMode === "dark"}
                    class:border-o3-black-20={$themeMode !== "dark"}
                    class:text-o3-black-40={$themeMode === "dark"}
                    class:text-o3-black-70={$themeMode !== "dark"}
                >
                    <p class="italic font-headline">End of Article</p>
                </footer>
            </article>
        {/key}

        <!-- Scroll to Top Button -->
        <button
            class="fixed bottom-8 right-8 bg-o3-teal text-o3-black-90 w-10 h-10 rounded-full shadow-lg flex items-center justify-center hover:bg-o3-white transition-colors z-50"
            on:click={scrollToTop}
            title="Scroll to Top"
            aria-label="Scroll to top"
        >
            ↑
        </button>
    {:else}
        <div class="h-full flex items-center justify-center flex-col text-o3-black-50">
            <div class="text-6xl mb-4 opacity-20">V</div>
            <p class="font-headline italic text-xl opacity-50">Select an article to begin.</p>
        </div>
    {/if}
</div>
