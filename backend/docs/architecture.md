# Backend architecture

Calmify currently deploys as one Node.js process. `server.js` connects the HTTP application, Socket.IO gateway, and MongoDB lifecycle. The frontend still uses the existing `/api/*` routes and Socket.IO events.

| Module | Responsibility |
| --- | --- |
| `config/` | Runtime configuration and shared HTTP and Socket.IO origin policy |
| `http/` | Express middleware, health checks, and route registration by domain |
| `infrastructure/mongo.js` | MongoDB connection, retry, readiness, and shutdown |
| `infrastructure/repositories/` | MongoDB adapters for identity, messaging, care, and safety |
| `packages/identity/` | Registration, login, anonymous accounts, and token refresh |
| `packages/messaging/` | Message HTTP routes, Socket.IO handshake, and realtime events |

The HTTP route map records the boundaries for care, messaging, safety, assistant, and administration. Their existing handlers and models are still shared. MongoDB collection names and document formats carry forward from Milestone A.

The host injects the account repository into identity and the messaging repository into the HTTP and Socket.IO handlers. The adapters own queries, projections, and population. Messaging also receives separate care and safety interfaces and an AI response generator.

## Build and run

From `backend/`, use `npm ci --include=dev` to install and link the workspace packages. `npm run dev` rebuilds the packages and restarts the API on source changes. `npm start` builds before starting, and `npm test` builds before running the integration tests. Render compiles the packages at build time and runs `node server.js`.

Identity and messaging use strict TypeScript and emit CommonJS. The Express host loads them through their workspace package exports. The adapters still use the shared MongoDB models inside the Express host.

## Serializable contracts and write ownership

Workspace repositories exchange plain JSON data with string IDs and ISO timestamps. Mongoose documents, password hashes, save methods, and query objects stay in the host. The authentication middleware passes a plain principal to the workspace routers. Refresh hashes are internal to the identity contract and excluded from profile responses.

| Data | Write owner | Calls from other domains |
| --- | --- | --- |
| Accounts, credentials, token state, profiles, and presence fields on users | Identity | Messaging calls the identity presence port after socket connection, status changes, and disconnect. |
| Messages, edits, deletions, reactions, and read receipts | Messaging | Chatbot, session welcome messages, and safety workflows use the messaging repository. |
| Session state, assignment, escalation, and counters | Care | Messaging requests changes through session operations on the host adapter. |
| Crisis alerts and crisis analysis | Safety | Messaging passes a message ID for analysis and submits user reports through the host adapter. Safety requests message flag updates through the messaging repository. |
| AI conversation state | Assistant | Messaging supplies serializable context and persists the generated reply through the message repository. |

This table defines the service write boundaries. MongoDB still runs with shared collections and credentials. Care and safety operations have dedicated adapters and interfaces in the host. Legacy routes and background workflows also call the owning repositories for session, message, and alert writes. Some legacy callers still pass hydrated records within the host to preserve model hooks and response formatting. Separate deployment will require migrating those callers to commands with serializable inputs and applying separate database permissions. Existing cross-collection workflows can still partially succeed because this migration does not introduce distributed transactions.
