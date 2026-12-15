# Shopify app development

This app is scaffolded from a Shopify app template. See the README for setup and key decisions.

The app is embedded in the admin iframe: navigate with `Link` and `useSubmit` from `react-router`, never a plain `<a>`, and use the `redirect` returned by `authenticate.admin`, not the one from `react-router`.

Use the [Shopify AI Toolkit](https://shopify.dev/docs/apps/build/ai-toolkit) for all Shopify API and platform work. If missing, install it in the agent host per that page (or `npx skills add Shopify/shopify-ai-toolkit --list` for skill-compatible hosts) — do not add tooling to this repo.
