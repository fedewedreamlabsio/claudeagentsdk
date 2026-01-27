# Testing Guide - Workspace MVP

## Prerequisites
- Backend running on `localhost:8000`
- Frontend running on `localhost:5173`
- Claude CLI installed and configured

## 1. Start Backend

```bash
cd backend
python src/app.py
```

**Expected output:**
```
INFO:     Started server process
INFO:     Waiting for application startup.
INFO:     Application startup complete.
INFO:     Uvicorn running on http://0.0.0.0:8000
```

## 2. Start Frontend

```bash
cd frontend
npm run dev
```

**Expected output:**
```
  VITE v5.x.x  ready in xxx ms

  ➜  Local:   http://localhost:5173/
```

## 3. Test User Registration & Login

1. Open `http://localhost:5173/login`
2. Click "Register" tab
3. Enter:
   - Email: `test@example.com`
   - Password: `password123`
4. Click "Register"
5. Should redirect to main workspace page

## 4. Test Workspace Creation

1. In left sidebar, click "+ New" button
2. Enter:
   - Name: `My Test Workspace`
   - Description: `Testing workspace functionality`
3. Click "Create"
4. Workspace should appear in sidebar and be selected

**Backend verification:**
- Check `backend/workspaces/` directory
- Should see a new folder with UUID name

## 5. Test File Upload

1. With workspace selected, find "Upload Files" section
2. **Option A:** Drag and drop a file
3. **Option B:** Click "browse" and select a file
4. File should appear in the files list below
5. Click delete icon to remove file

**Backend verification:**
- File should be in `backend/workspaces/{workspace-id}/`
- Database should have record in `workspace_files` table

## 6. Test Claude Chat

1. In the chat composer at bottom, type: "List the files in this workspace"
2. Press Enter or click Send
3. Should see:
   - Connection status "Connected" in top bar
   - Claude's response in chat panel
   - Tool events in right sidebar (showing Read/Bash commands)

4. Try uploading a text file, then ask: "Read the content of that file"
5. Claude should read and display the file content

## 7. Test Multiple Workspaces

1. Click "+ New" to create another workspace
2. Name it "Second Workspace"
3. Upload different files to it
4. Switch between workspaces using sidebar
5. Verify files are isolated (each workspace shows only its files)

## 8. Test WebSocket Reconnection

1. While in a workspace with active connection
2. Stop the backend server
3. Frontend should show "Disconnected" status
4. Restart backend
5. Select a different workspace and back
6. Should reconnect

## Common Issues & Fixes

### Issue: "Failed to connect to Claude SDK"
**Fix:**
- Verify Claude CLI is installed: `claude --version`
- Check ANTHROPIC_API_KEY in backend/.env

### Issue: "Invalid token" on WebSocket
**Fix:**
- Logout and login again (token may be expired)
- Check JWT_SECRET_KEY in backend/.env

### Issue: Files not appearing after upload
**Fix:**
- Check backend logs for errors
- Verify workspace directory exists
- Check file permissions on Windows

### Issue: "Workspace not found"
**Fix:**
- Make sure you're logged in as the workspace owner
- Check database for workspace record

## Database Inspection (SQLite)

```bash
cd backend
sqlite3 app.db

# List all workspaces
SELECT id, name, owner_id FROM workspaces;

# List all files
SELECT filename, workspace_id FROM workspace_files;

# Exit
.quit
```

## API Testing with curl

### Create Workspace
```bash
TOKEN="your-jwt-token"
curl -X POST http://localhost:8000/api/workspaces \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "API Test Workspace", "description": "Created via API"}'
```

### List Workspaces
```bash
curl http://localhost:8000/api/workspaces \
  -H "Authorization: Bearer $TOKEN"
```

### Upload File
```bash
WORKSPACE_ID="your-workspace-uuid"
curl -X POST http://localhost:8000/api/workspaces/$WORKSPACE_ID/files \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@path/to/file.txt"
```

## Run + SSE Smoke Tests (Backend)

1. Create a run and confirm it is queued:
   ```bash
   curl -X POST http://localhost:8000/api/runs \
     -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"workspace_id": "<workspace-id>", "message": "Status check"}'
   ```
2. Stream events (SSE) and confirm `text/event-stream`:
   ```bash
   curl -N -H "Authorization: Bearer $TOKEN" \
     "http://localhost:8000/api/runs/<run-id>/events?after=1"
   ```
   Expected events include `status` (queued/completed), `text`, `log`, and `tool_event` as the runner emits them.
3. One-off run (ephemeral workspace):
   ```bash
   curl -X POST http://localhost:8000/api/runs/one-off \
     -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"message": "Quick one-off"}'
   ```
4. One-off with file upload (multipart form):
   ```bash
   curl -X POST http://localhost:8000/api/runs/one-off/files \
     -H "Authorization: Bearer $TOKEN" \
     -F "message=Process the file" \
     -F "files=@path/to/file.txt"
   ```

## Success Criteria

✅ Users can register and login
✅ Users can create multiple workspaces
✅ Users can upload files to workspaces
✅ Users can chat with Claude in workspace context
✅ Claude can read uploaded files
✅ Files are isolated between workspaces
✅ WebSocket connection is stable
✅ Tool events appear in timeline
✅ Cost tracking works

## Next Steps After Testing

1. ✅ Test with 2-3 team members
2. ✅ Gather feedback on UX
3. ✅ Migrate to PostgreSQL (for 20-30 users)
4. ✅ Deploy to Railway
5. ✅ Add workspace sharing (Phase 2)
