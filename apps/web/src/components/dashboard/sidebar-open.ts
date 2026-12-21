import { DESKTOP_MEDIA_QUERY } from '@/lib/hooks/use-media-query';

/**
 * Whether the dashboard's side menu is open. `null` until the person opens or
 * closes it: the menu then stands beside the page from the `lg` breakpoint and
 * stays closed on narrower screens. CSS makes that choice, so the server's page
 * and the first render agree and a phone never shows the backdrop for a moment.
 */
export type SidebarOpenState = boolean | null;

/** Whether the screen is wide enough for the menu to stand beside the page. */
export function screenIsDesktop(): boolean {
    if (typeof window.matchMedia !== 'function') {
        return false;
    }
    return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

/** The state after a tap on the menu button or the close button, from what the screen shows now. */
export function toggledSidebarOpen(state: SidebarOpenState, isDesktop: boolean): boolean {
    const isOpenNow = state ?? isDesktop;
    return !isOpenNow;
}

/**
 * Where the side menu stands: off screen, beside the page, or over it. Between
 * `lg` and `xl` a closed menu still sits in the row beside the page, so its
 * negative margin must equal its own width: a larger one pulls the page off
 * the left edge, a smaller one leaves a gap.
 */
export function sidebarPositionClasses(state: SidebarOpenState, isCollapsed: boolean): string {
    if (state === null) {
        return '-left-80 lg:left-0';
    }
    if (state) {
        return 'left-0';
    }
    if (isCollapsed) {
        return '-left-80 lg:-ml-16';
    }
    return '-left-80 lg:-ml-60';
}

/** The header's menu button hides where the menu already stands beside the page. */
export function menuButtonHiddenFrom(state: SidebarOpenState): string {
    if (state === null) {
        return 'lg:hidden';
    }
    return 'xl:hidden';
}

/** The header's search icon hides where the menu, with its own search, stands beside the page. */
export function searchIconHiddenFrom(state: SidebarOpenState): string {
    if (state === false) {
        return 'xl:hidden';
    }
    return 'lg:hidden';
}
