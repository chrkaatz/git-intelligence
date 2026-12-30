# Git Intelligence

A comprehensive full-stack web application for analyzing and visualizing Git repository statistics. Git Intelligence provides deep insights into project activity, contributor performance, codebase health, and repository evolution through an intuitive dashboard interface.

Currently it works only on local machines.

## 🚀 Features

### Core Analytics

- **Dashboard Overview**: Key metrics including total commits, contributors, file counts, and activity patterns
- **Activity Analysis**: Visualize commit patterns by hour, day, month, and year
- **Contributor Insights**: Track top contributors with commit counts, percentages, and activity windows
- **File Composition**: Language distribution analysis via file extension charts
- **Growth Tracking**: Monitor Lines of Code (LOC) history over time

### Advanced Analytics

- **Developer Analytics**:
  - Extended contributor metrics (lines added/removed, net lines)
  - Activity time windows (hour of day, day of week)
  - Signed commits percentage
  - Fix and revert commit ratios
  - Code churn metrics
  - Longitudinal patterns (author activity over time, onboarding curves, dormancy detection)

- **Readiness Diagnostics**:
  - Repository-level readiness diagnostics combining churn, bug-fix activity, ownership concentration, and firefighting history
  - Cross-repo readiness overview to spot portfolio outliers and systemic risk patterns
  - Decision-grade summaries with 30-day action plans to guide engineering leads on where to look first

- **Risk Analytics**:
  - High-risk hotspots combining churn, complexity proxies, and ownership concentration
  - **Code Coverage Overlay**: Identify under-tested critical files by overlaying LCOV or JaCoCo data
  - Temporal coupling hotspots (files that frequently change together)
  - Trend analysis of risky files to anticipate regressions

- **Technical Debt Indicators**:
  - Detection of huge, WIP, and "quick fix"/"temporary" commits
  - Identification of commented-out code, large binaries, and vendored code growth
  - Branch-level signals such as long-lived and excessively many branches

- **Codebase Health**:
  - **Hotspots**: Identify most frequently changed files and directories
  - **Change Coupling**: Detect files that change together
  - **Stability**: Analyze file age and change frequency
  - **Complexity**: Average diff sizes, largest diffs, most rewritten files

- **Repository Evolution**:
  - Commit frequency over time with **trendline analysis**
  - Release information (tags, dates, commit hashes)
  - Growth curves (LOC and files over time)
  - Change bursts (periods of high activity)
  - Churn metrics (additions, deletions, net change)
  - Monthly aggregation for long-term trend visualization

- **Bus Factor & Ownership**:
  - Single maintainer risk analysis
  - Fragmentation detection (files with too many contributors)
  - Owner churn tracking (files that changed primary maintainer)

- **Social Network Analysis**:
  - Collaboration graphs (network of contributors)
  - Knowledge silos detection
  - Orphaned code identification

### Cross-Repository Analytics

- Aggregated metrics across all repositories in a project
- Cross-repo collaboration patterns
- Repository clusters (repos worked on by same teams)
- Synchronization patterns (commits across repos on same dates)
- Cross-repo readiness and portfolio-level risk diagnostics to identify critical repositories and shared failure modes
- Portfolio-level views of organization-wide activity, unstable/dying repositories, and overloaded contributors

### Batch Analysis & Jobs

- **Analyze All**: Trigger all analysis types for a repository or project with a single click
- **Background Processing**: Long-running analyses run in a background queue
- **Real-time Progress**: Monitor analysis progress with detailed status updates and percentage completion

### Project Management

- **Multi-Project Support**: Organize repositories into projects
- **Clone by URL**: Add a repository from GitHub, GitLab or any other Git server by its address
- **Repository Upload**: Upload ZIP archives of Git repositories for analysis
- **Path-Based Analysis**: Analyze local Git repositories by path
- **Caching**: Intelligent caching of analysis results for faster performance

### AI-Powered Analysis (Optional)

- **Ollama Integration**: Use local AI models for enhanced insights
- **Intelligent Analysis**: Get natural language insights for codebase health, developer analytics, and repository evolution
- **Privacy-First**: All AI processing happens locally - no data sent to external services
- **Configurable**: Customize host, port, model, and timeout settings
- **Connection Testing**: Built-in connection test to verify Ollama setup

## 🏗️ Architecture

### Monorepo Structure

```
git-intelligence/
├── client/          # React frontend application
├── server/          # Node.js/Express backend API
└── package.json     # Root package with workspace scripts
```

### Technology Stack

#### Frontend (`client/`)

- **Framework**: React with TypeScript
- **Build Tool**: Vite
- **Routing**: TanStack Router (file-based routing)
- **Styling**: Tailwind CSS
- **Charts**: Recharts
- **State Management**: React Context API
- **UI Components**: Headless UI, Heroicons, Lucide React

#### Backend (`server/`)

- **Runtime**: Node.js (v22+)
- **Framework**: Express
- **Language**: TypeScript
- **Git Operations**: simple-git
- **Database**: LowDB (JSONL file with schema versioning)
- **File Upload**: multer
- **ZIP Handling**: adm-zip
- **Testing**: Vitest

## 📦 Installation

### Prerequisites

- Node.js (v22 or higher)
- npm or yarn
- Git
- **Ollama** (optional, for AI-powered analysis features)
  - Download and install from [https://ollama.ai](https://ollama.ai)
  - Recommended models: `llama3`, `mistral`, or `codellama`

### Setup

1. **Clone the repository**

   ```bash
   git clone <repository-url>
   cd git-intelligence
   ```

2. **Install all dependencies**

   ```bash
   npm run install:all
   ```

   This installs dependencies for the root, client, and server packages.

3. **Set up Ollama (optional, for AI-powered analysis)**

   If you want to use AI-powered analysis features:

   a. **Install Ollama**
   - Download from [https://ollama.ai](https://ollama.ai)
   - Follow installation instructions for your platform

   b. **Start Ollama service**

   ```bash
   ollama serve
   ```

   By default, Ollama runs on `http://localhost:11434`

   c. **Install a model** (choose one based on your needs):

   ```bash
   # General purpose (recommended)
   ollama pull llama3

   # Alternative options
   ollama pull mistral      # Fast and efficient
   ollama pull codellama    # Code-focused model
   ```

   d. **Configure in Git Intelligence**
   - Open the application and navigate to the **Settings** page via the sidebar
   - Navigate to the "AI Analysis (Ollama)" section
   - Enable Ollama integration
   - Configure host (default: `localhost`), port (default: `11434`), and model name
   - Click "Test Connection" to verify your setup

   Example settings configuration:

   ![Ollama Settings](docs/ollama-settings.png)

## 🚀 Usage

### Development

Start both the frontend and backend concurrently:

```bash
npm run dev
```

- **Backend**: Runs on `http://localhost:3001`
- **Frontend**: Runs on `http://localhost:5173`

### Production Build

```bash
# Build frontend
cd client && npm run build

# Build backend
cd server && npm run build

# Start backend
cd server && npm start
```

### Docker Compose

Run the full stack in containers:

```bash
docker compose up --build
```

- Frontend (Nginx + built app): `http://localhost:5173`
- Backend API: `http://localhost:3001`
- Note: path-based repository analysis inside Docker only works for paths visible inside the server container; public repositories by URL and ZIP upload work out of the box. Private repositories by URL need the SSH setup below.

To stop:

```bash
docker compose down
```

#### Overriding the Ports

If `5173` or `3001` are already in use on your machine, override them without editing `docker-compose.yml`:

```bash
cp .env.example .env
# then edit .env, or just export the values inline:
SERVER_PORT=4001 CLIENT_PORT=8080 docker compose up --build
```

`docker compose` automatically reads a `.env` file in the project root, so a committed `.env` is never required. Only the host-side port changes - the containers still talk to each other over the internal Docker network regardless of what you choose here.

### Docker Compose with SSH Key for Git Pull

If your repositories use SSH remotes (for example `git@github.com:...`), mount a private key into the server container:

```bash
export SSH_PRIVATE_KEY_PATH=/absolute/path/to/id_ed25519
docker compose -f docker-compose.yml -f docker-compose.ssh.yml up --build
```

Notes:

- The server image includes both `git` and `openssh-client`.
- Use an absolute path for `SSH_PRIVATE_KEY_PATH`.
- The mounted key is read-only and used via `GIT_SSH_COMMAND`.

### Docker Compose with Mounted Repositories Directory

To use "add repository by path" with host repositories in Docker, mount a host directory:

```bash
export REPOSITORIES_HOST_PATH=/absolute/path/to/your/repos
docker compose -f docker-compose.yml -f docker-compose.repositories.yml up --build
```

Then add repositories in the UI using container paths, for example:

- `/repositories/my-repo`

You can combine both SSH and repository mounts:

```bash
export SSH_PRIVATE_KEY_PATH=/absolute/path/to/id_ed25519
export REPOSITORIES_HOST_PATH=/absolute/path/to/your/repos
docker compose -f docker-compose.yml -f docker-compose.ssh.yml -f docker-compose.repositories.yml up --build
```

### Adding Repositories

1. **Create a Project**: Navigate to the Projects page and create a new project
2. **Add by URL**:
   - Paste the HTTPS or SSH address, like `https://github.com/owner/repository.git`
   - Private repositories work if `git clone` works in a terminal without asking for a password. Passwords and tokens in the address are refused, as they would be stored
   - The clone includes all branches and is stored in the upload directory. It is deleted when you remove the repository
   - Use the fetch button to get new commits
3. **Upload Repository**:
   - Select a project
   - Upload a ZIP archive containing a Git repository
   - The system will automatically extract and detect the repository
4. **Add by Path**:
   - Provide the absolute path to a local Git repository
   - The repository will be linked to your project

### Selecting a Period

Every analytics page has a "Period" filter, for example for the last 6 months or for your own dates. It stays selected on all pages, and "Analyze All" uses it too.

- It counts the commits of that period, by the date they were committed. After a rebase, that is the date of the rebase.
- Lines of code, file ages, new and inactive contributors and orphaned files still take older commits into account, as they would be wrong without them.
- The number of files, branches, dependencies and large files are always the current ones.

### Selecting a Branch

Next to the period, there is a "Branch" filter:

- **All branches** (default): counts the commits of all branches, also of those that were never merged. Files are those that are checked out.
- **Default branch**: applies to all repositories and projects. It is the default branch of `origin`, or else `main`, `master` or the branch that is checked out.
- **A single branch**: applies to this repository only. "Analyze All" then leaves out the analyses of the whole project.

With a branch, the files and releases are also those of the branch, whatever is checked out. Only the checks for CI configuration and coverage reports still look at the files on disk, and the lists of branches always show all of them. If a local branch and the one of `origin` differ, the one with the newer commit counts.

### Branching Strategy

"Technical Debt Indicators" has a "Branching" section. It detects how a repository works with branches, and says why:

- **Trunk based**: mostly direct commits, or branches that are merged within two days
- **GitHub flow**: branches or pull requests that take longer
- **Git flow**: a `develop` branch in use next to `main` or `master`
- **Release or environment branches**: several `release/...` branches, or ones like `staging`

If the result is not clear or wrong, select the strategy yourself. It is saved for the repository, and decides which branches need attention:

|                            | Abandoned after (without a commit) | Drifting after (since its first commit) |
| -------------------------- | ---------------------------------- | --------------------------------------- |
| Trunk based                | 14 days                            | 7 days                                  |
| GitHub flow, or not clear  | 60 days                            | 30 days                                 |
| Git flow, release branches | 90 days                            | 60 days                                 |

"Safe to delete" are branches whose changes are all in the branch they came from, also after a rebase or squash. A squash that was changed while merging is not recognized. Nothing is ever deleted or changed in your repository.

### Combining the Identities of a Contributor

People often commit with several names or email addresses. To count them as one contributor, add a [`.mailmap`](https://git-scm.com/docs/gitmailmap) file to the root of the repository, with the name and address to show first:

```
Ada Lovelace <ada@example.com> <ada@old-company.example>
Ada Lovelace <ada@example.com> countess <home@example.org>
```

It works in every analysis, also before you commit it. You can use one file for all your repositories with `git config --global mailmap.file /path/to/mailmap`, but have to recalculate the analyses yourself after you change that file.

### Viewing Analytics

- Navigate to different analytics views from the sidebar
- Select a repository to view single-repository analytics
- Select a project to view cross-repository analytics
- Use the refresh option to bypass cache and get fresh data
- Use the **Analyze All** feature to trigger comprehensive background analysis for a repository or project

## 🧪 Testing

The backend includes comprehensive test coverage using Vitest:

```bash
# Run all tests
cd server && npm test

# Run tests in watch mode
cd server && npm run test:watch

# Generate coverage report
cd server && npm run test:coverage
```

## 📁 Project Structure

### Frontend (`client/src/`)

- `routes/` - File-based routing with TanStack Router
- `components/` - React components for visualization and UI
- `context/` - React Context providers (AppContext, NotificationContext)
- `api.ts` - API client with TypeScript interfaces

### Backend (`server/src/`)

- `index.ts` - Express server setup and API routes
- `git/` - Modular Git analysis functions
  - `stats.ts` - Basic statistics
  - `developerAnalytics.ts` - Developer metrics
  - `codebaseHealth.ts` - Codebase health analysis
  - `repositoryEvolution.ts` - Evolution metrics
  - `busFactor.ts` - Bus factor analysis
  - `socialNetwork.ts` - Social network analysis
  - `coverage.ts` - Code coverage parsing (LCOV, JaCoCo XML)
- `db/` - Database modules
  - `database.ts` - LowDB initialization and migrations
  - `projects.ts` - Project CRUD operations
  - `repositories.ts` - Repository CRUD operations
  - `cache.ts` - Analysis result caching

## 🔧 Configuration

### Ports

- Backend: `3001` (override with the `PORT` env var when running the server directly, e.g. `PORT=4001 npm run dev` in `server/`)
- Frontend: `5173` (Vite default)

Running via Docker Compose instead? See [Overriding the Ports](#overriding-the-ports) - use `SERVER_PORT`/`CLIENT_PORT` rather than `PORT`, since those control the host-side mapping while the containers keep talking to each other over the internal Docker network.

### Environment Variables

- Server port: `PORT` (default: `3001`)
- Frontend API base URL: `VITE_API_BASE_URL` (default: `http://localhost:3001`)
- Server DB path: `DB_FILE_PATH` (default: `<server cwd>/db.jsonl`)
- Server upload directory: `UPLOAD_DIR` (default: `<server cwd>/uploads/`)
- Address the server is bound to: `BIND_ADDRESS` (default: `127.0.0.1`)
- Other names under which the app is opened: `ALLOWED_HOSTS` (default: none)

### Security

The app has no login and is made to run on your own computer:

- The ports are only open to your computer, and the server refuses requests from other websites.
- To open it to a network that you trust, set `BIND_ADDRESS=0.0.0.0` and `ALLOWED_HOSTS` to the names or addresses you use, for example `ALLOWED_HOSTS=nas.local,192.168.1.5`. With Docker Compose, set both in `.env`.
- Git settings and hooks that can run commands are removed from uploaded and cloned repositories. Repositories that are added by path stay as they are, so only add ones you trust.

### Database

- Database file: `server/db.jsonl`. Only one server can use it at a time
- The data of an older `db.json` in the same folder is copied on the first start. That file is kept, but no longer used
- Automatic schema migrations from older versions
- Cache stored in database for faster subsequent analyses

## 📊 API Endpoints

### Projects

- `GET /projects` - List all projects
- `GET /projects/:id` - Get project by ID
- `POST /projects` - Create project
- `PUT /projects/:id` - Update project
- `DELETE /projects/:id` - Delete project

### Repositories

- `GET /repositories` - List repositories (optional `?projectId=<id>` filter)
- `GET /repositories/:id` - Get repository by ID
- `POST /repositories` - Add repository
- `DELETE /repositories/:id` - Remove repository
- `POST /repositories/clone` - Clone a repository (`projectId`, `url`, optional `name`). Answers right away with the `id` of the clone
- `GET /repositories/clone/:id` - Progress of a clone, and the repository when it is done
- `DELETE /repositories/clone/:id` - Cancel a clone
- `POST /upload` - Upload ZIP archive

### Analytics

- `GET /stats?repoId=<id>` - Basic statistics
- `GET /developer-analytics?repoId=<id>` - Developer analytics
- `GET /codebase-health?repoId=<id>` - Codebase health
- `GET /repository-evolution?repoId=<id>` - Repository evolution
- `GET /bus-factor-and-ownership?repoId=<id>` - Bus factor analysis
- `GET /social-network-analysis?repoId=<id>` - Social network analysis
- Cross-repo variants available with `?projectId=<id>` parameter

All analytics endpoints support `?refresh=true` to bypass cache, and `?since=2024-01-01&until=2024-12-31` (one or both, both days included) to only count the commits of a period. `?branch=main` only analyzes this branch, and `?branch=:default` the default branch, which also works for projects. `GET /repositories/:id/branches` lists the branches.

### Settings (Ollama Integration)

- `GET /settings/ollama` - Get current Ollama settings
- `PUT /settings/ollama` - Update Ollama settings
  - Body: `{ enabled?: boolean, host?: string, port?: number, model?: string, timeout?: number }`
- `POST /settings/ollama/test` - Test Ollama connection
  - Body (optional): `{ host?: string, port?: number, model?: string, timeout?: number }`
  - Uses current settings if body is not provided

## 🎨 Features in Detail

### Dashboard

The main dashboard provides an overview of repository statistics with interactive charts showing:

- Activity patterns (hourly, daily, monthly, yearly)
- Top contributors with percentages
- File extension distribution
- Lines of Code history

### Developer Analytics

Deep dive into contributor behavior:

- Code contribution metrics (additions, deletions, net change)
- Activity patterns (when contributors are most active)
- Code quality indicators (signed commits, fix/revert ratios)
- Churn: lines changed in a file within 30 days after someone else created it
- Longitudinal patterns showing how contributors evolve over time

### Codebase Health

Identify potential issues and maintenance hotspots:

- Files and directories with high change frequency
- Files that change together (coupling)
- File stability analysis
- Complexity metrics
- Large-repository coupling guardrails that cap pair generation and return stable, bounded results

### Repository Evolution

Track how your repository grows and changes:

- Commit frequency trends
- Release history
- Growth curves
- Change bursts (periods of intense activity)
- Churn metrics
- Covers the whole history, or the period that you select

### Bus Factor & Ownership

Assess knowledge concentration risks:

- Single maintainer risk (files/repos with one primary contributor)
- Fragmentation (files with too many contributors)
- Owner churn (files that changed primary maintainer)

### Social Network Analysis

Understand collaboration patterns:

- Collaboration graphs showing contributor relationships
- Knowledge silos (files with limited contributor access)
- Orphaned code (files with no recent activity)

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

Dependabot proposes updates once a week, 5 days after their release (14 days for major ones). Minor and patch updates are merged automatically when CI passes. Major updates have to be reviewed and merged by hand.

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

Built with modern web technologies and designed to provide comprehensive insights into Git repository activity and health.
