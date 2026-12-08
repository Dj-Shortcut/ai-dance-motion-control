# RIG

Before changing the interface, read [the interface contract](docs/interface-contract.md).
The visual style comes from the Claude canvas in
[docs/design-reference/claude-mobile](docs/design-reference/claude-mobile/canvas.json).
The customer flow is four separate screens: Start (one photo + one video),
Choose (where, fragment, Standard/Pro), Confirm, Result. Keep one screen at a
time; do not turn it back into one long editor.

The flow sells three fixed products (`web/fixed-products.mjs`): photo-standard
(1 video), photo-pro (2 videos), video-swap (2 videos). Customers count whole
videos (250 credit cents each); never show a euro or per-second price inside the
flow. The server quote is still created and only the explicit `Start mijn video`
confirmation (with passkey where required) starts a paid job. A low balance turns
the main action into `Koop video's`, which opens the existing Mollie buy sheet.

Do not reintroduce the trial (proefje), price calculation, A/B reference
composer, More options (close-up/angles), cleanup mask UI or settings modal in
the customer flow. Do not copy the canvas's mock prices, countdowns, progress
percentages, sign-in claims or simulated result controls. Use real
capabilities, media, quotes and job states.

Reuse the single sticky main action. Preserve the user's own choices and the
existing account, security and payment gates. Verify behavior behind visible
controls and inspect desktop and phone layouts (`cd web && npm run preview:ui`
runs a local fake backend on http://localhost:8788). Keep implementation,
publication, local provider fixtures and actual paid output acceptance distinct
when reporting results.
