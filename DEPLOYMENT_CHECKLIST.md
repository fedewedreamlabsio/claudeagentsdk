# 🚀 Deployment Checklist for Railway

## Before Deployment

### 1. Test Locally ✅
- [ ] Complete all tests in TESTING_GUIDE.md
- [ ] Test with 2-3 team members
- [ ] Verify file uploads work
- [ ] Verify Claude responses are accurate
- [ ] Check that workspaces are isolated

### 2. Prepare for PostgreSQL Migration

Current: SQLite (good for dev, limited for 20-30 users)
Target: PostgreSQL (Railway managed)

**No code changes needed!** SQLModel works with both.

## Railway Backend Setup

### Step 1: Add PostgreSQL Database

1. Go to Railway Dashboard → Your Project
2. Click "New" → "Database" → "Add PostgreSQL"
3. Railway auto-creates and sets `DATABASE_URL` environment variable

### Step 2: Add Storage Volume (for persistent files)

1. In Railway Dashboard → Your Service
2. Click "Volumes" tab
3. Click "New Volume"
   - **Name:** `workspace-files`
   - **Mount Path:** `/data/workspaces`
   - **Size:** 10 GB (can expand later)

### Step 3: Set Environment Variables

In Railway → Your Service → Variables, add:

```env
# Required
ANTHROPIC_API_KEY=sk-ant-api03-your-key-here
JWT_SECRET_KEY=generate-a-random-secret-here
CLAUDE_CLI_PATH=/app/node_modules/.bin/claude
WORKSPACE_ROOT=/data/workspaces
FRONTEND_URL=https://your-frontend.vercel.app

# Auto-set by Railway (don't add manually)
DATABASE_URL=postgresql://...
PORT=...
```

**Generate JWT Secret:**
```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

### Step 4: Deploy Backend

Your `railway.toml` and `nixpacks.toml` are already configured!

```bash
cd backend
git add .
git commit -m "Ready for production deployment"
git push
```

Railway will automatically:
1. Install Python dependencies
2. Install Node.js and Claude CLI
3. Run database migrations (SQLModel creates tables)
4. Start uvicorn server

### Step 5: Verify Backend

Visit: `https://your-backend.railway.app/health`

Should return:
```json
{
  "status": "healthy",
  "active_sessions": 0,
  "environment": "production"
}
```

## Vercel Frontend Setup

### Step 1: Update Environment Variables

In Vercel Project Settings → Environment Variables:

```env
VITE_API_URL=https://your-backend.railway.app
VITE_WS_URL=wss://your-backend.railway.app
```

### Step 2: Deploy

```bash
cd frontend
npm run build  # Test build locally first
vercel --prod  # Or push to GitHub if auto-deployed
```

### Step 3: Update Backend CORS

Once you have your Vercel URL, update Railway backend:

```env
FRONTEND_URL=https://your-app.vercel.app
```

Redeploy backend for CORS to take effect.

## Post-Deployment Testing

### 1. Test Auth Flow
- [ ] Register a new user
- [ ] Login works
- [ ] Token persists on refresh

### 2. Test Workspaces
- [ ] Create workspace
- [ ] Upload file (verify persistence)
- [ ] Delete file
- [ ] Delete workspace

### 3. Test Claude Integration
- [ ] Connect to workspace
- [ ] Send message
- [ ] Claude reads uploaded files
- [ ] Tools work (Read, Write, Edit, Bash)

### 4. Test Multi-User
- [ ] Register 2-3 test users
- [ ] Each user creates workspaces
- [ ] Verify users can't access each other's workspaces
- [ ] Test concurrent Claude sessions

### 5. Test Persistence
- [ ] Upload file
- [ ] Redeploy backend (simulate restart)
- [ ] File should still exist (thanks to Volume)

## Monitoring

### Railway Logs
```bash
railway logs
```

Watch for:
- `✅ ANTHROPIC_API_KEY loaded`
- `Claude CLI installed at /app/node_modules/.bin/claude`
- `INFO:     Started server process`
- WebSocket connections: `Websocket disconnected for session...`

### Database Inspection

Railway provides a PostgreSQL GUI. Access via:
- Railway Dashboard → PostgreSQL service → Data tab

Or use CLI:
```bash
railway run psql $DATABASE_URL

# List workspaces
SELECT name, owner_id, created_at FROM workspaces;

# List files
SELECT filename, workspace_id FROM workspace_files;
```

## Scaling Considerations (20-30 Users)

### Current Setup (Good for 20-30 users)
- ✅ PostgreSQL (Railway)
- ✅ 10 GB Volume
- ✅ Railway Pro plan ($20/month)

### If You Need More Scale (50+ users)
1. **Increase Volume Size:** Railway → Volumes → Resize
2. **Add Redis:** For session caching
3. **CDN for Files:** Upload to S3, sync to workspace
4. **Multiple Instances:** Railway auto-scales with load

## Cost Estimate

### Railway
- Pro Plan: $5/month
- PostgreSQL: ~$5-10/month
- Volume (10GB): ~$1/GB/month = $10/month
- Bandwidth: Included (fair use)
- **Total: ~$20-25/month**

### Vercel
- Hobby Plan: Free (sufficient for 20-30 users)
- Pro Plan: $20/month (if you need more)

### Anthropic API
- Usage-based pricing
- Estimate: $0.10-0.50 per session (depending on usage)
- For 20-30 users: ~$50-200/month (varies greatly)

## Troubleshooting Production Issues

### Issue: Database migration failed
```bash
# Access Railway shell
railway run bash

# Run migrations manually
cd src
python -c "from claudeagentsdk.db import init_db; init_db()"
```

### Issue: Volume not mounted
- Check Railway Volumes settings
- Verify WORKSPACE_ROOT=/data/workspaces
- Restart service

### Issue: Claude CLI not found
- Check Railway build logs for npm install errors
- Verify CLAUDE_CLI_PATH=/app/node_modules/.bin/claude

### Issue: CORS errors
- Verify FRONTEND_URL matches your Vercel domain exactly
- Check Railway logs for CORS middleware config

## Security Checklist

- [ ] JWT_SECRET_KEY is strong and unique
- [ ] ANTHROPIC_API_KEY is not committed to git
- [ ] Database is not publicly accessible (Railway default)
- [ ] HTTPS enabled (Railway default)
- [ ] Rate limiting configured (optional but recommended)

## Phase 2 Features (After MVP Launch)

Once your team is using the MVP:

1. **Workspace Sharing**
   - Invite team members to workspaces
   - Role-based permissions (owner/editor/viewer)

2. **Activity Feed**
   - See who's working in shared workspaces
   - Session history

3. **Better File Management**
   - File preview in UI
   - Folder organization
   - Search files

4. **Analytics**
   - Track API costs per workspace
   - Usage metrics
   - Popular tool usage

See: `MVP_IMPLEMENTATION_PLAN.md` for Phase 2 details.

## Ready to Deploy? ✅

When all checklist items are complete:

```bash
# Backend
cd backend
git push  # Railway auto-deploys

# Frontend
cd frontend
vercel --prod

# Done! 🎉
```

Share the Vercel URL with your team!
