<script lang="ts">
    import { liveQuery } from 'dexie';
    import Dexie from 'dexie';
    import { db } from '../db';
    import { importOPML } from '../opml';
    import { addNewFeed } from '../rss';
    import { themeMode } from '../stores';
    import { STARTER_FEEDS } from '../config';
    import { openDialog, onDialogClosed } from '../dialog';
    import { resolve } from '$app/paths';

    const feedCountStore = liveQuery(() => db.feeds.count());

    let dismissed = false;
    let newFeedUrl = '';
    let errorMessage: string | null = null;
    let isAdding = false;
    let isImporting = false;
    let isLoadingStarters = false;
    let starterProgress = '';
    let dialogEl: HTMLDialogElement | null = null;

    $: isDark = $themeMode === 'dark';
    $: feedCount = $feedCountStore;
    $: shouldShow = typeof feedCount === 'number' && feedCount === 0 && !dismissed;
    $: busy = isAdding || isImporting || isLoadingStarters;

    function close() {
        dialogEl?.close();
        handleClose();
    }

    // Backup path when the browser closes the dialog itself (Esc, closedby).
    function handleClose() {
        dismissed = true;
        errorMessage = null;
        starterProgress = '';
        onDialogClosed();
    }

    function handleBackdropClick(e: MouseEvent) {
        if (e.target === dialogEl) close();
    }

    function handleKeydown(e: KeyboardEvent) {
        if (e.key === 'Escape' && dialogEl?.open) {
            e.preventDefault();
            close();
        }
    }

    $: if (typeof feedCount === 'number' && feedCount > 0) {
        dismissed = false;
        errorMessage = null;
        newFeedUrl = '';
        starterProgress = '';
    }

    $: if (shouldShow && dialogEl && !dialogEl.open) {
        openDialog(dialogEl, '[data-safe-action]');
    }
    $: if (!shouldShow && dialogEl?.open) {
        dialogEl.close();
    }

    async function handleFileSelect(e: Event) {
        const input = e.target as HTMLInputElement;
        if (input.files?.length) {
            errorMessage = null;
            isImporting = true;
            const file = input.files[0];
            try {
                await importOPML(file);
                close();
            } catch (err) {
                console.error('Failed to import OPML', err);
                errorMessage = 'Import failed. Make sure the OPML file is valid and try again.';
            } finally {
                isImporting = false;
                input.value = '';
            }
        }
    }

    async function handleAddFeed() {
        const url = newFeedUrl.trim();
        if (!url) return;

        errorMessage = null;
        isAdding = true;

        try {
            await addNewFeed(url);
            close();
        } catch (e) {
            if (e instanceof Dexie.ConstraintError) {
                errorMessage = 'Feed already exists.';
            } else {
                console.error('Failed to add feed', e);
                errorMessage = 'Could not add feed. Please check the URL and try again.';
            }
        } finally {
            isAdding = false;
        }
    }

    async function handleStarterFeed(url: string) {
        if (busy) return;
        errorMessage = null;
        isAdding = true;
        try {
            await addNewFeed(url);
            close();
        } catch (e) {
            console.error('Failed to add starter feed', e);
            errorMessage = 'Could not add that feed. Try another, or paste a URL below.';
        } finally {
            isAdding = false;
        }
    }

    async function handleLoadStarterPack() {
        if (busy) return;
        errorMessage = null;
        isLoadingStarters = true;
        let added = 0;
        const failed: string[] = [];

        try {
            for (let i = 0; i < STARTER_FEEDS.length; i++) {
                const feed = STARTER_FEEDS[i];
                starterProgress = `Adding ${i + 1}/${STARTER_FEEDS.length}: ${feed.label}…`;
                try {
                    await addNewFeed(feed.url);
                    added += 1;
                } catch (e) {
                    console.error(`Starter feed failed: ${feed.label}`, e);
                    failed.push(feed.label);
                }
            }

            if (added > 0) {
                close();
            } else {
                errorMessage =
                    'Could not load starter feeds. Check your connection and try a feed URL below.';
            }
            if (failed.length && added > 0) {
                // Partial success is fine — user already has content
                console.warn('Some starter feeds failed:', failed.join(', '));
            }
        } finally {
            isLoadingStarters = false;
            starterProgress = '';
        }
    }
</script>

{#if shouldShow}
    <!-- A dialog receives its own Escape and backdrop clicks; these handlers are intended. -->
    <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
    <dialog
        bind:this={dialogEl}
        on:close={handleClose}
        on:click={handleBackdropClick}
        on:keydown={handleKeydown}
        {...{ closedby: "any" }}
        class="m-auto w-full max-w-lg p-0 border border-o3-teal shadow-2xl rounded max-h-[90vh]"
        style={`--dialog-backdrop:${isDark ? 'var(--o3-color-palette-black-90)' : 'var(--o3-color-palette-paper)'};background:var(--vesper-panel)`}
        aria-labelledby="onboarding-title"
    >
        <div class="p-8 overflow-y-auto max-h-[90vh]">
            <div class="mb-6 text-center">
                <h2 id="onboarding-title" tabindex="-1" data-safe-action class="text-3xl font-headline font-bold mb-3" style={`color:${isDark ? 'var(--o3-color-palette-white)' : 'var(--o3-color-palette-black-90)'}`}>Welcome to Vesper</h2>
                <p class="text-base" style={`color:${isDark ? 'var(--o3-color-palette-black-40)' : 'var(--o3-color-palette-black-70)'}`}>
                    Offline-first RSS. Add a feed, import OPML, or load a starter pack to fill the three panes.
                </p>
            </div>

            {#if errorMessage}
                <div
                    id="onboarding-error"
                    role="alert"
                    class="mb-4 rounded border border-o3-claret px-3 py-2"
                    style={`background:${isDark ? 'rgba(126, 15, 51, 0.12)' : 'rgba(126, 15, 51, 0.05)'}`}
                >
                    <p class="text-sm font-semibold text-o3-claret">Something went wrong</p>
                    <p class="text-xs" style={`color:${isDark ? 'var(--o3-color-palette-white-80)' : 'var(--o3-color-palette-black-70)'}`}>{errorMessage}</p>
                </div>
            {/if}

            <div class="space-y-6">
                <!-- Starter feeds -->
                <div class="space-y-4">
                    <h3 class="text-sm font-bold uppercase tracking-wider" style="color:var(--o3-color-palette-teal)">Try a starter feed</h3>
                    <div class="grid grid-cols-2 gap-3">
                        {#each STARTER_FEEDS as feed (feed.url)}
                            <button
                                type="button"
                                class="btn-vesper-secondary text-xs px-3 py-2"
                                on:click={() => handleStarterFeed(feed.url)}
                                disabled={busy}
                            >
                                {feed.label}
                            </button>
                        {/each}
                    </div>
                    <button
                        type="button"
                        class="btn-vesper-secondary w-full py-3"
                        on:click={handleLoadStarterPack}
                        disabled={busy}
                    >
                        {#if isLoadingStarters}
                            {starterProgress || 'Loading starter pack…'}
                        {:else}
                            Load starter pack ({STARTER_FEEDS.length} feeds)
                        {/if}
                    </button>
                    <p class="sr-only" role="status" aria-live="polite">{starterProgress}</p>
                </div>

                <!-- Divider -->
                <div class="relative">
                    <div class="absolute inset-0 flex items-center">
                        <div class="w-full border-t" style={`border-color:${isDark ? 'var(--o3-color-palette-black-30)' : 'var(--o3-color-palette-black-20)'}`}></div>
                    </div>
                    <div class="relative flex justify-center text-xs uppercase tracking-wider">
                        <span class="px-2" style={`background:var(--vesper-panel);color:${isDark ? 'var(--o3-color-palette-black-40)' : 'var(--o3-color-palette-black-60)'}`}>or</span>
                    </div>
                </div>

                <!-- Add Feed -->
                <div class="space-y-3">
                    <h3 class="text-sm font-bold uppercase tracking-wider" style="color:var(--o3-color-palette-teal)">Paste a feed URL</h3>
                    <form class="flex gap-3" on:submit|preventDefault={handleAddFeed}>
                        <label for="onboarding-feed-url" class="sr-only">Feed URL</label>
                        <input
                            id="onboarding-feed-url"
                            type="text"
                            bind:value={newFeedUrl}
                            placeholder="https://example.com/rss"
                            class={`input text-sm h-10 rounded placeholder-o3-black-50 focus:ring-1 focus:ring-o3-teal flex-1 ${isDark ? 'bg-o3-black-80 border-none text-o3-paper' : 'bg-o3-white border border-o3-black-20 text-o3-black-90'}`}
                            aria-describedby={errorMessage ? 'onboarding-error' : undefined}
                            disabled={busy}
                        />
                        <button
                            type="submit"
                            class="btn-vesper-secondary"
                            disabled={!newFeedUrl.trim() || busy}
                        >
                            {isAdding && !isLoadingStarters ? 'Adding…' : 'Add'}
                        </button>
                    </form>
                </div>

                <!-- Divider -->
                <div class="relative">
                    <div class="absolute inset-0 flex items-center">
                        <div class="w-full border-t" style={`border-color:${isDark ? 'var(--o3-color-palette-black-30)' : 'var(--o3-color-palette-black-20)'}`}></div>
                    </div>
                    <div class="relative flex justify-center text-xs uppercase tracking-wider">
                        <span class="px-2" style={`background:var(--vesper-panel);color:${isDark ? 'var(--o3-color-palette-black-40)' : 'var(--o3-color-palette-black-60)'}`}>or</span>
                    </div>
                </div>

                <!-- Import OPML -->
                <div class="space-y-3">
                    <h3 class="text-sm font-bold uppercase tracking-wider" style="color:var(--o3-color-palette-teal)">Import from OPML</h3>
                    <button
                        class="btn-vesper-secondary w-full py-3"
                        on:click={() => document.getElementById('onboarding-opml-input')?.click()}
                        disabled={busy}
                    >
                        {isImporting ? 'Importing…' : 'Choose OPML File'}
                    </button>
                    <input type="file" id="onboarding-opml-input" class="hidden" on:change={handleFileSelect} accept=".opml,.xml" />
                    <p class="sr-only" role="status" aria-live="polite">
                        {isImporting ? 'Importing OPML file' : ''}
                    </p>
                </div>
            </div>

            <div class="mt-8 text-center flex items-center justify-center gap-4">
                <button
                    class="btn-vesper-text"
                    on:click={close}
                    disabled={isLoadingStarters}
                >
                    Skip for now
                </button>
                <span class="text-o3-black-40" aria-hidden="true">·</span>
                <a
                    href={resolve('/promo/vesper-promo.mp4')}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="btn-vesper-text"
                >
                    Watch the promo
                </a>
            </div>
        </div>
    </dialog>
{/if}

<style>
dialog::backdrop {
    background: var(--dialog-backdrop);
}
</style>
