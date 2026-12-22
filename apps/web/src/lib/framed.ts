/**
 * Whether the app is open inside another site's page, the one an administrator named in Domain settings
 * (`Framing`), rather than in a window of its own. It can't change while the page is open.
 */
export const isFramed = (): boolean => window.self !== window.top;
