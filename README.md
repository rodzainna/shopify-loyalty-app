# Loyalty Rewards

An embedded Shopify app for customer loyalty: tiers and monthly campaigns that the merchant sets in the Shopify admin, with no rules hard-coded.

## Status

**In development.** Campaigns can be set up in the admin and published to checkout, but only campaigns that count the items in the cart give a reward there so far. Campaigns that count spend, past orders or items bought can be saved, and wait for customer progress to be built from orders.

Working today:

- A Campaigns page in the admin to create, edit and archive campaigns, each with its own dates, measure and levels, and a setting for how percentages from several campaigns stack
- Rewards of a percent or amount off the order or off chosen products, and free shipping
- A discount Function that applies those rewards and the stacking rules at checkout, from the config the app publishes to a "Loyalty rewards" discount
- Warnings on the Campaigns page when checkout is out of date, or when the discount is deleted, switched off, not started yet or duplicated
- `app/uninstalled` and `app/scopes_update` webhooks, with tests
- CI, commit hooks, dependency updates and a Docker image

Not built yet: order webhooks and customer progress, the import of past orders, the storefront block, the privacy page and compliance webhooks, and a deployed demo.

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
| Data    | Prisma 6 with PostgreSQL 17                                                                |
| Quality | Vitest, Oxlint, Prettier, Husky, commitlint, GitHub Actions                                |
| Runtime | Node 26, pnpm 12                                                                           |

## Running locally

You need Node 26, pnpm 12, Docker (or [OrbStack](https://orbstack.dev)) for the local database, the [Shopify CLI](https://shopify.dev/docs/apps/tools/cli), and a Partner account with a development store.

```shell
pnpm install
cp .env.example .env
pnpm run db:up
pnpm run dev
```

Before the first run, create an app in your [Dev Dashboard](https://shopify.dev/docs/apps/build/dev-dashboard) and put its Client ID in `shopify.app.toml` as `client_id`.

`pnpm run db:up` starts Postgres in a container on port 5433, and `.env` holds its address. The CLI supplies the Shopify environment variables, applies the database migrations and opens a tunnel. Press `p` to open the app and install it on your store. If `pnpm run dev` stops with a Prisma connection error, the database is not running (`pnpm run db:up`) or `.env` is missing. If you ran an earlier version that used SQLite, delete `prisma/dev.sqlite`: it is no longer used.

## Trying the discount

On a Shopify Plus development store, with `pnpm run dev` running and the app installed:

1. Open the app and create a campaign that runs today, measured on **Items in the cart**, with a level and a reward.
2. Save it. The app creates the "Loyalty rewards" discount and publishes the campaign to it.
3. In the store, add enough items to the cart to reach the level and go to checkout. The reward shows as "Loyalty reward" (free shipping shows on the shipping options).

The Function's tests need no store. They build it and run it against a fixture for each reward and stacking case:

```shell
pnpm --filter loyalty-discount run test
```

## Testing and quality

```shell
pnpm run test
pnpm run lint
pnpm run format:check
pnpm run typecheck
```

All four run before each push, and CI runs them again with a production build.

The webhook tests call the real route handlers with Shopify authentication and the database faked, so they need no credentials and no network.

Tests of the code that saves campaigns use a real Postgres, because transactions and database checks are what they prove. They run with the database from `pnpm run db:up`, after its migrations are applied (`pnpm prisma migrate deploy`), and read `DATABASE_URL` from `.env`. CI runs them, but the pre-push hook does not, so it needs no Docker.

```shell
pnpm run test:db
```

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
  -e SHOPIFY_API_KEY -e SHOPIFY_API_SECRET -e SCOPES -e DATABASE_URL \
  loyalty-rewards
```

The container runs the database migrations on start, so `DATABASE_URL` must point at a Postgres database, with a direct connection and not a pooled one (a transaction pooler breaks the migration lock). Hosted databases usually need `?sslmode=require` on the URL. Sessions live in that database, so they survive a replaced container. The image has not been deployed to a host yet.

## Key decisions

- **Webhooks act on the shop, not on the session.** Shopify refuses to refresh an expired token once an app is uninstalled, so webhook authentication can return no session while its rows are still stored. The handlers match rows by shop, so tokens are still deleted on uninstall.
- **One unreadable stored campaign doesn't hide the rest.** The campaign list returns the campaigns it can read and, separately, the ones it can't (a reward or measure that breaks the rules), and an unreadable one can still be archived. Only the mapper's own stored-data errors count as unreadable; any other error is a bug and surfaces instead of being mistaken for bad data.
- **The shop's time zone and currency are remembered for ten minutes.** The Campaigns page needs them on every load, and they almost never change. If Shopify can't be reached, the last known answer is used, but never when Shopify refuses the request (a revoked token must surface). With no earlier answer the lookup throws, because a guessed time zone would put a campaign on the wrong day.
- **The Campaigns page lists an unreadable campaign as "Needs repair", with only Archive.** It is logged once per shop and reason rather than on every page load, so a broken row can't flood the logs.
- **Money and dates follow the admin's locale, the words stay English.** The locale comes from the `locale` parameter Shopify adds to the app's address, reduced to language, script and region, and falls back to `en-US`.
- **The form sends what was typed, as text, and the server reads it.** Amounts and percentages are parsed from the text, never through floating-point numbers (`12.35` is exactly 1235), and the same shared validation that guards the database answers the form, so each message lands next to its field. A comma works as a decimal point.
- **Money is whole minor units, counted with the currency's own digits.** Yen has none and dinar has three, taken from the ISO 4217 table in `Intl`. The checkout Function has no `Intl`, so it carries the short list of currencies that do not have two digits, and a test keeps that list in step with `Intl`.
- **A campaign stores product ids, and the edit page looks up the names.** One Admin query by id reads them. A product the shop no longer has shows as "Deleted product 12" and has to be removed before the campaign can be saved, because a reward for it would silently never apply. If the lookup fails or takes longer than three seconds, the form still opens and shows "Product 123", because the names are for reading only; losing access (a redirect to sign in, a 401 or 403) is not hidden, since every other call will fail too.
- **The Function never fails a checkout.** It reads its config as untrusted: a config it cannot read plans nothing, one campaign that does not read is left out while the others still apply, and any error leaves the cart as it is. Fixed amounts are written in the shop's currency and converted with Shopify's presentment rate, rounded to the nearest minor unit (a half goes up). Until customer progress is synced, only the campaigns that count the items in the cart apply. The discount reads "Loyalty reward" at checkout, so the config carries no names.
- **Free shipping takes 100% off each delivery group.** The Function has a second entry point for shipping. A cart that has earned free shipping gets 100% off each delivery group, so no single rate is picked out, and free shipping never competes with the other rewards. The discount needs the shipping class for this, as it needs the order and product classes for the other rewards.
- **Saving a campaign and publishing it are two steps.** The database is the source of truth, and the save commits first. Publishing then builds the config from every campaign that is not archived (the Function checks the dates itself) and writes it to the "Loyalty rewards" discount, which is created on the first publish and again if the merchant deletes it (the new discount's id is saved the moment Shopify makes it, so a publish that fails afterwards cannot leave a second one behind). Publishes for one shop run one at a time, each reading the database after it has the lock, so the last one always carries the newest state. If Shopify refuses or cannot be reached, the campaign stays saved. Every change counts up `changeSeq` in the same transaction as the change, and a publish records the count it carried as `publishedSeq`; while the two differ, the Campaigns page says checkout is behind and offers "Try again". The calls to Shopify run inside the publish's transaction, which has ten seconds: a slow Shopify shows up as the warning banner, and "Try again" is safe because a publish only ever writes the newest state. If the new discount's id cannot be saved, the discount is deleted again rather than left to be duplicated. A save that would make the config too big for a metafield (9,000 bytes, where Shopify drops anything over 10,000 without an error) is refused whole, so a set that cannot be published is never stored.
- **A lost discount id does not make a second discount.** When the saved id is missing or the discount is gone, publishing first looks through the shop's app discounts for one that belongs to this app, matched on the app's key because the title can be changed by the merchant or copied by another app. It uses the one with the lowest id and never deletes it. Limits: it reads at most five pages (250 discounts) and then fails instead of creating one, extra copies are left alone, a found discount that the merchant switched off or ended is not repaired, and Shopify's search can lag a few seconds behind a create or a delete, so a retry made at once can still miss a new discount.
- **The Campaigns page says when the merchant has undone the discount.** On each load it asks Shopify about the saved discount, and warns when it was deleted, switched off or ended (Shopify calls both "expired"), or is set to start later. Only the merchant's own "Publish again" repairs it, by creating or switching it on again; a normal save leaves the discount's own settings alone, since the merchant may have switched it off on purpose. If Shopify cannot answer, the page shows no warning rather than failing, and the next load asks again.
- **The Campaigns page warns when the shop has more than one of this app's discounts.** A publish updates the saved discount, and a copy would keep its old settings and could give a reward twice. On each load the page reads the first 50 of the shop's app discounts, one call, and warns when two or more are this app's. A shop with more app discounts than that can have copies the page does not see, and a failed read shows no warning. The page only points the merchant to Shopify's Discounts page: the app never deletes a discount it did not just create, and deleting any one is safe, because "Publish again" adopts a remaining one. The page asks to keep one that is switched on, as an adopted copy is not switched on by the publish. A discount problem and an unpublished change come first.
- **`@/` means the repository root.** Code that reaches into another top-level folder, or climbs two or more levels, imports it as `@/shared/loyalty/checkout`. Same-folder and one-level imports stay relative, and Oxlint enforces that. The alias is declared in each `tsconfig.json`; Vite and Vitest read it from there, and so does the bundler that builds the Function. The Function's alias reaches only `shared/`, so it can't import app code.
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
