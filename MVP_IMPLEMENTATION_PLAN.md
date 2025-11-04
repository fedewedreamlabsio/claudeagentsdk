# 🚀 MVP Implementation Plan - 20-30 Person Team

## 📊 Overview

**Goal:** Get your team collaborating with Claude Code workspaces in 1-2 weeks

**Team Size:** 20-30 people

**Database:** PostgreSQL (better for concurrent users than SQLite)

**Storage:** Railway Volume (persistent workspace files)

---

## 🗄️ Database Setup

### PostgreSQL on Railway

1. **Add PostgreSQL to Railway project**
   ```
   Railway Dashboard → New → Database → PostgreSQL
   ```

2. **Railway auto-sets these env vars:**
   ```
   DATABASE_URL=postgresql://user:pass@host:5432/dbname
   ```

3. **Update pyproject.toml:**
   ```toml
   [tool.poetry.dependencies]
   psycopg2-binary = "^2.9.9"  # PostgreSQL driver
   ```

### Storage Volume

1. **Add Railway Volume:**
   ```
   Railway Dashboard → Volumes → New Volume
   Name: workspace-files
   Mount Path: /data/workspaces
   Size: 10GB (can increase later)
   ```

2. **Set env var:**
   ```
   WORKSPACES_BASE=/data/workspaces
   ```

---

## 📋 Database Models

### Users Table
```sql
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users(email);
```

### Workspaces Table
```sql
CREATE TABLE workspaces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    description TEXT,
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    directory_path VARCHAR(500) NOT NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_workspaces_owner ON workspaces(owner_id);
```

### Workspace Files Table
```sql
CREATE TABLE workspace_files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    filename VARCHAR(255) NOT NULL,
    original_filename VARCHAR(255) NOT NULL,
    file_size BIGINT NOT NULL,
    mime_type VARCHAR(100),
    uploaded_by UUID NOT NULL REFERENCES users(id),
    uploaded_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_workspace_files_workspace ON workspace_files(workspace_id);
```

### Sessions Table (for tracking)
```sql
CREATE TABLE sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id),
    started_at TIMESTAMP DEFAULT NOW(),
    ended_at TIMESTAMP,
    status VARCHAR(20) DEFAULT 'active'
);

CREATE INDEX idx_sessions_workspace ON sessions(workspace_id);
CREATE INDEX idx_sessions_user ON sessions(user_id);
```

---

## 🔐 Authentication Flow

### Registration
```
1. User fills form: email, name, password
2. POST /api/auth/register
3. Backend hashes password (bcrypt)
4. Creates user in database
5. Returns JWT token
6. Frontend stores token in localStorage
```

### Login
```
1. User enters email, password
2. POST /api/auth/login
3. Backend verifies password hash
4. Returns JWT token
5. Frontend stores token
```

### Protected Requests
```
HTTP Headers:
Authorization: Bearer {jwt-token}

WebSocket:
ws://backend.com/ws/{workspace_id}?token={jwt-token}
```

---

## 🔌 API Endpoints

### Auth Endpoints
```
POST   /api/auth/register     - Create new user
POST   /api/auth/login        - Login, get JWT
GET    /api/auth/me           - Get current user (requires auth)
POST   /api/auth/logout       - Invalidate token (optional)
```

### Workspace Endpoints
```
GET    /api/workspaces                    - List my workspaces
POST   /api/workspaces                    - Create workspace
GET    /api/workspaces/{id}               - Get workspace details
PUT    /api/workspaces/{id}               - Update workspace
DELETE /api/workspaces/{id}               - Delete workspace
```

### File Endpoints
```
GET    /api/workspaces/{id}/files         - List files
POST   /api/workspaces/{id}/files         - Upload file
GET    /api/workspaces/{id}/files/{file_id} - Download file
DELETE /api/workspaces/{id}/files/{file_id} - Delete file
```

### WebSocket
```
WS     /ws/{workspace_id}?token={jwt}     - Chat with Claude
```

---

## 📁 File Upload Implementation

### Backend (FastAPI)
```python
from fastapi import UploadFile, File
import shutil

@app.post("/api/workspaces/{workspace_id}/files")
async def upload_file(
    workspace_id: UUID,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    # 1. Verify user owns workspace
    workspace = db.get(Workspace, workspace_id)
    if not workspace or workspace.owner_id != current_user.id:
        raise HTTPException(403, "Access denied")

    # 2. Generate safe filename
    safe_filename = secure_filename(file.filename)
    file_path = Path(workspace.directory_path) / safe_filename

    # 3. Save file to workspace directory
    with file_path.open("wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    # 4. Create database record
    workspace_file = WorkspaceFile(
        workspace_id=workspace_id,
        filename=safe_filename,
        original_filename=file.filename,
        file_size=file_path.stat().st_size,
        mime_type=file.content_type,
        uploaded_by=current_user.id
    )
    db.add(workspace_file)
    db.commit()

    return workspace_file
```

### Frontend (React)
```javascript
const uploadFile = async (workspaceId, file) => {
  const formData = new FormData();
  formData.append('file', file);

  const response = await axios.post(
    `/api/workspaces/${workspaceId}/files`,
    formData,
    {
      headers: {
        'Content-Type': 'multipart/form-data',
        'Authorization': `Bearer ${token}`
      }
    }
  );

  return response.data;
};
```

---

## 🔒 Security Considerations

### Password Hashing
```python
from passlib.context import CryptContext

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

def hash_password(password: str) -> str:
    return pwd_context.hash(password)

def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)
```

### JWT Tokens
```python
from jose import JWTError, jwt
from datetime import datetime, timedelta

SECRET_KEY = os.getenv("JWT_SECRET_KEY")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_DAYS = 7

def create_access_token(user_id: str) -> str:
    expire = datetime.utcnow() + timedelta(days=ACCESS_TOKEN_EXPIRE_DAYS)
    to_encode = {"sub": user_id, "exp": expire}
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)

def verify_token(token: str) -> dict:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        return payload
    except JWTError:
        raise HTTPException(401, "Invalid token")
```

### Rate Limiting
```python
# Add to prevent brute force login attempts
from slowapi import Limiter
from slowapi.util import get_remote_address

limiter = Limiter(key_func=get_remote_address)

@app.post("/api/auth/login")
@limiter.limit("5/minute")  # Max 5 login attempts per minute
async def login(...):
    ...
```

---

## 🎨 Frontend Structure

### Pages
```
/                           → Redirect to /login or /dashboard
/login                      → Login page
/register                   → Register page
/dashboard                  → Workspace list
/workspace/{id}             → Workspace detail + chat
/workspace/{id}/settings    → Workspace settings (Phase 2)
```

### Components
```
src/
├── pages/
│   ├── AuthPage.jsx           → Login/Register
│   ├── DashboardPage.jsx      → Workspace list
│   └── WorkspacePage.jsx      → Chat + files
├── components/
│   ├── auth/
│   │   ├── LoginForm.jsx
│   │   └── RegisterForm.jsx
│   ├── workspace/
│   │   ├── WorkspaceCard.jsx
│   │   ├── CreateWorkspaceModal.jsx
│   │   ├── FileUpload.jsx
│   │   └── FileList.jsx
│   └── chat/
│       ├── ChatInterface.jsx  (existing)
│       └── MessageList.jsx    (existing)
├── hooks/
│   ├── useAuth.js
│   ├── useWorkspaces.js
│   └── useWorkspaceSession.js (existing, update for auth)
└── store/
    ├── useAuthStore.js        (existing, keep)
    └── useWorkspaceStore.js   (new)
```

---

## 📦 Dependencies to Add

### Backend
```toml
[tool.poetry.dependencies]
psycopg2-binary = "^2.9.9"      # PostgreSQL
passlib = {extras = ["bcrypt"], version = "^1.7.4"}  # Password hashing
python-multipart = "^0.0.9"     # File uploads
slowapi = "^0.1.9"              # Rate limiting
```

### Frontend
```json
{
  "dependencies": {
    "react-router-dom": "^6.20.0",
    "react-dropzone": "^14.2.3"
  }
}
```

---

## 🚀 Deployment Checklist

### Railway Backend

1. **Add PostgreSQL database**
2. **Add Volume for files**
3. **Set environment variables:**
   ```
   ANTHROPIC_API_KEY=your-key
   JWT_SECRET_KEY=generate-random-secret-here
   WORKSPACES_BASE=/data/workspaces
   CLAUDE_CLI_PATH=/app/node_modules/.bin/claude
   FRONTEND_URL=https://your-frontend.vercel.app
   DATABASE_URL=postgresql://... (auto-set by Railway)
   ```
4. **Deploy backend**
5. **Run migrations** (create tables)

### Vercel Frontend

1. **Set environment variables:**
   ```
   VITE_API_URL=https://your-backend.railway.app
   VITE_WS_URL=wss://your-backend.railway.app
   ```
2. **Deploy**

---

## ⏱️ Timeline

### Week 1: Backend
- **Day 1-2:** Database models + Auth endpoints
- **Day 3-4:** Workspace CRUD + File upload
- **Day 5:** WebSocket integration with auth
- **Day 6-7:** Testing, bug fixes

### Week 2: Frontend
- **Day 1-2:** Auth pages (login/register)
- **Day 3-4:** Dashboard + workspace list
- **Day 5-6:** File upload UI + integration
- **Day 7:** Testing, polish, deploy

---

## 🧪 Testing Plan

### Manual Testing Checklist
```
□ Register new user
□ Login with credentials
□ Create workspace
□ Upload file to workspace
□ Start WebSocket session
□ Verify Claude can see uploaded files
□ Create second workspace
□ Verify workspaces are isolated
□ Delete file
□ Delete workspace
□ Logout
```

### Load Testing (with 20-30 users)
```
□ 10 concurrent users creating workspaces
□ 20 users uploading files simultaneously
□ 15 active WebSocket sessions
□ Database query performance
□ File I/O performance
```

---

## 📈 Success Metrics

After MVP launch, track:
- ✅ Number of registered users (target: 20-30)
- ✅ Number of workspaces created
- ✅ Number of files uploaded
- ✅ Number of active sessions
- ✅ User feedback on usability
- ✅ Performance (page load times, WebSocket latency)

---

## 🔮 Phase 2 Preview (Week 3-4)

After MVP is live and being used, add:
- ✅ Workspace sharing (invite teammates)
- ✅ Permissions (owner/editor/viewer)
- ✅ Shared workspace view
- ✅ Activity feed
- ✅ Better file management

---

## 🎯 Next Steps

**Ready to start building!**

Should I:
1. ✅ Start with database models and auth system?
2. ✅ Create the updated backend code?
3. ✅ Build frontend auth pages?

Let me know and I'll start coding! 🚀
