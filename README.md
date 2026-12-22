# Calmify

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="frontend/public/meditation-white.png" />
    <img src="frontend/public/meditation.png" alt="Calmify" width="112" />
  </picture>
  <p><strong>A mental wellbeing project with an AI assistant, retrieval-augmented generation, and real-time support workflows.</strong></p>
</div>

Calmify is an enterprise-oriented software project that brings together AI conversations, peer and counselor session requests, wellbeing assessments, and meditation resources. Its architecture includes role-scoped APIs, domain repositories, optional split-service deployment, and durable notification processing. The current deployment is a project demonstration. See [what is implemented and what remains](#delivery-status) for the scope of its production readiness.

[Open Calmify](https://calmify-tau.vercel.app/) · [Backend readiness](https://calmifybackend.onrender.com/api/v1/health)

## What you can do

| Area | Features |
| --- | --- |
| AI Assistant | Start or revisit a conversation, receive responses grounded in curated sources, and use rule-based fallback when model generation is unavailable. |
| Peer and counselor support | Request a session, follow its status, and chat over Socket.IO. Helpers can review and accept requests within their role. |
| Assessments | Complete GAD-7, PHQ-9, GHQ-12, and a daily-impact question through a guided flow and revisit saved results. |
| Crisis and wellbeing tools | Find crisis resources, browse meditation guides and media, and surface safety alerts to authorized responders when configured. |
| Accounts and administration | Use email or an anonymous session, manage profile details, and access role-specific dashboards, notes, or analytics. |

Calmify provides educational and general wellbeing support. It does not provide diagnosis or emergency response. Automated flags and notifications do not guarantee that a responder will see or act on an alert.

## How retrieval works

The AI Assistant uses **retrieval-augmented generation (RAG)** to supply curated knowledge to Groq before it generates a reply.

1. The Assistant checks for crisis indicators before the standard HTTP retrieval path.
2. The retrieval service redacts common direct identifiers in the search query and selects relevant chunks from approved records in MongoDB's `knowledge_documents` collection.
3. The service fits the selected excerpts into a bounded context and sends them as reference material alongside the request to Groq.
4. The HTTP chat endpoint returns the sources supplied to the model and saves them with the assistant message. Retrieval failures can fall back to generation without retrieved context. Provider failures can fall back to rule-based replies.

The starter collection covers grounding, breathing, thought records, sleep habits, and crisis resources. The HTTP Assistant defaults to the global corpus. Verified members can select a tenant through the API and keep their conversations in that scope. The current default uses MongoDB text search to shortlist up to 24 approved documents, then ranks their chunks by keyword match. Atlas deployments can opt into semantic retrieval with the versioned Vector Search index and Voyage AI automated embeddings. Lexical retrieval remains available as a fallback.

## Architecture

| Component | Responsibility |
| --- | --- |
| React, TypeScript, and Vite | Browser application and guided workflows |
| Express gateway | Health checks, route versioning, and optional routing to split services |
| Identity and Messaging workspaces | Registration, sessions, token rotation, message operations, and Socket.IO |
| Care, Safety, and Assistant | Session assignment, crisis handling, and AI orchestration |
| MongoDB / Atlas | App records, approved knowledge, and notification outbox |
| Redis and notification worker | Optional shared rate limits, room fanout, and retried outbox delivery |
| Groq | Hosted model generation |

The backend runs as one Node process for straightforward hosting or as separate gateway, Identity, Messaging, Safety, Assistant, and notification processes with Docker Compose. Both modes preserve `/api/*`, with equivalent `/api/v1/*` routes. The split deployment still shares MongoDB and JWT configuration.

[Architecture](backend/docs/architecture.md) · [API](backend/docs/api.md) · [Configuration](backend/docs/configuration.md) · [Split deployment](backend/docs/service-deployment.md)

## Run locally

Use Node.js 22 and npm with a local MongoDB instance or a dedicated Atlas development database. Redis is optional in single-process mode.

### Backend

```bash
cd backend
npm ci --include=dev
cp .env.example .env
```

Set `MONGODB_URI` with the development database name and configure distinct `JWT_SECRET` and `JWT_REFRESH_SECRET` values. To enable live AI generation, set `GROQ_API_KEY` and a model the key can access, such as `openai/gpt-oss-20b`. Keep credentials in the ignored `.env` file or the host's secret settings.

```bash
npm run seed:knowledge
npm run dev
```

The seed adds missing starter documents while preserving existing records and approval decisions. The server listens on `http://localhost:5001`. `GET /health` checks process liveness. `GET /api/v1/health` checks database readiness.

### Frontend

In a separate terminal:

```bash
cd frontend
npm ci
cp .env.example .env
npm run dev
```

Open [localhost:8080](http://localhost:8080). The example frontend configuration points to `http://localhost:5001/api`.

### Demo accounts

Run `npm run seed` from `backend/` against a disposable local database. The command prints the seeded credentials, creates accounts for the patient, peer, counselor, and administrator workflows, and preserves existing accounts. `SEED_DEFAULT_PASSWORD` or role-specific `SEED_*_PASSWORD` variables can set the initial passwords.

### Verification

```bash
npm --prefix backend test -- --runInBand --coverage=false
npm --prefix frontend run build
```

The backend integration suite covers authentication, authorization, session and messaging workflows, crisis handling, service boundaries, and retrieval behavior using disposable MongoDB.

Run the [retrieval evaluation](backend/docs/configuration.md#evaluate-retrieval-and-monitor-fallback) against a seeded database to compare lexical and Atlas retrieval on the starter corpus.

## Delivery status

| Area | Current status |
| --- | --- |
| Modular backend | Domain routing, serializable contracts, repository ownership, shared configuration, and API versioning are implemented. Some legacy controllers still perform data access directly. |
| Service extraction | Split processes, Redis coordination, and durable event retries are implemented. Some cross-service operations still use in-process adapters. Database separation, atomic alert and outbox writes, and end-recipient acknowledgment remain open. |
| RAG | Approved starter corpus, lexical and opt-in Atlas semantic retrieval, context budgeting, redaction, fallback, and HTTP citation persistence. The knowledge API enforces authenticated reviewer roles and tenant membership. The browser can switch between shared knowledge and granted spaces. A synthetic starter evaluation and structured retrieval and generation logs support verification and operations. |
| Hosting | The demonstration frontend uses Vercel and the API uses Render with MongoDB Atlas. The repository also includes local Compose and Render Blueprint configuration. |
