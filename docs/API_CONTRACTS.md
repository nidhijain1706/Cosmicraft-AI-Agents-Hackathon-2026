# API Contracts (Shared Across Tracks)

Update this file **whenever** an endpoint, request body, response payload, or SSE event format changes so `frontend/`, `backend/`, and `agents/` stay aligned.

## Base URL

- Local Backend: `http://localhost:8000`
- Health Check: `GET /health`

## Endpoints

### `GET /health`
Verifies the backend service is running.

**Response (`200 OK`):**
```json
{
  "status": "ok",
  "service": "cosmicraft-backend"
}
```

### `POST /v1/agents/run` *(Planned)*
Invokes an AI agent workflow and returns (or streams) structured output.

**Request:**
```json
{
  "session_id": "string",
  "query": "string",
  "context": {}
}
```

**Response (`200 OK`):**
```json
{
  "run_id": "string",
  "status": "completed",
  "output": "string",
  "steps": []
}
```
