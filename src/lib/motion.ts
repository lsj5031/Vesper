/** Motion helpers that follow the operating system setting. */

export function prefersReducedMotion(): boolean {
    return (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
}

export function motionDuration(ms: number): number {
    return prefersReducedMotion() ? 0 : ms;
}

export function scrollBehavior(): ScrollBehavior {
    return prefersReducedMotion() ? "auto" : "smooth";
}
