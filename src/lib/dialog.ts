/**
 * Helpers for native <dialog> elements.
 * showModal() makes the rest of the page inert and handles Escape.
 */

let returnFocusTo: HTMLElement | null = null;

/**
 * Opens the dialog and moves focus to its safe target.
 * Remembers the opener so focus can go back when the dialog closes.
 */
export function openDialog(
    dialog: HTMLDialogElement | null | undefined,
    focusSelector = '[data-safe-action]'
): void {
    if (!dialog || dialog.open) return;

    const active = document.activeElement;
    if (!returnFocusTo && active instanceof HTMLElement) {
        returnFocusTo = active;
    }

    dialog.showModal();
    dialog.querySelector<HTMLElement>(focusSelector)?.focus();
}

/** Returns focus to the element that opened the dialog. */
export function onDialogClosed(): void {
    const target = returnFocusTo;
    returnFocusTo = null;
    if (target?.isConnected) target.focus();
}
