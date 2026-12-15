FROM node:26-alpine AS base
RUN apk add --no-cache openssl && npm install -g pnpm@12.29.0
ENV HUSKY=0
WORKDIR /app

FROM base AS build
# React Router bakes the app's host into the build (react-router.config.ts)
ARG SHOPIFY_APP_URL
RUN test -n "$SHOPIFY_APP_URL" || { echo "Pass --build-arg SHOPIFY_APP_URL=https://your-app-host" >&2; exit 1; }
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm prisma generate && SHOPIFY_APP_URL="$SHOPIFY_APP_URL" pnpm run build \
  && CI=true pnpm prune --prod

FROM base
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app ./
USER node
EXPOSE 3000
CMD ["npm", "run", "docker-start"]
