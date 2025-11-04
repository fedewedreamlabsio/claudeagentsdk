# 🚀 Team Collaboration Workspace - Design Document

## 📋 Requirements Summary

### Core Features
✅ **Multi-user team access** - Team members can sign in
✅ **Personal workspaces** - Each user has their own workspaces
✅ **Shared workspaces** - Workspaces can be shared with team members
✅ **File uploads** - Upload files to workspaces before starting sessions
✅ **Multiple sessions** - Users can work on different workspaces simultaneously
✅ **Internal only** - No payments, no external users, team-only

### Key Use Cases

**Scenario 1: Personal Workspace**
```
Alice creates workspace "my-social-media"
- Only Alice can access it
- Alice uploads brand assets, content calendar
- Alice starts Claude session to generate posts
```

**Scenario 2: Shared Workspace**
```
Bob creates workspace "team-website"
- Bob shares with Alice and Carol (read/write)
- All three can upload files
- All three can start Claude sessions
- Claude helps with code, content, design
```

**Scenario 3: Multiple Active Workspaces**
```
Alice is working on:
- Personal: "my-notes" (private)
- Shared: "team-website" (with team)
- Shared: "marketing-campaign" (with Bob)
All sessions active simultaneously!
```

---

## 🏗️ Architecture Overview

### Data Model

```
Users
├── id (UUID)
├── email
├── name
├── password_hash
└── created_at

Workspaces
├── id (UUID)
├── name
├── description
├── owner_id (User who created it)
├── directory_path (/data/workspaces/{workspace_id}/)
├── created_at
└── updated_at

WorkspaceMembers (Sharing/Permissions)
├── id (UUID)
├── workspace_id
├── user_id
├── role (owner | editor | viewer)
└── added_at

WorkspaceFiles
├── id (UUID)
├── workspace_id
├── filename
├── size
├── uploaded_by
└── uploaded_at

Sessions
├── id (UUID)
├── workspace_id
├── user_id
├── started_at
├── ended_at
└── status (active | ended)
```

### Directory Structure

```
/data/workspaces/
├── workspace-uuid-1/          ← Shared by Alice & Bob
│   ├── .workspace.json        ← Metadata
│   ├── brand-guidelines.pdf
│   ├── logo.png
│   └── content-calendar.xlsx
├── workspace-uuid-2/          ← Alice's private
│   ├── .workspace.json
│   └── notes.md
└── workspace-uuid-3/          ← Team workspace
    ├── .workspace.json
    ├── website/
    │   ├── index.html
    │   └── style.css
    └── docs/
        └── plan.md
```

---

## 🎯 Implementation Complexity Levels

### Level 1: MVP (1-2 weeks)
**Features:**
- ✅ Simple email/password auth
- ✅ User can create workspaces
- ✅ Workspaces are private by default
- ✅ Basic file upload
- ✅ WebSocket sessions per workspace
- ❌ No sharing yet
- ❌ No advanced permissions

**Pros:**
- Fast to implement
- Core functionality works
- Team can start using immediately

**Cons:**
- No collaboration yet
- Each person works in isolation

**Effort:** ~1-2 weeks

---

### Level 2: Full (3-4 weeks)
**Features:**
- ✅ Email/password auth with JWT
- ✅ User profiles
- ✅ Create/delete workspaces
- ✅ Invite team members to workspaces
- ✅ Role-based permissions (owner/editor/viewer)
- ✅ File upload/download/delete
- ✅ Multiple concurrent sessions
- ✅ Workspace activity logs
- ✅ List shared workspaces

**Pros:**
- Full team collaboration
- Proper permissions
- Production-ready

**Cons:**
- Takes longer to build
- More complex code

**Effort:** ~3-4 weeks

---

### Level 3: Advanced (Future)
**Features:**
- ✅ Real-time collaboration (see who's online)
- ✅ Workspace templates
- ✅ File versioning
- ✅ Comment threads on files
- ✅ Workspace analytics
- ✅ Export workspace as ZIP
- ✅ GitHub/Google Drive sync
- ✅ Slack notifications

**Effort:** Ongoing

---

## 🛠️ Recommended Approach: Phased Implementation

### Phase 1: MVP (Week 1-2)
**Goal:** Get team using it ASAP

#### Backend Tasks:
1. ✅ Simple user auth (email/password)
2. ✅ User registration endpoint
3. ✅ Login endpoint (returns JWT)
4. ✅ Create workspace (user-scoped)
5. ✅ List my workspaces
6. ✅ Upload file to workspace
7. ✅ WebSocket with auth
8. ✅ Use UUID for workspace directories

#### Frontend Tasks:
1. ✅ Login/Register page
2. ✅ Workspace list view
3. ✅ Create workspace form
4. ✅ File upload component
5. ✅ Chat interface (existing)

**Database:** SQLite on Railway (simple start)

**Outcome:** Team members can:
- Sign up
- Create their own workspaces
- Upload files
- Start Claude sessions

**Timeline:** 1-2 weeks

---

### Phase 2: Sharing (Week 3-4)
**Goal:** Enable collaboration

#### Backend Tasks:
1. ✅ Add workspace sharing endpoint
2. ✅ Invite user to workspace
3. ✅ List workspace members
4. ✅ Check user has access before WebSocket
5. ✅ Role-based permissions (owner/editor/viewer)

#### Frontend Tasks:
1. ✅ Workspace settings modal
2. ✅ Invite team member UI
3. ✅ Show shared workspaces separately
4. ✅ Display workspace members

**Outcome:** Team members can:
- Share workspaces with teammates
- Collaborate on same files
- See who has access

**Timeline:** Week 3-4

---

### Phase 3: Polish (Week 5-6)
**Goal:** Production-ready

#### Features:
1. ✅ Workspace activity feed
2. ✅ Better error handling
3. ✅ File preview (images, PDFs)
4. ✅ Download files
5. ✅ Delete files/workspaces
6. ✅ User settings
7. ✅ Better UI/UX

**Timeline:** Week 5-6

---

## 🔐 Authentication Strategy

### Simple Internal Auth (Recommended)

**Why:**
- No external users → simple is fine
- No need for OAuth, SSO, etc.
- Just email + password + JWT

**Implementation:**
```python
# Registration
POST /api/auth/register
{
  "email": "alice@yourcompany.com",
  "name": "Alice",
  "password": "secure-password"
}

# Login
POST /api/auth/login
{
  "email": "alice@yourcompany.com",
  "password": "secure-password"
}
Response: { "token": "jwt-token" }

# Use token for everything
WebSocket: ws://backend.com/ws?token=jwt-token
HTTP: Authorization: Bearer jwt-token
```

**Security:**
- Hash passwords (bcrypt)
- JWT tokens (expire in 7 days)
- HTTPS only (Railway provides this)
- Rate limiting on login endpoint

---

## 📁 File Upload Strategy

### Option 1: Direct Upload to Workspace (Recommended)

**How it works:**
```
1. User selects workspace
2. Uploads file via REST API
3. File saved to /data/workspaces/{workspace-id}/{filename}
4. File immediately available to Claude
```

**Endpoint:**
```python
POST /api/workspaces/{workspace_id}/files
Content-Type: multipart/form-data

Response:
{
  "file_id": "uuid",
  "filename": "brand-guide.pdf",
  "size": 1024000,
  "path": "/data/workspaces/workspace-uuid/brand-guide.pdf"
}
```

**Pros:**
- Simple
- Files immediately available
- No extra infrastructure

**Cons:**
- Limited by Railway storage (10GB free tier)
- No CDN for fast downloads

---

### Option 2: S3 + Sync (Advanced)

Upload to S3, sync to container before Claude session starts.

**Pros:**
- Unlimited storage
- Fast downloads
- Files persist forever

**Cons:**
- More complex
- Requires AWS account
- Extra cost

**Recommendation:** Start with Option 1, upgrade to Option 2 if needed.

---

## 🔒 Permissions Model

### Roles

| Role | Create Files | Edit Files | Delete Files | Invite Members | Delete Workspace |
|------|-------------|-----------|--------------|----------------|------------------|
| **Owner** | ✅ | ✅ | ✅ | ✅ | ✅ |
| **Editor** | ✅ | ✅ | ✅ | ❌ | ❌ |
| **Viewer** | ❌ | ❌ | ❌ | ❌ | ❌ |

### Access Control

```python
# Before WebSocket connection
def check_workspace_access(user_id, workspace_id):
    # Check if user is owner
    workspace = get_workspace(workspace_id)
    if workspace.owner_id == user_id:
        return True

    # Check if user is member
    member = get_workspace_member(workspace_id, user_id)
    if member and member.role in ['editor', 'viewer']:
        return True

    return False  # Access denied
```

---

## 🗄️ Database Schema

### SQLite (Start Here)

**Pros:**
- Simple setup
- No external service
- Built-in to Railway
- Good for <1000 users

**Cons:**
- Single file (can get slow)
- No built-in replication

### PostgreSQL (Upgrade Later)

**When to switch:**
- >100 active users
- Need better performance
- Want better query tools

**Railway has PostgreSQL add-on:** Just click "Add Database"

---

## 🚀 MVP Implementation Plan (Detailed)

### Week 1: Backend Foundation

**Day 1-2: Database & Auth**
```python
# Models
class User:
    id: UUID
    email: str
    name: str
    password_hash: str
    created_at: datetime

class Workspace:
    id: UUID
    name: str
    owner_id: UUID  # Foreign key to User
    directory_path: str
    created_at: datetime

# Endpoints
POST /api/auth/register
POST /api/auth/login
GET /api/auth/me
```

**Day 3-4: Workspace CRUD**
```python
POST /api/workspaces        # Create
GET /api/workspaces         # List my workspaces
GET /api/workspaces/{id}    # Get one
DELETE /api/workspaces/{id} # Delete
```

**Day 5: File Upload**
```python
POST /api/workspaces/{id}/files     # Upload
GET /api/workspaces/{id}/files      # List files
DELETE /api/workspaces/{id}/files/{file_id}  # Delete
```

**Day 6-7: WebSocket Integration**
```python
# Modify existing WebSocket endpoint
@app.websocket("/ws/{workspace_id}")
async def websocket_endpoint(
    websocket: WebSocket,
    workspace_id: UUID,
    token: str  # From query param
):
    # 1. Verify JWT token
    user = verify_token(token)

    # 2. Check workspace access
    if not user_has_access(user.id, workspace_id):
        await websocket.close(code=403)
        return

    # 3. Get workspace directory
    workspace = get_workspace(workspace_id)

    # 4. Start Claude with workspace directory
    client = ClaudeSDKClient(
        ClaudeAgentOptions(
            cwd=workspace.directory_path,
            ...
        )
    )

    # 5. Connect and chat (existing code)
    ...
```

---

### Week 2: Frontend

**Day 1-2: Auth Pages**
- Login form
- Register form
- Token storage (localStorage)
- Protected routes

**Day 3-4: Workspace Management**
- Workspace list page
- Create workspace modal
- Delete workspace confirmation

**Day 5-6: File Upload**
- File upload dropzone
- File list view
- Upload progress indicator

**Day 7: Integration**
- Connect workspace → chat page
- Show files in workspace
- Test end-to-end

---

## 📊 Complexity Comparison

| Feature | MVP (Week 1-2) | Full (Week 3-4) | Effort Delta |
|---------|---------------|-----------------|--------------|
| Auth | Simple email/pass | + Password reset | +1 day |
| Workspaces | Personal only | + Sharing | +3 days |
| Permissions | Owner only | + Roles (owner/editor/viewer) | +2 days |
| Files | Upload/list | + Download, preview, delete | +2 days |
| UI | Basic | + Polished, responsive | +3 days |
| Testing | Manual | + Automated tests | +2 days |

**Total:** ~2 weeks MVP → ~4 weeks Full

---

## 🎯 Recommendation

### Start with MVP (Week 1-2)

**Why:**
1. ✅ Get team using it fast
2. ✅ Validate the concept
3. ✅ Gather feedback
4. ✅ Iterate based on real usage

**Then add sharing (Week 3-4)**

**Why:**
1. ✅ You'll know what features matter
2. ✅ Team has been using it, can give input
3. ✅ More motivated to build sharing features

---

## 🔧 Tech Stack Recommendation

### Backend
- ✅ FastAPI (you already have this)
- ✅ SQLModel + SQLite (simple, works great)
- ✅ JWT for auth (python-jose)
- ✅ Bcrypt for passwords
- ✅ Claude Agent SDK (existing)

### Frontend
- ✅ React (you already have this)
- ✅ React Router (for pages)
- ✅ Zustand (state management)
- ✅ Axios (HTTP client)
- ✅ Tailwind CSS (styling)

### Infrastructure
- ✅ Railway (backend + database)
- ✅ Railway Volume (workspace files)
- ✅ Vercel (frontend)

**Total cost:** ~$20/month (Railway Pro + Storage)

---

## 📝 Next Steps

### Option A: Start MVP Now
I can help you build:
1. User auth system
2. Workspace management
3. File upload
4. WebSocket with auth

**Timeline:** 1-2 weeks of focused work

### Option B: Design Review
Review this plan with your team:
- Do you need sharing right away?
- What's the team size?
- Any special requirements?

Then we build based on feedback.

### Option C: Prototype First
Build a quick 2-day prototype:
- Basic auth (hardcoded users)
- One workspace per user
- Test with 2-3 team members

See if it works before building full system.

---

## 🤔 Questions to Discuss

1. **Team Size:** How many people will use this?
   - <10 people: SQLite is fine
   - >10 people: Consider PostgreSQL

2. **File Sizes:** What kind of files?
   - Mostly text/code: Direct upload works
   - Large media files: Consider S3

3. **Urgency:** How soon do you need this?
   - ASAP: MVP approach
   - 1 month: Full build

4. **Collaboration Level:**
   - Mostly solo work: Skip sharing for now
   - Heavy collaboration: Build sharing sooner

---

**What do you think?** Should we:
- A) Build MVP (personal workspaces only) first?
- B) Go straight to full build with sharing?
- C) Discuss requirements more?

I'm ready to start building whenever you are! 🚀
