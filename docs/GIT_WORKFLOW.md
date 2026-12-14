# Team Git Workflow (4 Contributors)

Follow this cheat sheet so all 4 teammates collaborate smoothly without overwriting work or breaking `main`.

## Daily Workflow

### 1. Start a New Task
```bash
git checkout main
git pull origin main
git checkout -b feat/agents-planner-loop   # format: <type>/<track>-<slug>
```

### 2. Commit Often with Conventional Commits
```bash
git status
git add <specific-files>
git commit -m "feat(agents): implement initial planner graph"
```

### 3. Sync with `main` Before Opening a PR
```bash
git fetch origin
git rebase origin/main
# If conflicts occur: fix files -> git add <file> -> git rebase --continue
```

### 4. Push Your Feature Branch & Open a PR
```bash
git push -u origin feat/agents-planner-loop
```
Then open a Pull Request against `main` on GitHub:
- Fill out `.github/PULL_REQUEST_TEMPLATE.md`
- Wait for CI (`.github/workflows/ci.yml`) to pass
- Request **1 review** from a teammate (`CODEOWNERS` auto-assigns track owners)
- Click **Squash and merge** and delete the remote branch

### 5. Clean Up After Merge
```bash
git checkout main
git pull origin main
git branch -d feat/agents-planner-loop
```

## Golden Rules
- Never run `git push --force` on `main`.
- Only use `git push --force-with-lease` on your own unshared feature branch after rebasing.
- Never commit `.env`, API keys, or virtual environments (`node_modules/`, `.venv/`).
