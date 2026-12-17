# Backend architecture

Calmify currently deploys as one Node.js process. `server.js` connects the HTTP application, Socket.IO gateway, and MongoDB lifecycle. The frontend still uses the existing `/api/*` routes and Socket.IO events.

| Module | Responsibility |
| --- | --- |
| `config/` | Runtime configuration and shared HTTP and Socket.IO origin policy |
| `http/` | Express middleware, health checks, and route registration by domain |
| `infrastructure/mongo.js` | MongoDB connection, retry, readiness, and shutdown |
| `infrastructure/repositories/` | MongoDB adapters for identity and messaging |
| `packages/identity/` | Registration, login, anonymous accounts, and token refresh |
| `packages/messaging/` | Message HTTP routes, Socket.IO handshake, and realtime events |

The HTTP route map records the boundaries for care, messaging, safety, assistant, and administration. Their existing handlers and models are still shared. MongoDB collection names and document formats carry forward from Milestone A.

The host injects the account repository into identity and the messaging repository into the HTTP and Socket.IO handlers. The adapters own queries, projections, and population. Messaging also receives crisis processing and AI response generation as dependencies.

## Build and run

From `backend/`, use `npm ci --include=dev` to install and link the workspace packages. `npm run dev` rebuilds the packages and restarts the API on source changes. `npm start` builds before starting, and `npm test` builds before running the integration tests. Render compiles the packages at build time and runs `node server.js`.

Identity and messaging use strict TypeScript and emit CommonJS. The Express host loads them through their workspace package exports. The adapters still use the shared MongoDB models and return records with existing persistence methods. Splitting deployment will require replacing those records with serializable contracts and assigning each service ownership of its writes.
