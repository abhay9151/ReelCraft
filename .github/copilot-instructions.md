# Clipforge architecture

The timeline is a JSON document. AI never edits video, it only emits validated operations on the timeline. All heavy work runs in BullMQ workers.

- `apps/web` is the React editing interface.
- `apps/api` provides the HTTP and WebSocket APIs, persists application data in MongoDB, and enqueues jobs in Redis.
- `apps/worker` consumes BullMQ ingest and render jobs.
- `packages/shared` contains the Zod schemas and TypeScript types shared across apps.
