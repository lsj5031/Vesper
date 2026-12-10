<script lang="ts">
import { onMount } from "svelte";
import { showHelp, themeMode } from "../stores";
import { scale } from "svelte/transition";
import { quintOut } from "svelte/easing";
import { openDialog, onDialogClosed } from "../dialog";
import { motionDuration } from "../motion";

let dialogEl: HTMLDialogElement | null = null;

onMount(() => openDialog(dialogEl, "[data-safe-action]"));

function close() {
    dialogEl?.close();
    onDialogClosed();
    $showHelp = false;
}

// Backup path when the browser closes the dialog itself (Esc, closedby).
function handleClose() {
    onDialogClosed();
    $showHelp = false;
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
    aria-labelledby="help-title"
    in:scale={{ start: 0.95, duration: motionDuration(300), easing: quintOut }}
>
    <div class="p-6 max-h-[90vh] overflow-y-auto">
        <div class="mb-6">
            <h2
                id="help-title"
                tabindex="-1"
                data-safe-action
                class="text-2xl font-headline font-bold mb-2"
                style={`color:${isDark ? "var(--o3-color-palette-white)" : "var(--o3-color-palette-black-90)"}`}
            >
                Keyboard Shortcuts
            </h2>
            <p
                class="text-sm"
                style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
            >
                Press Escape to close
            </p>
        </div>

        <div class="space-y-3">
            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Next Article</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >j</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Previous Article</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >k</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Focus Reader / List</span
                >
                <div class="flex gap-1">
                    <kbd
                        class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                        style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                        >l</kbd
                    >
                    <span
                        class="text-xs"
                        style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                        >/</span
                    >
                    <kbd
                        class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                        style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                        >h</kbd
                    >
                </div>
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Go to Top / Bottom</span
                >
                <div class="flex gap-1">
                    <kbd
                        class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                        style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                        >gg</kbd
                    >
                    <span
                        class="text-xs"
                        style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                        >/</span
                    >
                    <kbd
                        class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                        style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                        >G</kbd
                    >
                </div>
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Refresh All Feeds</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >r</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Toggle All / Unread Filter</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >u</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Unsubscribe from Current Feed</span
                >
                <div class="flex gap-1">
                    <kbd
                        class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                        style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                        >Shift</kbd
                    >
                    <span
                        class="text-xs"
                        style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                        >+</span
                    >
                    <kbd
                        class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                        style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                        >u</kbd
                    >
                </div>
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Go to Starred Articles</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >*</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Go to All Articles</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >a</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Toggle Sidebar</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >b</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Toggle Article List (Zen Mode)</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >z</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Toggle Help</span
                >
                <div class="flex gap-1">
                    <kbd
                        class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                        style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                        >?</kbd
                    >
                    <span
                        class="text-xs"
                        style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                        >or</span
                    >
                    <kbd
                        class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                        style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                        >Shift</kbd
                    >
                    <span
                        class="text-xs"
                        style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                        >+</span
                    >
                    <kbd
                        class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                        style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                        >/</kbd
                    >
                </div>
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Star / Unstar Current Article</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >s</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Open Original Link</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >o</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Scroll Down Page</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >Space</kbd
                >
            </div>

            <div class="flex justify-between items-start">
                <span
                    class="text-sm"
                    style={`color:${isDark ? "var(--o3-color-palette-black-40)" : "var(--o3-color-palette-black-70)"}`}
                    >Close Modals</span
                >
                <kbd
                    class="border rounded px-2 py-1 text-xs font-mono text-o3-teal"
                    style={`background:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-black-10)"};border-color:${isDark ? "var(--o3-color-palette-black-30)" : "var(--o3-color-palette-black-20)"}`}
                    >Esc</kbd
                >
            </div>
        </div>

        <div class="mt-6 text-center">
            <button class="btn-vesper-text" on:click={close}> Close </button>
        </div>
    </div>
</dialog>

<style>
dialog::backdrop {
    background: var(--dialog-backdrop);
}
</style>
