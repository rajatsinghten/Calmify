# 🧠 Calmify — AI-Powered Mental Health Support Platform

<div align="center">
  <img src="frontend/public/calmifylogo.png" alt="Calmify Logo" width="180" />
  <p><strong>A comprehensive, secure, and modern mental health platform featuring AI-powered support, real-time peer & professional counseling, and standardized psychological assessments.</strong></p>
</div>

---

## 🔑 Test Credentials

Use these pre-configured accounts to log in and explore the role-based workflows:

| Role | Email | Password | Purpose |
| :--- | :--- | :--- | :--- |
| **Patient** | `patient@calmify.com` | Password from local seed output | Chat with AI, request peer support/counseling, take health tests |
| **Peer Volunteer** | `peer@calmify.com` | Password from local seed output | Accept pending support request sessions, chat with peers |
| **Professional Counselor** | `counselor@calmify.com` | Password from local seed output | Accept clinical sessions, write patient notes & records |
| **Administrator** | `admin@calmify.com` | Password from local seed output | View system analytics and platform moderation metrics |

Run the seed script below against a local Calmify database. It creates missing demo accounts and keeps existing accounts and passwords. Set `SEED_DEFAULT_PASSWORD` or the role-specific `SEED_*_PASSWORD` variables before the first seed to choose the passwords.

---

## ⚡ Getting Started

### 1. Prerequisites
- Node.js (v18+)
- MongoDB Atlas cluster or local MongoDB instance

### 2. Backend Setup
1. Navigate to the backend directory:
   ```bash
   cd backend
   ```
2. Install dependencies:
   ```bash
   npm ci --include=dev
   ```
3. Copy `.env.example` to `.env`. Set two distinct JWT secrets and point `MONGODB_URI` at your running MongoDB instance. The Groq key is optional for local authentication.
4. Optionally create demo users in your local database:
   ```bash
   npm run seed
   ```
5. Start the development server (runs on port `5001`):
   ```bash
   npm run dev
   ```

`GET /health` checks whether the backend process is listening. `GET /api/health` returns HTTP 503 until MongoDB is connected. The backend retries the initial connection with backoff.

### Connect the backend to MongoDB Atlas

Calmify connects directly through the MongoDB driver. The ChatGPT Atlas plugin has a separate connection.

- In Atlas, open **Connect → Drivers** for the target cluster. Use a database user with access to the Calmify database and allow the backend's outbound IP in Atlas.
- For a backend running on your Mac, set the Atlas driver URI as `MONGODB_URI` in the ignored `backend/.env` file. For the hosted backend, set it in the Render service's environment. Include the intended database name in the URI.
- Restart the backend and check `GET /api/health`. It returns HTTP 200 with `database: connected` once the connection is ready.

Switching the URI leaves local data in the local database. Move users and other records separately if the Atlas database needs that data.

### 3. Frontend Setup
1. Navigate to the frontend directory:
   ```bash
   cd ../frontend
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Create a `.env` file based on `.env.example` (points to `http://localhost:5001/api`, matching the backend port).
4. Start the Vite development server (runs on port `8080`):
   ```bash
   npm run dev
   ```

---

## ✨ Core Features

- **AI-Powered Chatbot:** Empathic, context-aware AI psychology assistant using Azure OpenAI (CBT & DBT principles).
- **Crisis Detection & Mitigation:** Scans user inputs for suicide or self-harm keywords, automatically escalates to emergency state, and redirects to Indian national support networks.
- **Real-Time Counseling Chat:** Socket.io-driven chatrooms connecting patients with volunteers (peer support) and professionals (counselors).
- **Standardized Assessments:** Standardized mental wellness questionnaires including PHQ-9 (Depression), GAD-7 (Anxiety), and GHQ-12 (General Health).
- **Counselor Documentation:** Secured case record templates and session ratings.
