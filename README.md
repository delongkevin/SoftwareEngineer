# SoftwareEngineer

Software engineering applications for web, multiplayer games, and hardware/3D-printing workflows.

## Repository Structure

| Path | Description | Git Tracking |
|---|---|---|
| [`MMO/`](MMO/README.md) | **Maplewood 1955** — Open-world 1950s life simulator & 20 Hz WebSocket MMO benchmark (ready to deploy to Railway / Fly.io / Render) | Tracked directly in this repo |
| [`Bambu_Labs_P2S/`](https://github.com/delongkevin/BambuLabs_P2S_3d_printing) | Bambu Lab P2S 3D printing design library & catalog | Git submodule → `delongkevin/BambuLabs_P2S_3d_printing` |

## Cloning (With Submodules)

```bash
git clone --recurse-submodules https://github.com/delongkevin/SoftwareEngineer.git
```

If already cloned without submodules:

```bash
git submodule update --init --recursive
```

## Committing & Pushing Updates

From the `SoftwareEngineer` root directory:

```bash
git status
git add .
git commit -m "Update SoftwareEngineer projects"
git push origin main
```

When updating designs inside `Bambu_Labs_P2S/`:
1. Commit & push inside `Bambu_Labs_P2S/` first (`cd Bambu_Labs_P2S && git add . && git commit -m "..." && git push`).
2. Then update the submodule pointer in `SoftwareEngineer`:
   ```bash
   cd /Users/kevin/Documents/SoftwareEngineer
   git add Bambu_Labs_P2S
   git commit -m "Update Bambu_Labs_P2S submodule pointer"
   git push origin main
   ```
