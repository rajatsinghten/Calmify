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
| `RAG_RETRIEVAL_MODE` | use `atlas-vector` for semantic retrieval or `lexical` for MongoDB text search | `lexical` |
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
The HTTP Assistant defaults to the global corpus and supports explicit tenant selection for verified members. Its chat response includes the sources
supplied to the model and indicates when a retrieval error degraded the response.
Retrieval uses the MongoDB text index on `title`, `content`, and `tags` to
shortlist up to 24 approved documents before ranking individual chunks. Run the
seed command during deployment setup to initialize the index and starter corpus.

### Atlas Vector Search

With `MONGODB_URI` pointed at Atlas, run `npm run setup:knowledge-vector` to seed
missing starter records, create the versioned `calmify_knowledge_vector_v1`
index, and verify that it can retrieve a starter source. Rerunning the command
preserves the existing search index and corpus approval decisions.

Set `RAG_RETRIEVAL_MODE=atlas-vector` on the Assistant process only after the
check passes. Atlas generates document and query embeddings using Voyage AI
`voyage-4-lite`. Query text is redacted before embedding. Keep personal
or confidential content out of the knowledge collection and review the project's
embedding data-handling settings before enabling this mode for real users.
Atlas prefilters by approval, tenant, and category. The query checks those fields
again against the underlying records before using their text. Atlas ranks documents
and Calmify selects one excerpt per source. If the index is unavailable or
returns no qualifying matches, the service falls back to lexical retrieval.
Index or query errors mark the response as degraded.
When the HTTP Assistant includes citations, `retrievalMode` identifies the search
path used for those sources. Atlas embedding throughput depends on the project's
rate limits. Use lexical mode if that capacity is unsuitable for the deployment.

### Review and publish knowledge

The operator CLI stages drafts in `knowledge_drafts`, outside the collections
queried and embedded by the Assistant. Use a dedicated operator database
credential for this workflow. `KNOWLEDGE_OPERATOR` labels the submitting or
reviewing operator in the record. It is an audit label supplied by the operator.
Enforce operator identity and access with your deployment's credential and
review process.

A draft file contains `tenantId`, `documentId`, `version` (numeric
`major.minor.patch`), `title`, `category`, `source` (an HTTPS URL),
`content`, and optional `tags`. Use `global` only for content intended for
every deployment user. Keep private records and user conversations out of
this workflow. Review the source, content and intended scope before publishing.

```bash
KNOWLEDGE_OPERATOR=author npm run knowledge:manage -- draft ./guide.json
KNOWLEDGE_OPERATOR=reviewer npm run knowledge:manage -- publish global guide 1.0.0
KNOWLEDGE_OPERATOR=reviewer npm run knowledge:manage -- publish global guide 1.1.0 1.0.0
KNOWLEDGE_OPERATOR=reviewer npm run knowledge:manage -- revoke global guide 1.1.0
```

Drafts are immutable by version through this CLI. Publishing requires a
different operator label from submission and the expected currently published
version for replacements. Revoking a version removes its eligibility for future
retrieval. Historical chat citations still identify the version originally used.
Atlas indexes changes asynchronously. The query rechecks current approval and
scope against the database before passing a result to the model.

### Authenticated reviewers and tenant access

Use the existing account access token on `/api/v1/knowledge/*` (or the
legacy `/api/knowledge/*` alias). An application administrator assigns or
revokes access using `PUT /api/v1/knowledge/:tenantId/members/:userId` with
`{"role":"member|author|reviewer","active":true|false}`. Use one of the three
role names and a JSON boolean. The endpoint records the administrator's
account ID. Anonymous accounts cannot receive grants.

| Operation | Required access in the target scope |
| --- | --- |
| List drafts or read a specific draft | Author or reviewer |
| Submit a draft | Author or reviewer |
| Publish or revoke a document version | Reviewer |
| Grant or revoke access | Application administrator |

Use `GET /knowledge/:tenantId/drafts` or
`GET /knowledge/:tenantId/drafts/:documentId/:version` to review material.
Submit with `POST /knowledge/:tenantId/drafts`. Publish with
`POST /knowledge/:tenantId/drafts/:documentId/:version/publish`. Include
`previousVersion` when replacing an existing published version. Revoke
with `POST /knowledge/:tenantId/documents/:documentId/:version/revoke`.
These paths are relative to the API prefix. The server records the authenticated
account ID and checks that a different account submitted the draft. An admin
still needs an explicit reviewer grant to publish. The database-operator CLI
remains a privileged workflow for operators with direct database access.

For HTTP Assistant routes, send `X-Knowledge-Tenant` with an explicitly
granted tenant ID. Every request verifies the current grant. Conversation
creation, reading, history, and closing use the same scope, including for
existing sessions after a grant is revoked. Requests without the header use
the global corpus and legacy conversations. `GET /api/v1/knowledge/memberships`
lists the caller's active private grants. The browser uses that list for the
knowledge-space selector. It resets the visible conversation when switching
spaces and returns to shared knowledge on `KNOWLEDGE_TENANT_ACCESS_DENIED`.
The care-session realtime Assistant uses the global corpus. Administrators
assign grants through the membership API.

### Evaluate retrieval and monitor fallback

Run against a database holding the starter corpus. The evaluator uses synthetic
queries and reads existing documents. It reports hit rate, mean reciprocal
rank, expected no-match cases, retrieval mode, and degraded fallback. It exits
with status 1 on any failed case or when an Atlas run never uses Vector Search.

```bash
RAG_RETRIEVAL_MODE=lexical npm run knowledge:evaluate
RAG_RETRIEVAL_MODE=atlas-vector npm run knowledge:evaluate
```

The Atlas run waits 22 seconds between cases by default and retries a throttled
case once after 60 seconds. Override the interval with
`RAG_EVALUATION_INTERVAL_MS`. The retrieval test suite runs the lexical baseline
against disposable MongoDB without Atlas or Groq credentials.

At `LOG_LEVEL=info`, use `assistant.rag.retrieval` to track latency, no-match
rates, the share of results served by Atlas, and degraded outcomes. Filter by
`fallbackReason=vector-rate-limited` to distinguish the embedding quota from
other vector errors. `assistant.chat.generation` records response generation
outcomes and source counts for HTTP chat. These events omit message text,
retrieved excerpts, source URLs, and tenant IDs.
