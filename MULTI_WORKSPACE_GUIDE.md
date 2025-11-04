# 🗂️ Multi-Workspace Architecture Guide

## 📋 Overview

The multi-workspace setup allows each user to have **multiple isolated workspaces**, each working in its own directory. Perfect for:

- 🎨 **Social Media** workspace - Your social media content files
- 📝 **Notes** workspace - Personal notes and documents
- 💼 **Work Projects** workspace - Professional projects
- 🌐 **Personal Website** workspace - Website code and assets
- And more!

## 🏗️ Architecture

### Directory Structure

```
/app/workspaces/
├── user123/
│   ├── social-media/
│   │   ├── README.md
│   │   ├── posts.md
│   │   └── images/
│   ├── notes/
│   │   ├── README.md
│   │   ├── daily-notes.md
│   │   └── ideas.txt
│   └── personal-website/
│       ├── README.md
│       ├── index.html
│       └── style.css
└── user456/
    └── my-project/
        └── README.md
```

### How It Works

1. **Each workspace = Separate directory**
   - User `user123` with workspace `social-media` → `/app/workspaces/user123/social-media/`
   - Claude Code's `cwd` is set to this directory
   - All Read/Write/Edit operations happen within this folder

2. **Isolation**
   - Files in `social-media` workspace don't mix with `notes` workspace
   - Each workspace is completely independent
   - Multiple workspaces can be active simultaneously

3. **Security**
   - Path sanitization prevents directory traversal attacks
   - Each workspace is restricted to its own folder
   - Users can only access their own workspaces

## 🔌 API Endpoints

### WebSocket Connection
```
ws://your-backend.railway.app/ws/{user_id}/{workspace_name}
```

**Examples:**
```
ws://localhost:8000/ws/user123/social-media
ws://localhost:8000/ws/user123/notes
ws://localhost:8000/ws/alice/personal-website
```

### REST API

#### List User's Workspaces
```http
GET /workspaces/{user_id}
```

**Response:**
```json
{
  "workspaces": [
    {
      "name": "social-media",
      "path": "/app/workspaces/user123/social-media",
      "files_count": 15
    },
    {
      "name": "notes",
      "path": "/app/workspaces/user123/notes",
      "files_count": 8
    }
  ]
}
```

#### Create New Workspace
```http
POST /workspaces/{user_id}/{workspace_name}
```

**Response:**
```json
{
  "status": "created",
  "workspace": "social-media",
  "path": "/app/workspaces/user123/social-media"
}
```

## 💻 Frontend Integration

### Simple HTML Example

```html
<script>
const userId = 'user123';
const workspaceName = 'social-media'; // or 'notes', 'personal-website', etc.

const ws = new WebSocket(`ws://localhost:8000/ws/${userId}/${workspaceName}`);

ws.onmessage = (event) => {
  const data = JSON.parse(event.data);

  if (data.type === 'ready') {
    console.log('Connected to workspace:', data.workspace.name);
    console.log('Working directory:', data.workspace.path);
  }
};

// Send a message
ws.send(JSON.stringify({
  message: "Create a file called ideas.txt with my social media post ideas"
}));
</script>
```

### React Hook Example

```javascript
// useMultiWorkspace.js
export const useMultiWorkspace = (userId, workspaceName) => {
  const [ws, setWs] = useState(null);
  const [workspaceInfo, setWorkspaceInfo] = useState(null);

  useEffect(() => {
    const socket = new WebSocket(
      `ws://localhost:8000/ws/${userId}/${workspaceName}`
    );

    socket.onmessage = (event) => {
      const data = JSON.parse(event.data);

      if (data.type === 'ready') {
        setWorkspaceInfo(data.workspace);
      }
    };

    setWs(socket);

    return () => socket.close();
  }, [userId, workspaceName]);

  return { ws, workspaceInfo };
};

// Usage in component
function WorkspaceChat() {
  const { ws, workspaceInfo } = useMultiWorkspace('user123', 'social-media');

  return (
    <div>
      {workspaceInfo && (
        <div>
          Working in: {workspaceInfo.name}
          <br />
          Path: {workspaceInfo.path}
        </div>
      )}
    </div>
  );
}
```

### Workspace Selector Component

```javascript
function WorkspaceSelector({ userId, onSelectWorkspace }) {
  const [workspaces, setWorkspaces] = useState([]);

  useEffect(() => {
    fetch(`/workspaces/${userId}`)
      .then(res => res.json())
      .then(data => setWorkspaces(data.workspaces));
  }, [userId]);

  return (
    <div>
      <h3>Your Workspaces</h3>
      {workspaces.map(ws => (
        <button
          key={ws.name}
          onClick={() => onSelectWorkspace(ws.name)}
        >
          {ws.name} ({ws.files_count} files)
        </button>
      ))}
      <button onClick={() => {
        const name = prompt('New workspace name:');
        if (name) {
          fetch(`/workspaces/${userId}/${name}`, { method: 'POST' })
            .then(() => window.location.reload());
        }
      }}>
        + New Workspace
      </button>
    </div>
  );
}
```

## 🚂 Railway Deployment

### Storage Considerations

**⚠️ Important:** Railway containers have **ephemeral storage** by default!

#### Option 1: Ephemeral (Simple, but files reset on deploy)
```
WORKSPACES_BASE=/app/workspaces
```
- ✅ Works out of the box
- ❌ Files are lost when you redeploy
- ✅ Good for testing/demos

#### Option 2: Persistent Storage (Recommended)
Use Railway Volumes for persistent workspaces:

1. **Add a Railway Volume:**
   - Go to Railway project → Volumes
   - Create volume: `workspaces-data`
   - Mount path: `/data/workspaces`

2. **Set Environment Variable:**
   ```
   WORKSPACES_BASE=/data/workspaces
   ```

3. **Deploy**

Now workspaces persist across deployments! 🎉

#### Option 3: External Storage (Advanced)
Store files in S3, Google Cloud Storage, or sync with GitHub repos:
- More complex but highly scalable
- Files available across multiple servers
- Good for production at scale

## 🔒 Security Best Practices

### 1. Path Sanitization
```python
# Already implemented in app_multiworkspace.py
safe_user_id = "".join(c for c in user_id if c.isalnum() or c in "_-")
safe_workspace = "".join(c for c in workspace_name if c.isalnum() or c in "_-")
```

### 2. Boundary Checking
```python
# Ensures path is within WORKSPACES_BASE
workspace_path = workspace_path.resolve()
if not str(workspace_path).startswith(str(WORKSPACES_BASE.resolve())):
    raise ValueError("Invalid workspace path")
```

### 3. Authentication (Add Later)
- Currently uses simple `user_id` string
- For production: Add JWT authentication
- Verify user owns the workspace before connecting

## 📊 Use Cases

### Example 1: Social Media Manager
```
Workspaces:
- twitter-content/
- instagram-posts/
- blog-drafts/
- analytics-reports/
```

### Example 2: Software Developer
```
Workspaces:
- frontend-app/
- backend-api/
- documentation/
- infrastructure/
```

### Example 3: Content Creator
```
Workspaces:
- youtube-scripts/
- thumbnails/
- research-notes/
- publishing-schedule/
```

## 🚀 Getting Started

### 1. Deploy the Multi-Workspace Version

```bash
cd backend/src
cp app_multiworkspace.py app.py
```

### 2. Set Environment Variables in Railway
```
ANTHROPIC_API_KEY=your-key
WORKSPACES_BASE=/data/workspaces  # If using volumes
CLAUDE_CLI_PATH=/app/node_modules/.bin/claude
```

### 3. Update Frontend
Connect to: `ws://your-backend.railway.app/ws/{userId}/{workspaceName}`

### 4. Test It!
```javascript
// Connect to social media workspace
const ws1 = new WebSocket('ws://localhost:8000/ws/alice/social-media');

// Connect to notes workspace (different directory!)
const ws2 = new WebSocket('ws://localhost:8000/ws/alice/notes');
```

Each connection works in its own isolated directory! 🎉

## 🆚 Comparison: Single vs Multi-Workspace

| Feature | Single Workspace | Multi-Workspace |
|---------|-----------------|-----------------|
| **Directories** | One shared directory | Isolated per workspace |
| **Use Case** | Simple apps, single project | Multiple projects, organized work |
| **Complexity** | Lower | Slightly higher |
| **Isolation** | None | Complete isolation |
| **Best For** | MVP, testing | Production, power users |

## 💡 Advanced Features (Future)

- 📁 Workspace templates (pre-populate with files)
- 🔄 Workspace sync to GitHub
- 📦 Export/import workspaces as ZIP
- 👥 Shared workspaces between users
- 🔐 Per-workspace permissions
- 📊 Workspace analytics and usage stats

---

**Ready to deploy?** Use `app_multiworkspace.py` as your `app.py` and enjoy isolated workspaces! 🚀
