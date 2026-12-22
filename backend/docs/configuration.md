# Backend configuration

The runtime configuration is centralized in `backend/config/runtime.js`.
Secrets belong in the deployment environment or an ignored local `.env` file,
never in source control.

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | HTTP listener port | `5001` |
| `MONGODB_URI` | MongoDB or Atlas connection string | local Calmify database |
| `JWT_SECRET` | access-token signing secret | required at startup |
| `JWT_REFRESH_SECRET` | refresh-token signing secret, distinct from access secret | required at startup |
| `TRUST_PROXY_HOPS` | number of trusted reverse-proxy hops | `1` in production, otherwise `0` |
| `API_RATE_LIMIT_MAX` | requests per 15-minute API window | `1000` |
| `AI_RATE_LIMIT_MAX` | requests per 15-minute AI window | `60` |
| `RAG_ENABLED` | set to `false` to disable Assistant knowledge retrieval | `true` |
| `AUTH_RATE_LIMIT_MAX` | unsuccessful login requests per IP per 15-minute window | `30` |
| `REDIS_URL` | Redis connection for shared rate limits and Socket.IO fanout | unset |
| `REDIS_RATE_LIMIT_PREFIX` | namespace for distributed rate-limit keys | `calmify:rate-limit` |
| `CRISIS_NOTIFICATION_OUTBOX_ENABLED` | enqueue crisis deliveries for the notification worker | `false` |
| `REQUEST_BODY_LIMIT` | maximum JSON/form payload accepted by the host | `1mb` |
| `ALLOWED_ORIGINS` | comma-separated browser origins | local development origins |
| `SOCKET_ORIGIN` | extra comma-separated socket origins | none |
| `LOG_LEVEL` | structured log threshold (`debug`, `info`, `warn`, `error`, `silent`) | `info` (`silent` in tests) |
| `SERVICE_NAME` | service identifier attached to JSON logs | `calmify-api` |

`MONGODB_URI` must begin with `mongodb://` or `mongodb+srv://`. Production also
requires it to be explicitly configured. Logs intentionally contain request
metadata only—no query strings, headers, bodies, tokens, or user content.

For Atlas on Render, set `MONGODB_URI` on the backend service with the `calmify`
database in the URI path. Allow the backend service's outbound IP ranges in the
Atlas project network access list. A successful Atlas MCP request verifies Atlas
account access, and only the backend readiness endpoint verifies connectivity
from the deployed process. If startup fails, check `mongodb.connection.retry`
for the failure category and retry interval.

Run `npm run seed:knowledge` from `backend/` with `MONGODB_URI` pointing to the
target database. The command adds missing starter records to
`knowledge_documents` and preserves existing records, including revoked approvals.
The HTTP Assistant uses the global corpus. Its chat response includes the sources
supplied to the model and indicates when a retrieval error degraded the response.
Retrieval uses the MongoDB text index on `title`, `content`, and `tags` to
shortlist up to 24 approved documents before ranking individual chunks. Run the
seed command during deployment setup to initialize the index and starter corpus.
