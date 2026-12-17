# Backend architecture

Calmify currently deploys as one Node.js process. `server.js` connects the HTTP application, Socket.IO gateway, and MongoDB lifecycle. The frontend still uses the existing `/api/*` routes and Socket.IO events.

| Module | Responsibility |
| --- | --- |
| `config/` | Runtime configuration and shared HTTP and Socket.IO origin policy |
| `http/` | Express middleware, health checks, and route registration by domain |
| `infrastructure/mongo.js` | MongoDB connection, retry, readiness, and shutdown |
| `modules/identity/` | Registration, login, anonymous accounts, and token refresh |
| `modules/messaging/realtime/` | Socket.IO handshake and event handling |

The HTTP route map records the boundaries for care, messaging, safety, assistant, and administration. Their existing handlers and models are still shared. MongoDB collection names and document formats carry forward from Milestone A.

Move database access and business rules behind identity and messaging interfaces before deploying either domain independently. Keep crisis processing and AI forwarding visible as dependencies of messaging so they can be separated without changing client events. Move the resulting modules into the TypeScript workspace in slices, keeping the existing entry point and route contracts during migration.
