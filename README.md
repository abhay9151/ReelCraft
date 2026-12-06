# ReelCraft

ReelCraft is an AI-native video editor. Upload long raw footage, describe the edit in plain English, and the AI builds an editable timeline you can change, undo, and export.

## Architecture

The project has two independent npm applications. They do not import from each other; the timeline engine is maintained in `backend/src/shared` and copied to the frontend with `npm run sync-shared`.

```mermaid
flowchart LR
  Browser["React editor<br/>Zustand + shared ops"] -->|REST / WebSocket| API["Express API"]
  API --> Mongo[("MongoDB<br/>projects, timelines, assets, metrics")]
  API --> Redis[("Redis<br/>BullMQ + realtime pub/sub")]
  API -->|enqueue ingest / render| Queues["BullMQ queues"]
  Queues --> Worker["FFmpeg workers"]
  Worker -->|originals, proxies, renders| Storage[("S3-compatible storage")]
  Worker -->|transcription| Groq["Groq Whisper"]
  Worker -->|scene vision| Gemini["Gemini"]
  API -->|signed uploads| Cloudinary["Cloudinary"]
  API -->|image search| Openverse["Openverse API"]
  Browser --> Shared["@clipforge/shared<br/>Zod + undo/redo"]
  API --> Shared
  Worker --> Shared
```

The browser edits timeline JSON by sending shared-engine operations; it never edits source media. The API validates and persists versioned timelines and queues background work. Workers handle media processing and rendering, while Redis carries job and collaboration progress.

## Local development

Requirements: Node.js 20+, npm, MongoDB configured as a replica set (or MongoDB Atlas), Redis, and an S3-compatible bucket. FFmpeg and ffprobe are bundled with the backend dependencies.

1. Copy `.env.example` to `.env` and set the service credentials. Keep `.env` private; it is ignored by Git.
2. Install each application independently:

   ```sh
   (cd backend && npm ci)
   (cd frontend && npm ci)
   ```

3. Start the API and worker in separate terminals, then start the frontend:

   ```sh
   # Terminal 1
   cd backend && npm run dev
   # Terminal 2
   cd backend && npm run dev:worker
   # Terminal 3
   cd frontend && npm run dev
   ```

The API health check is `/health`. The frontend defaults to `http://localhost:5173`, the API to `http://localhost:3000`. For local MongoDB, run it as a replica set because project and timeline updates use transactions.

## Render deployment

The root `render.yaml` defines three services: a static frontend, an API web service, and a background worker. Create a Blueprint in Render from this repository and provide the environment variables requested by the Blueprint. Set the frontend's `VITE_API_URL` to the public API origin (for example `https://reelcraft-api.onrender.com`) and the API's `CLIENT_URL` to the frontend origin. The API uses Render's `PORT` automatically and exposes `/health`.

Configure these external services before deploying:

- MongoDB Atlas replica set: `MONGODB_URI`.
- Redis Cloud TLS endpoint: `REDIS_URL` (`rediss://...`).
- S3-compatible object storage: `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`, and a browser-accessible `S3_PUBLIC_BASE_URL`. This storage is required for multipart uploads and rendered output; configure its CORS to permit the frontend origin and `PUT` requests with the `Content-Type` header, exposing `ETag`.
- Cloudinary: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`.
- Auth and AI: a long random `JWT_SECRET`, `GROQ_API_KEY`, and `GEMINI_API_KEY`. `OPENVERSE_API_URL` defaults to `https://api.openverse.org/v1`.

Set secrets in Render's environment dashboard only. Do not commit credentials or add them to `render.yaml`. The API and worker are separate services, so supply each service with the variables listed for it in the Blueprint. Render's ephemeral filesystem is not used as persistent media storage.

## Key API capabilities

The API exposes project CRUD at `/projects`, assets at `/projects/:id/assets`, timeline operations at `/projects/:id/ops`, undo/redo at `/projects/:id/undo` and `/projects/:id/redo`, captions at `POST /projects/:id/captions`, Openverse search/import at `/projects/:id/stock`, AI editing at `POST /projects/:id/agent`, and Shorts generation at `POST /projects/:id/shorts/generate`. AI planning uses `GEMINI_API_KEY`; `GEMINI_MODEL` and `GEMINI_VISION_MODEL` optionally select models. Authenticated timeline edits require `baseVersion`; stale versions return `409 Conflict`.

Cloudinary signed-upload endpoints are `POST /uploads/cloudinary/sign` and `POST /uploads/cloudinary/complete`; Cloudinary secrets remain backend-only. Legacy multipart upload endpoints are `POST /uploads/init`, `/uploads/parts`, `/uploads/complete`, and `/uploads/abort`. Openverse results include attribution and license metadata; check the linked license before using an image commercially.

## Build and tests

```sh
(cd backend && npm run build && npm test)
(cd frontend && npm run build && npm run lint && npm test)
```

To keep the frontend's shared engine copy in sync after editing backend shared schemas or operations, run `npm run sync-shared` from `frontend/`.
