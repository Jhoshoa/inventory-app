FROM node:20-alpine AS builder

ARG NEXT_PUBLIC_APP_NAME
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_BRAND_NAME
ARG NEXT_PUBLIC_SITE_DOMAIN
# Dominio de las fotos en Cloudflare R2 (= R2_PUBLIC_URL de la API): entra a la CSP.
ARG NEXT_PUBLIC_PHOTOS_URL
ARG NEXT_PUBLIC_SUPPORT_EMAIL
ARG NEXT_PUBLIC_WHATSAPP_NUMBER
ARG BACKEND_API_URL
ARG AUTH_GATEWAY_URL
ARG SENTRY_DSN

ENV NEXT_PUBLIC_APP_NAME=$NEXT_PUBLIC_APP_NAME
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN
ENV NEXT_PUBLIC_BRAND_NAME=$NEXT_PUBLIC_BRAND_NAME
ENV NEXT_PUBLIC_SITE_DOMAIN=$NEXT_PUBLIC_SITE_DOMAIN
ENV NEXT_PUBLIC_PHOTOS_URL=$NEXT_PUBLIC_PHOTOS_URL
ENV NEXT_PUBLIC_SUPPORT_EMAIL=$NEXT_PUBLIC_SUPPORT_EMAIL
ENV NEXT_PUBLIC_WHATSAPP_NUMBER=$NEXT_PUBLIC_WHATSAPP_NUMBER
ENV BACKEND_API_URL=$BACKEND_API_URL
ENV AUTH_GATEWAY_URL=$AUTH_GATEWAY_URL
ENV SENTRY_DSN=$SENTRY_DSN

# Se construye desde la raíz del repo (workspace de pnpm, plan móvil C0): el lockfile es
# uno solo y la web importa paquetes de packages/*. Apps/web/Dockerfile.dockerignore
# deja entrar solo lo necesario.
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/
COPY packages packages
RUN corepack enable && pnpm install --frozen-lockfile --filter inventory-web...
COPY apps/web apps/web
RUN pnpm --filter inventory-web build

FROM node:20-alpine AS runner
WORKDIR /app
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs
# .next tiene que ser del usuario que corre el server: Next escribe ahi su cache
# (ISR, revalidatePath). Siendo de root fallaba con EACCES en .next/cache.
# Con outputFileTracingRoot en la raíz, standalone replica la estructura del repo:
# el server queda en apps/web/server.js.
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /app/apps/web/public ./apps/web/public
USER nextjs
EXPOSE 3010
ENV NODE_ENV=production
ENV PORT=3010
ENV HOSTNAME="0.0.0.0"
CMD ["node", "apps/web/server.js"]
