# Backend architecture

Calmify currently deploys as one Node.js process. `server.js` connects the HTTP application, Socket.IO gateway, and MongoDB lifecycle. The frontend still uses the existing `/api/*` routes and Socket.IO events.

| Module | Responsibility |
| --- | --- |
| `config/` | Runtime configuration and shared HTTP and Socket.IO origin policy |
| `http/` | Express middleware, health checks, and route registration by domain |
| `infrastructure/mongo.js` | MongoDB connection, retry, readiness, and shutdown |
| `packages/identity/` | Registration, login, anonymous accounts, and token refresh |
| `packages/messaging/` | Message HTTP routes, Socket.IO handshake, and realtime events |

The HTTP route map records the boundaries for care, messaging, safety, assistant, and administration. Their existing handlers and models are still shared. MongoDB collection names and document formats carry forward from Milestone A.

Move database access and business rules behind identity and messaging interfaces before deploying either domain independently. Keep crisis processing and AI forwarding visible as dependencies of messaging so they can be separated without changing client events. Migrate the remaining domains in slices while keeping the existing entry point and route contracts.

## Build and run

From `backend/`, use `npm ci --include=dev` to install and link the workspace packages. `npm run dev` rebuilds the packages and restarts the API on source changes. `npm start` builds before starting, and `npm test` builds before running the integration tests. Render compiles the packages at build time and runs `node server.js`.

Identity and messaging use strict TypeScript and emit CommonJS. The Express host loads them through their workspace package exports. They still call existing JavaScript models and middleware in the host, so deploying them independently requires replacing those shared imports with explicit interfaces.
