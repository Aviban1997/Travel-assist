FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY backend/package*.json backend/
COPY frontend/package*.json frontend/
RUN npm ci --prefix backend && npm ci --prefix frontend

COPY backend backend
COPY frontend frontend
RUN npm run build --prefix backend
RUN npm run build --prefix frontend

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV DATABASE_PATH=/var/data/wayfare.sqlite

WORKDIR /app/backend

COPY backend/package*.json ./
RUN npm ci --omit=dev

COPY --from=build /app/backend/dist ./dist
COPY --from=build /app/frontend/dist /app/frontend/dist

EXPOSE 3001

CMD ["node", "dist/main.js"]
