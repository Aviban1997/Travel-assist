# Wayfare

Wayfare is a trip-planning workspace for flights, stays, transport, places to visit, guides, visas, fees, research links, and notes. Every trip detail can have an optional price. Prices share the trip's selected currency and are stored as integer minor units (for example, cents or yen) to avoid floating-point rounding.

## Requirements

- Node.js 22+
- npm

## Run locally

Start the NestJS API (SQLite is created at `backend/data/wayfare.sqlite` by default):

```sh
cd backend
npm install
npm run start:dev
```

In another terminal, start the React app:

```sh
cd frontend
npm install
npm run dev
```

Open the Vite URL shown in the terminal (usually `http://localhost:5173`). Vite proxies `/api` requests to the API on port `3001`.

## Database configuration

Local development uses SQLite at `backend/data/wayfare.sqlite` by default. Set `DATABASE_PATH` to choose another file path; the parent directory is created automatically. When `DATABASE_URL` is set, the API uses PostgreSQL and `DATABASE_SCHEMA` selects its schema (defaults to `travel`).

Schema synchronization is enabled for this MVP. The API creates the PostgreSQL schema if it does not exist. `PORT` can override the API port.

## Vercel deployment

The root `Dockerfile` runs the React frontend and NestJS API together in one Vercel Container Runtime deployment. Set the Vercel project framework to **Container**. The project expects `DATABASE_URL` and `DATABASE_SCHEMA=travel` in its Production environment. Set `DATABASE_URL` to the Supabase PostgreSQL connection string (use its serverless-friendly pooled connection) directly in Vercel project settings; do not commit it to source or paste it into chat. `.vercelignore` excludes the local SQLite database and generated files from deployment uploads.

To migrate the local SQLite trips into an empty Supabase schema, make `DATABASE_URL` available in your local environment and run:

```sh
cd backend
npm run migrate:postgres
```

The migration refuses to merge into a non-empty target schema and verifies the row counts afterward. The local SQLite file is excluded from Docker images and Vercel source deployment.

## Docker

The root `Dockerfile` builds the React frontend and NestJS API into one container. The API serves the built frontend, and the SQLite database remains at the configured file path.

Build and run locally with a persistent Docker volume:

```sh
docker build -t wayfare .
docker run --rm -p 3001:3001 -e DATABASE_PATH=/var/data/wayfare.sqlite -v wayfare-data:/var/data wayfare
```

To use the existing local database in a local container, mount its directory instead of an empty Docker volume:

```sh
docker run --rm -p 3001:3001 -e DATABASE_PATH=/var/data/wayfare.sqlite -v "$(pwd)/backend/data:/var/data" wayfare
```

For Render, attach a persistent disk mounted at `/var/data` and set `DATABASE_PATH=/var/data/wayfare.sqlite`. Render persistent disks require a paid web service; without the disk, database changes are ephemeral. The SQLite file is excluded from the Docker image, so transfer it to the persistent disk before first startup to retain existing trips. This app currently has no login, so anyone who can reach a public deployment can view and change its trip data.

## Trip data and research

Trip records and details are stored by the API in SQLite. Visa items can track the destination, visa type, application date, status, and reference; fee items can track the fee type, payee, due or payment date, and reference. Taxi bookings can include an optional driver phone number; valid taxi and guide numbers appear as one-tap call links on the trip overview. Web searches open Google in a new tab; add a Research item to save a useful URL and notes to a trip. The Places tab is a dedicated table with visit details, photos, and prices. In the place form, use **Search Google Images** to find a photo, then paste its direct URL to preview and save it. Image search opens external results rather than downloading images automatically.

## API

- `GET/POST /api/trips`
- `GET/PATCH/DELETE /api/trips/:tripId`
- `POST /api/trips/:tripId/items`
- `PATCH/DELETE /api/trips/:tripId/items/:itemId`

## Gemini itinerary drafts (Preview)

Add a Gemini Developer API key as a **server-side** `GEMINI_API_KEY` in Vercel, scoped to **Preview** for `feat/trip-map`. Redeploy after setting it. Do not prefix the key with `VITE_` or put it in source control. The optional server-side `GEMINI_MODEL` defaults to `gemini-3.1-flash-lite`. Use the AI planner only on a protected preview; generation is disabled on Vercel Production. The per-instance limiter is a guardrail, not a project-wide spend cap.

Open **Itinerary → Plan with AI**, generate a draft for a dated trip of 1–14 days, select the suggestions to keep, then add them. Only destination, dates and typed preferences go to Gemini. Existing bookings, contacts and payment details are not sent, and generating a draft does not change the trip.
