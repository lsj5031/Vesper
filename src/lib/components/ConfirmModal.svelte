<script lang="ts">
import { confirmState, closeConfirm } from "../confirm";
import { themeMode } from "../stores";
import { openDialog, onDialogClosed } from "../dialog";

let dialogEl: HTMLDialogElement | null = null;
let confirmed = false;

$: isDark = $themeMode === "dark";

$: if (dialogEl) {
    if ($confirmState.isOpen && !dialogEl.open) {
        openDialog(dialogEl, "[data-safe-action]");
    } else if (!$confirmState.isOpen && dialogEl.open) {
        dialogEl.close();
    }
}

function cancel() {
    finish(false);
}

function confirm() {
    finish(true);
}

function finish(result: boolean) {
    confirmed = result;
    dialogEl?.close();
    onDialogClosed();
    closeConfirm(result);
    confirmed = false;
}

// Backup path when the browser closes the dialog itself (Esc, closedby).
function handleClose() {
    onDialogClosed();
    closeConfirm(confirmed);
    confirmed = false;
}

function handleBackdropClick(e: MouseEvent) {
    if (e.target === dialogEl) cancel();
}

function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape" && dialogEl?.open) {
        e.preventDefault();
        cancel();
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
    class="m-auto w-full max-w-md p-0 border shadow-2xl rounded"
    class:border-o3-claret={$confirmState.isDangerous}
    class:border-o3-teal={!$confirmState.isDangerous}
    style={`--dialog-backdrop:${isDark ? "var(--o3-color-palette-black-90)" : "var(--o3-color-palette-paper)"};background:var(--vesper-panel)`}
    aria-labelledby="confirm-title"
    aria-describedby="confirm-message"
>
    <div class="p-6">
        <div class="mb-6">
            <h2
                id="confirm-title"
                class="text-xl font-headline font-bold mb-2"
                class:text-o3-white={isDark}
                class:text-o3-black-90={!isDark}
            >
                {$confirmState.title}
            </h2>
            <p
                id="confirm-message"
                class="text-sm"
                class:text-o3-black-40={isDark}
                class:text-o3-black-70={!isDark}
            >
                {$confirmState.message}
            </p>
        </div>

        <div class="flex gap-3 justify-end">
            <button
                class="btn-vesper-secondary btn-vesper-small"
                data-safe-action
                on:click={cancel}
            >
                {$confirmState.cancelText}
            </button>
            <button
                class="btn-vesper-small font-semibold uppercase tracking-wide transition-all duration-200 px-4 py-2 rounded border disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-90 active:opacity-80"
                class:bg-o3-claret={$confirmState.isDangerous}
                class:border-o3-claret={$confirmState.isDangerous}
                class:text-white={$confirmState.isDangerous}
                class:bg-o3-teal={!$confirmState.isDangerous}
                class:border-o3-teal={!$confirmState.isDangerous}
                class:text-o3-black-90={!$confirmState.isDangerous}
                on:click={confirm}
            >
                {$confirmState.confirmText}
            </button>
        </div>
    </div>
</dialog>

<style>
dialog::backdrop {
    background: var(--dialog-backdrop);
}
</style>
