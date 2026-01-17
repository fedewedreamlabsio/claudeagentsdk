# 🚂 Railway Deployment Guide

## Files Setup

Your Railway deployment is already configured with these files:

### ✅ `backend/railway.toml`
```toml
[build]
builder = "nixpacks"

[deploy]
startCommand = "uvicorn src.app:app --host 0.0.0.0 --port $PORT"
```

### ✅ `backend/nixpacks.toml`
```toml
[phases.setup]
nixPkgs = ["...", "nodejs_20"]

[phases.install]
cmds = [
  "...",
  "npm install --prefix /app @anthropic-ai/claude-code",
  "ls -l /app/node_modules/.bin | grep claude || true",
  "/app/node_modules/.bin/claude --version || true"
]
```

## 📝 Deployment Steps

### 1. **Choose Your Backend Version**

You have two options:

#### Option A: Simple Version (Recommended for Railway)
Rename `src/app_railway.py` to `src/app.py`:
```bash
cd backend/src
rm app.py
mv app_railway.py app.py
```

#### Option B: Keep Complex Version with Auth/DB
Keep the current `src/app.py` (includes authentication, sessions, database)

### 2. **Set Environment Variables in Railway**

Go to your Railway project → Variables → Add these:

```
ANTHROPIC_API_KEY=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
FRONTEND_URL=https://your-frontend-url.vercel.app
CLAUDE_CLI_PATH=/app/node_modules/.bin/claude
```

**Important:** Don't add `JWT_SECRET_KEY` or `WORKSPACE_ROOT` if using the simple version!

### 3. **Deploy to Railway**

```bash
# Make sure you're in the repo root
cd C:\Users\cosmo\Repositories\claudeagentsdk

# Initialize git if not already done
git init
git add .
git commit -m "Railway deployment setup"

# Connect to Railway (if not already connected)
railway login
railway link

# Deploy
git push
```

Railway will automatically:
1. Detect `railway.toml` and `nixpacks.toml`
2. Install Python dependencies from `requirements.txt`
3. Install Node.js and Claude CLI
4. Start the server with uvicorn

### 4. **Verify Deployment**

Check Railway logs for:
```
✅ Claude CLI installed at /app/node_modules/.bin/claude
🚀 Uvicorn running on http://0.0.0.0:PORT
```

Test the health endpoint:
```
https://your-backend-url.railway.app/health
```

Should return:
```json
{
  "status": "healthy",
  "active_users": 0,
  "claude_code_available": true,
  "environment": "production"
}
```

### 5. **Connect Frontend**

Update your frontend environment variables:
```
VITE_API_URL=https://your-backend-url.railway.app
VITE_WS_URL=wss://your-backend-url.railway.app
```

Deploy frontend to Vercel/Netlify.

## 🔧 Troubleshooting

### Claude CLI Not Found
Check Railway build logs for:
```
npm install --prefix /app @anthropic-ai/claude-code
ls -l /app/node_modules/.bin | grep claude
```

### WebSocket Connection Fails
- Ensure `ANTHROPIC_API_KEY` is set in Railway
- Check Railway logs for connection errors
- Verify CORS allows your frontend URL

### API Key Issues
Railway logs should show:
```
✅ ANTHROPIC_API_KEY loaded
```

If not, check Railway environment variables.

## 📊 Simple vs Complex Version

### Simple Version (`app_railway.py`)
- ✅ No database
- ✅ No authentication
- ✅ No user sessions
- ✅ Just WebSocket chat with Claude
- ✅ Perfect for MVP/testing
- **Use endpoint:** `/ws/{user_id}` (any string)

### Complex Version (current `app.py`)
- ✅ SQLite database
- ✅ JWT authentication
- ✅ User sessions with history
- ✅ Session management
- ✅ Tool event tracking
- **Use endpoint:** `/ws/{session_id}` (UUID from `/api/sessions`)

## 🎯 Recommended Approach

For Railway deployment:
1. **Start with Simple Version** - Get it working first
2. **Test thoroughly** - Ensure WebSocket works
3. **Then add features** - Gradually add auth/db if needed

The simple version is what was in "last stable" and it worked perfectly on Railway!

## ⏱️ Scheduled Runs (Cron Dispatcher)

Railway cron jobs run at a minimum interval of 5 minutes. Use a cron-dispatcher function to call the schedule endpoint.

1. Create the function (requires `RAILWAY_TOKEN` or `RAILWAY_API_TOKEN`):
```bash
RAILWAY_TOKEN=YOUR_TOKEN npx -y @railway/cli@latest functions new \
  --path railway/functions/dispatch-schedules.ts \
  --name schedule-dispatch \
  --cron "*/5 * * * *" \
  --serverless true \
  --http false
```

2. Set function variables (use the service name or ID from the create output):
```bash
RAILWAY_TOKEN=YOUR_TOKEN npx -y @railway/cli@latest variable set \
  -s schedule-dispatch \
  BACKEND_URL=https://your-backend-url.railway.app \
  RUNNER_TOKEN=your_runner_token \
  DISPATCH_LIMIT=200
```

The function source lives at `railway/functions/dispatch-schedules.ts`.
