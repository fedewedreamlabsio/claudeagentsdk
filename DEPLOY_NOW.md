# 🚀 Deploy to Railway + Vercel NOW!

## Step 1: Push to GitHub

```bash
git push origin main
```

## Step 2: Deploy Backend to Railway

### 2.1 Add PostgreSQL Database

1. Go to [Railway Dashboard](https://railway.app/dashboard)
2. Select your project (or create new one)
3. Click **"New"** → **"Database"** → **"Add PostgreSQL"**
4. Railway automatically sets `DATABASE_URL` environment variable

### 2.2 Add Storage Volume

1. In Railway → Your Backend Service
2. Click **"Volumes"** tab
3. Click **"New Volume"**
   - **Name:** `workspace-files`
   - **Mount Path:** `/data/workspaces`
   - **Size:** 10 GB

### 2.3 Set Environment Variables

In Railway → Your Backend Service → **"Variables"** tab:

```env
ANTHROPIC_API_KEY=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
JWT_SECRET_KEY=<generate-random-secret>
CLAUDE_CLI_PATH=/app/node_modules/.bin/claude
WORKSPACE_ROOT=/data/workspaces
FRONTEND_URL=<will-add-after-vercel-deploy>
```

**Generate JWT Secret:**
```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

### 2.4 Deploy Backend

Railway should auto-deploy from your GitHub repo. If not:
1. Railway → Settings → Connect to GitHub repo
2. Set **Root Directory:** `backend`
3. Click **"Deploy"**

### 2.5 Get Backend URL

After deployment completes:
- Railway will show you the backend URL (e.g., `https://your-app.railway.app`)
- Copy this URL for frontend setup

## Step 3: Deploy Frontend to Vercel

### 3.1 Set Environment Variables

In [Vercel Dashboard](https://vercel.com/dashboard) → Your Project → **Settings** → **Environment Variables**:

```env
VITE_API_URL=https://your-backend.railway.app
VITE_WS_URL=wss://your-backend.railway.app
```

### 3.2 Deploy

Option A - **Via Vercel CLI:**
```bash
cd frontend
npm install -g vercel
vercel --prod
```

Option B - **Via GitHub:**
1. Vercel → Import Project → Select GitHub Repo
2. Set **Root Directory:** `frontend`
3. Click **"Deploy"**

### 3.3 Update Backend CORS

After Vercel deploys:
1. Copy your Vercel URL (e.g., `https://your-app.vercel.app`)
2. Go back to Railway → Variables
3. Update `FRONTEND_URL` to your Vercel URL
4. Redeploy backend (click "Deploy" in Railway)

## Step 4: Test Production Deployment

1. Visit your Vercel URL
2. Register a new user
3. Create a workspace
4. Upload a file
5. Try chatting with Claude!

## 🔍 Verify Everything Works

### Backend Health Check
```bash
curl https://your-backend.railway.app/health
```

Should return:
```json
{
  "status": "healthy",
  "active_sessions": 0,
  "environment": "production"
}
```

### Check Railway Logs
Railway Dashboard → Your Service → **"Deployments"** → Click latest deployment

Look for:
```
✅ Claude CLI installed at /app/node_modules/.bin/claude
✅ Uvicorn running on http://0.0.0.0:PORT
✅ Application startup complete
```

### Check Database Tables
Railway → PostgreSQL → **"Data"** tab

Should see tables:
- `users`
- `workspaces`
- `workspace_files`
- `workspace_sessions`
- `messages`
- `tool_events`

## 🐛 Troubleshooting

### Issue: "Failed to start Claude Code"
**Fix:** Check Railway logs. Ensure ANTHROPIC_API_KEY is set correctly.

### Issue: CORS errors in frontend
**Fix:** Verify FRONTEND_URL in Railway matches your Vercel URL exactly.

### Issue: Files not persisting
**Fix:** Ensure Volume is mounted at `/data/workspaces` in Railway.

### Issue: Database connection error
**Fix:** Railway should auto-set DATABASE_URL. Check it exists in Variables tab.

## 📊 What's Deployed

✅ Multi-user workspace system
✅ File upload with drag & drop
✅ Claude chat integration
✅ JWT authentication
✅ PostgreSQL database
✅ Persistent file storage
✅ WebSocket streaming

## 🎯 Next: Share with Your Team!

Once deployed, share your Vercel URL with your team:
```
https://your-app.vercel.app
```

They can:
1. Register accounts
2. Create workspaces
3. Upload files
4. Chat with Claude in their workspaces

## 📈 Monitor Usage

### Railway Dashboard
- View active connections
- Monitor database size
- Check storage volume usage
- View deployment logs

### Vercel Analytics
- Track page views
- Monitor function invocations
- Check bandwidth usage

## 💰 Cost Estimate (20-30 users)

**Railway:**
- Pro Plan: $5/mo
- PostgreSQL: ~$5-10/mo
- Volume (10GB): ~$10/mo
- **Total: ~$20-25/mo**

**Vercel:**
- Hobby: Free (good for start)
- Pro: $20/mo (if needed)

**Anthropic API:**
- Usage-based
- Estimate: $50-200/mo (varies)

## 🚀 You're Live!

Congrats! Your team collaboration platform is now live on Railway + Vercel! 🎉
