<script lang="ts">
import { onMount } from "svelte";
import { scale } from "svelte/transition";
import { quintOut } from "svelte/easing";
import Dexie from "dexie";
import { showSettings, themeMode, userSettings, showHelp } from "../stores";
import { importOPML, exportOPML } from "../opml";
import { importBackup, exportBackup } from "../backup";
import { addNewFeed } from "../rss";
import { openDialog, onDialogClosed } from "../dialog";
import { motionDuration } from "../motion";

let dialogEl: HTMLDialogElement | null = null;

onMount(() => {
    openDialog(dialogEl, "[data-safe-action]");
    void initStorage();
});

function getStorageManager(): StorageManager | null {
    if (typeof navigator === "undefined" || !navigator.storage) return null;
    const storage = navigator.storage;
    return typeof storage.persist === "function" && typeof storage.persisted === "function"
        ? storage
        : null;
}

let storageSupported = getStorageManager() !== null;
let storagePersistent: boolean | null = null;
let storageUsage: number | undefined;
let storageQuota: number | undefined;

async function refreshStorage() {
    const storage = getStorageManager();
    storageSupported = storage !== null;
    if (!storage) return;
    try {
        storagePersistent = await storage.persisted();
    } catch {
        storagePersistent = null;
    }
    if (typeof storage.estimate === "function") {
        try {
            const estimate = await storage.estimate();
            storageUsage = estimate.usage;
            storageQuota = estimate.quota;
        } catch {
            storageUsage = undefined;
            storageQuota = undefined;
        }
    }
}

async function initStorage() {
    const storage = getStorageManager();
    if (!storage) return;
    try {
        await storage.persist();
    } catch {
        // Best-effort: persisted() below reports the actual state.
    }
    await refreshStorage();
}

async function handleRequestPersistentStorage() {
    const storage = getStorageManager();
    if (!storage) return;
    try {
        await storage.persist();
    } catch {
        // Fall through: refreshStorage() reports the actual state.
    }
    await refreshStorage();
}

function formatMb(bytes: number) {
    return (bytes / (1024 * 1024)).toFixed(1);
}

function close() {
    dialogEl?.close();
    onDialogClosed();
    $showSettings = false;
}

// Backup path when the browser closes the dialog itself (Esc, closedby).
function handleClose() {
    onDialogClosed();
    $showSettings = false;
}

function handleBackdropClick(e: MouseEvent) {
    if (e.target === dialogEl) close();
}

function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape" && dialogEl?.open) {
        e.preventDefault();
        close();
    }
}

let isDark: boolean;
$: isDark = $themeMode === "dark";
let errorMessage: string | null = null;
let newFeedUrl = "";
let isAddingFeed = false;

let importProgress = {
    current: 0,
    total: 0,
    stage: "",
    currentFile: "",
};
let isImporting = false;

async function handleAddFeed() {
    const url = newFeedUrl.trim();
    if (!url || isAddingFeed) return;
    errorMessage = null;
    isAddingFeed = true;
    try {
        await addNewFeed(url);
        newFeedUrl = "";
    } catch (e) {
        if (e instanceof Dexie.ConstraintError) {
            errorMessage = "Feed already exists.";
        } else {
            console.error("Failed to add feed", e);
            errorMessage = "Could not add feed. Please try again.";
        }
    } finally {
        isAddingFeed = false;
    }
}

async function handleFileSelect(e: Event) {
    const input = e.target as HTMLInputElement;
    if (input.files?.length) {
        errorMessage = null;
        const file = input.files[0];
        isImporting = true;
        importProgress = { current: 0, total: 0, stage: "Reading file...", currentFile: "" };
        try {
            await importOPML(
                file,
                (progress: { current: number; total: number; currentFile: string }) => {
                    importProgress = {
                        current: progress.current,
                        total: progress.total,
                        stage: "Importing feeds",
                        currentFile: progress.currentFile,
                    };
                }
            );
            close();
        } catch (err) {
            console.error("Failed to import OPML", err);
            errorMessage = "Import failed. Make sure the OPML file is valid and try again.";
        } finally {
            isImporting = false;
            input.value = "";
        }
    }
}

async function handleBackupSelect(e: Event) {
    const input = e.target as HTMLInputElement;
    if (input.files?.length) {
        errorMessage = null;
        isImporting = true;
        importProgress = { current: 0, total: 0, stage: "Reading file...", currentFile: "" };
        try {
            await importBackup(
                input.files[0],
                (progress: { stage: string; current: number; total: number }) => {
                    importProgress = {
                        current: progress.current,
                        total: progress.total,
                        stage: progress.stage,
                        currentFile: "",
                    };
                }
            );
            close();
        } catch (err) {
            console.error("Failed to restore backup", err);
            errorMessage = "Restore failed. Please confirm this is a Vesper backup JSON file.";
        } finally {
            isImporting = false;
            input.value = "";
        }
    }
}
</script>

<!-- A dialog receives its own Escape and backdrop clicks; these handlers are intended. -->
<!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
<dialog
    bind:this={dialogEl}
    on:close={handleClose}
    on:click={handleBackdropClick}
    on:keydown={handleKeydown}
    {...{ closedby: "any" }}
    class="m-auto w-full max-w-md p-0 border border-o3-teal shadow-2xl rounded"
    style={`--dialog-backdrop:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-paper)"};background:var(--vesper-panel)`}
    aria-labelledby="settings-title"
    in:scale={{ start: 0.95, duration: motionDuration(300), easing: quintOut }}
>
    <div class="p-6 max-h-[90vh] overflow-y-auto">
        <div class="mb-6">
            <h2
                id="settings-title"
                tabindex="-1"
                data-safe-action
                class="text-2xl font-headline font-bold mb-2"
                style={`color:${isDark ? "var(--o3-color-palette-white)" : "var(--o3-color-palette-black-90)"}`}
            >
                Settings & Data
            </h2>
            <p
                class="text-sm"
                style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
            >
                Manage your feeds and data
            </p>
        </div>

        {#if errorMessage}
            <div
                id="settings-error"
                role="alert"
                class="mb-4 rounded border border-o3-claret px-3 py-2"
                style={`background:${isDark ? "rgba(126, 15, 51, 0.12)" : "rgba(126, 15, 51, 0.05)"}`}
            >
                <p class="text-sm font-semibold text-o3-claret">Something went wrong</p>
                <p
                    class="text-xs"
                    style={`color:${isDark ? "var(--o3-color-palette-white-80)" : "var(--o3-color-palette-black-70)"}`}
                >
                    {errorMessage}
                </p>
            </div>
        {/if}

        {#if isImporting}
            <div
                role="status"
                aria-live="polite"
                class="mb-4 rounded border border-o3-teal px-4 py-3"
                style={`background:${isDark ? "rgba(17, 153, 142, 0.12)" : "rgba(17, 153, 142, 0.05)"}`}
            >
                <p class="text-sm font-semibold text-o3-teal mb-2">{importProgress.stage}</p>
                {#if importProgress.total > 0}
                    <div class="w-full bg-o3-black-20 rounded-full h-2 mb-2 overflow-hidden">
                        <div
                            class="h-full bg-o3-teal transition-all duration-300 ease-out"
                            style="width: {(importProgress.current / importProgress.total) * 100}%"
                        ></div>
                    </div>
                    <p
                        class="text-xs"
                        style={`color:${isDark ? "var(--o3-color-palette-white-80)" : "var(--o3-color-palette-black-70)"}`}
                    >
                        {importProgress.current} / {importProgress.total}
                        {#if importProgress.currentFile}
                            — {importProgress.currentFile}
                        {/if}
                    </p>
                {:else}
                    <div class="flex items-center gap-2">
                        <div
                            class="motion-safe:animate-spin h-4 w-4 border-2 border-o3-teal border-t-transparent rounded-full"
                        ></div>
                        <p
                            class="text-xs"
                            style={`color:${isDark ? "var(--o3-color-palette-white-80)" : "var(--o3-color-palette-black-70)"}`}
                        >
                            Processing...
                        </p>
                    </div>
                {/if}
            </div>
        {/if}

        <div class="space-y-6">
            <!-- Theme -->
            <div class="space-y-2">
                <h3 class="text-sm font-bold uppercase tracking-wider text-o3-teal">Appearance</h3>
                <button
                    class="btn-vesper-secondary btn-vesper-small w-full"
                    on:click={() => {
                        $themeMode = $themeMode === "dark" ? "light" : "dark";
                    }}
                >
                    Switch to {$themeMode === "dark" ? "Day" : "Night"} Mode
                </button>
            </div>

            <!-- Keyboard Shortcuts -->
            <div class="space-y-2">
                <h3 class="text-sm font-bold uppercase tracking-wider text-o3-teal">
                    Keyboard Shortcuts
                </h3>
                <button
                    class="btn-vesper-secondary btn-vesper-small w-full"
                    on:click={() => {
                        $showHelp = true;
                        $showSettings = false;
                    }}
                >
                    View Shortcuts
                </button>
            </div>

            <!-- Direct Fetch Mode (Desktop) -->
            <div class="space-y-2">
                <div class="flex items-center justify-between">
                    <div>
                        <h3 class="text-sm font-bold uppercase tracking-wider text-o3-teal">
                            Direct Fetch Mode
                        </h3>
                        <p
                            class="text-xs"
                            style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                        >
                            For desktop apps without server proxy
                        </p>
                    </div>
                    <label class="relative inline-flex items-center cursor-pointer">
                        <input
                            type="checkbox"
                            bind:checked={$userSettings.useDirectFetch}
                            class="sr-only peer"
                            aria-label="Direct Fetch Mode"
                        />
                        <div
                            class="w-11 h-6 bg-o3-black-20 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-o3-teal rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-o3-teal"
                        ></div>
                    </label>
                </div>
                {#if $userSettings.useDirectFetch}
                    <p
                        class="text-xs p-2 rounded"
                        style={`background:${isDark ? "rgba(153, 15, 61, 0.12)" : "rgba(153, 15, 61, 0.05)"};color:${isDark ? "var(--o3-color-palette-white-80)" : "var(--o3-color-palette-black-70)"}`}
                    >
                        ⚠️ Some feeds may fail due to CORS. Disable if feeds don't load.
                    </p>
                {/if}
            </div>

            <!-- Add Feed -->
            <div class="space-y-2">
                <h3 class="text-sm font-bold uppercase tracking-wider text-o3-teal">Add Feed</h3>
                <form class="flex gap-3" on:submit|preventDefault={handleAddFeed}>
                    <label for="settings-feed-url" class="sr-only">Feed URL</label>
                    <input
                        id="settings-feed-url"
                        type="text"
                        bind:value={newFeedUrl}
                        placeholder="Feed URL..."
                        class={`input text-sm h-9 rounded-none placeholder-o3-black-50 focus:ring-1 focus:ring-o3-teal flex-1 ${isDark ? "bg-o3-black-80 border-none text-o3-paper" : "bg-o3-white border border-o3-black-20 text-o3-black-90"}`}
                        aria-describedby={errorMessage ? "settings-error" : undefined}
                        disabled={isAddingFeed}
                    />
                    <button
                        type="submit"
                        class="btn-vesper-secondary btn-vesper-small"
                        disabled={!newFeedUrl.trim() || isAddingFeed}
                    >
                        {isAddingFeed ? "Adding..." : "Add"}
                    </button>
                </form>
            </div>

            <!-- OPML -->
            <div class="space-y-2">
                <h3 class="text-sm font-bold uppercase tracking-wider text-o3-teal">
                    OPML Import/Export
                </h3>
                <div class="flex gap-3">
                    <button
                        class="btn-vesper-secondary btn-vesper-small flex-1"
                        on:click={() => document.getElementById("opmlInput")?.click()}
                    >
                        Import OPML
                    </button>
                    <button
                        class="btn-vesper-secondary btn-vesper-small flex-1"
                        on:click={exportOPML}
                    >
                        Export OPML
                    </button>
                </div>
                <input
                    type="file"
                    id="opmlInput"
                    class="hidden"
                    on:change={handleFileSelect}
                    accept=".opml,.xml"
                />
            </div>

            <!-- Backup -->
            <div class="space-y-2">
                <h3 class="text-sm font-bold uppercase tracking-wider text-o3-teal">Full Backup</h3>
                <div class="flex gap-3">
                    <button
                        class="btn-vesper-secondary btn-vesper-small flex-1"
                        on:click={() => document.getElementById("backupInput")?.click()}
                    >
                        Restore Backup
                    </button>
                    <button
                        class="btn-vesper-secondary btn-vesper-small flex-1"
                        on:click={() => exportBackup()}
                    >
                        Backup Data
                    </button>
                </div>
                <input
                    type="file"
                    id="backupInput"
                    class="hidden"
                    on:change={handleBackupSelect}
                    accept=".json"
                />
            </div>

            <!-- Storage -->
            <div class="space-y-2">
                <h3 class="text-sm font-bold uppercase tracking-wider text-o3-teal">Storage</h3>
                <div aria-live="polite" class="space-y-1">
                    {#if !storageSupported}
                        <p
                            class="text-xs"
                            style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                        >
                            Not supported in this browser
                        </p>
                    {:else}
                        <p
                            class="text-xs"
                            style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                        >
                            Offline storage: {storagePersistent === null
                                ? "checking…"
                                : storagePersistent
                                  ? "persistent"
                                  : "best-effort (browser may evict)"}
                        </p>
                        {#if storageUsage !== undefined}
                            <p
                                class="text-xs"
                                style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                            >
                                Using {formatMb(storageUsage)} MB{#if storageQuota !== undefined}
                                    of {formatMb(storageQuota)} MB{/if}
                            </p>
                        {/if}
                    {/if}
                </div>
                {#if storageSupported}
                    <button
                        class="btn-vesper-secondary btn-vesper-small w-full"
                        on:click={handleRequestPersistentStorage}
                    >
                        Request persistent storage
                    </button>
                {/if}
            </div>
        </div>

        <div class="mt-8 text-center">
            <button class="btn-vesper-text" on:click={close}> Close </button>
        </div>
    </div>
</dialog>

<style>
dialog::backdrop {
    background: var(--dialog-backdrop);
}
</style>
