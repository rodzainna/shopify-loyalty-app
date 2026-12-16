# Loyalty Rewards

An embedded Shopify app for customer loyalty: tiers and monthly campaigns that the merchant sets in the Shopify admin, with no rules hard-coded.

## Status

**In development.** The foundation is in place and the loyalty features are not built yet.

Working today:

- Embedded app scaffold with Shopify authentication and session storage
- `app/uninstalled` and `app/scopes_update` webhooks, with tests
- A discount Function that takes 10% off the order, to prove the path from the app to checkout
- CI, commit hooks, dependency updates and a Docker image

The pages inside the admin are still the demo from Shopify's app template.

## Roadmap

**v1** (this repo, in progress)

- Campaigns set in the admin, each with its own dates, a measure (spend, number of orders or items) and levels with rewards
- Rewards applied at checkout by a Shopify Function, with rules for how campaigns stack
- Progress built from paid, cancelled and refunded orders from the last 60 days, shown in a storefront block
- A privacy page, compliance webhooks and a deployed demo

A custom app that contains a Function needs a Shopify Plus store.

**v2** (planned)

- A merchant setting for how often a reward applies: on every order, or once per customer
- A formula builder to combine rewards, such as (A + B) × C, and a priority order for campaigns
- A free-item reward
- A thank-you page message and a customer account card
- Guest orders matched by email, and order history older than 60 days

## Tech stack

| Area    | Choice                                                                                     |
| ------- | ------------------------------------------------------------------------------------------ |
| App     | React Router 7, React 19, TypeScript 7, Vite 8                                             |
| Shopify | `@shopify/shopify-app-react-router`, App Bridge, Polaris web components, Admin API 2026-10 |
| Data    | Prisma 6 with SQLite                                                                       |
| Quality | Vitest, Oxlint, Prettier, Husky, commitlint, GitHub Actions                                |
| Runtime | Node 26, pnpm 12                                                                           |

## Running locally

You need Node 26, pnpm 12, the [Shopify CLI](https://shopify.dev/docs/apps/tools/cli), and a Partner account with a development store.

```shell
pnpm install
pnpm run dev
```

Before the first run, create an app in your [Dev Dashboard](https://shopify.dev/docs/apps/build/dev-dashboard) and put its Client ID in `shopify.app.toml` as `client_id`.

The CLI supplies the environment variables, creates the local database and opens a tunnel. Press `p` to open the app and install it on your store.

## Trying the discount

The app has no screen for creating the discount yet. With `pnpm run dev` running, press `g` to open GraphiQL and run:

```graphql
mutation {
  discountAutomaticAppCreate(
    automaticAppDiscount: {
      title: "Loyalty test 10%"
      functionHandle: "loyalty-discount"
      discountClasses: [ORDER]
      startsAt: "2026-01-01T00:00:00Z"
    }
  ) {
    automaticAppDiscount {
      discountId
    }
    userErrors {
      field
      message
    }
  }
}
```

Add a product to the cart on the development store, and the discount shows as **10% OFF ORDER** in the cart and at checkout.

## Testing and quality

```shell
pnpm run test
pnpm run lint
pnpm run format:check
pnpm run typecheck
```

All four run before each push, and CI runs them again with a production build.

The webhook tests call the real route handlers with Shopify authentication and the database faked, so they need no credentials and no network.

The discount Function has its own typecheck and tests, which need the Shopify CLI. They also run before each push and in CI.

```shell
pnpm --filter loyalty-discount run typecheck
pnpm --filter loyalty-discount run test
```

## Docker

The app's URL is baked into the build, so pass it as a build argument:

```shell
docker build --build-arg SHOPIFY_APP_URL=https://your-app-host -t loyalty-rewards .
docker run -p 3000:3000 \
  -e SHOPIFY_APP_URL=https://your-app-host \
  -e SHOPIFY_API_KEY -e SHOPIFY_API_SECRET -e SCOPES \
  loyalty-rewards
```

The container runs the database migrations on start. SQLite lives inside the container, so sessions are lost when it is replaced, and only one instance can run. The image has not been deployed to a host yet.

## Key decisions

- **Webhooks act on the shop, not on the session.** Shopify refuses to refresh an expired token once an app is uninstalled, so webhook authentication can return no session while its rows are still stored. The handlers match rows by shop, so tokens are still deleted on uninstall.
- **TypeScript 7 runs beside TypeScript 6.** `tsc` is 7 (`@typescript/native`). The `typescript` package is Microsoft's TypeScript 6 compatibility package, because 7.0 ships no JavaScript API and React Router 7 accepts only TypeScript 5 or 6.
- **Linting is Oxlint.** ESLint 8 is end of life and typescript-eslint can't parse TypeScript 7. Import paths are checked by the compiler, not the linter. A few ESLint rules have no Oxlint equivalent, such as `react/no-deprecated`; `react/prop-types` isn't needed because TypeScript checks props, and Prettier covers the formatting rules.
- **A local type declaration for `<s-app-nav>`.** Shopify's types don't declare it for React 19 yet ([shopify-app-bridge#593](https://github.com/Shopify/shopify-app-bridge/pull/593)).

## Dependency pins

- **React Router is pinned to 7.18.7** (`react-router`, `@react-router/*`). Since 7.18.3, actions compare the browser's full `Origin` with the request URL, and `@react-router/serve` doesn't trust proxies, so behind a TLS-terminating proxy the scheme differs and sign-in form posts return `400 Bad Request`. The Shopify template avoids this by staying on 7.18.2 ([issue #279](https://github.com/Shopify/shopify-app-template-react-router/issues/279)), which keeps React Router's security advisories. Instead, `react-router.config.ts` allows the app's own host, taken from `SHOPIFY_APP_URL`, which `shopify app dev` sets to its tunnel. The allow-list matches that host under any scheme, which is how 7.18.2 treated every request. The host is fixed when the app is built, so a deployed build needs `SHOPIFY_APP_URL` at build time and a rebuild when the app URL changes, or every action returns 400.
- **React Router 7 and Prisma 6 stay on their current majors**, because Shopify's packages don't accept the next ones yet.
- **Overrides in `pnpm-workspace.yaml` lift packages with security advisories** past what their parents allow: `effect` and `deepmerge-ts` under Prisma, and `lodash` and `@graphql-tools/utils` under the GraphQL type generator. `utils` stops at 12, because 13 removes exports the older packages may import. Drop an override once its parent asks for a patched version.
- **`minimatch` has open advisories and no override.** They are fixed only in version 11, which removes `makeRe()`, and `@react-router/fs-routes` calls it to build the routes. `graphql-config` has its own copy that could move, but that would close neither advisory while the route loader's copy stays. The patterns both match come from this project's code and config, not from requests.

## License

All rights reserved: the code is public to be read and evaluated. Parts from Shopify's app template stay under the MIT license, and files generated from Shopify's extension templates remain Shopify's. See [LICENSE](LICENSE).
