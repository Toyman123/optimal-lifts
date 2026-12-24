# App theme checkpoint

## Vintage look (current)

The paper and film look lives in `src/vintage.css` (tokens and app) and `src/landingVintage.css` (homepage). `src/theme.css` loads the older sheets in a CSS layer underneath them. To go back to blue, replace the `theme.css` import in `src/main.tsx` with `styles`, `reference`, `cornell`, `landing`, `landingPremium` and `appPremium`, in that order, and restore the theme colors in `index.html` and `public/manifest.webmanifest`.

## Blue look (previous)

The blue app theme is isolated in `src/appPremium.css`. The homepage keeps its own theme files.

For a styling-only rollback from blue, remove the `appPremium.css` import and publish through the normal build and Git push flow. The previous styles remain intact underneath. The Git tag `app-before-blue-2026-11-07` preserves the source before the app-wide theme update.

The update adds page-entry motion, a blue active-navigation highlight, and reduced-motion handling. It does not change authentication, workout storage, notes parsing, cloud synchronization, rest-timer deadlines, or Coach requests.

Visual QA used isolated sample-data fixtures; those temporary fixture files were removed before publication.
