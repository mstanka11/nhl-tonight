# Publishing: GitHub, container image, plugin registry

This repository is set up so that:

- pushing to `main` builds the Docker image and publishes it as `ghcr.io/<you>/nhl-tonight:latest`;
- pushing a tag `v1.2.3` also publishes `:1.2.3` and `:1.2`;
- pushing a tag `plugin-v1.2.3` attaches `nhl-tonight-plugin.zip` to a GitHub Release, the download URL the
  Dispatcharr plugin registry uses.

## 1. Create the repository

1. On GitHub: **New repository** → name it `nhl-tonight` → Public (or Private for personal use, see note) → create
   it **without** a README.
2. Put your GitHub username into the files (replaces `YOUR_GITHUB_USER` everywhere):

   ```bash
   cd /mnt/sport-nhl-highlight
   scripts/personalize.sh your-github-username "Your Name"
   ```
3. Push:

   ```bash
   git init -b main
   git add .
   git commit -m "NHL Tonight 1.0.0"
   git remote add origin https://github.com/your-github-username/nhl-tonight.git
   git push -u origin main
   ```
   GitHub asks for a password: use a **personal access token** (Settings → Developer settings → Personal access
   tokens → *Fine-grained*, repository access to `nhl-tonight`, permission *Contents: Read and write*), or set up
   an SSH key.

`.gitignore` keeps `data/`, `music/`, `node_modules/`, `.env` and zips out of Git.

## 2. The container image (GitHub Container Registry)

The push triggers **Actions → Build & publish image** (≈5 minutes). When it is green:

1. Your profile → **Packages** → `nhl-tonight` → **Package settings** → **Change visibility → Public**, so
   Docker can pull it without logging in. (Link the package to the repository there as well if it isn't already.)
2. Pull and run:

   ```bash
   docker pull ghcr.io/your-github-username/nhl-tonight:latest
   ```
   In Portainer, change the stack's image line to `image: ghcr.io/your-github-username/nhl-tonight:latest` and
   **Update the stack** with **Re-pull image** on. You no longer need to build on the host.

> **Keeping it private?** Private repositories and packages work too, but Docker must log in first:
> `echo <token-with-read:packages> | docker login ghcr.io -u your-github-username --password-stdin`
> (Portainer: **Registries → Add registry → Custom**, `ghcr.io`, username + token).
> The plugin registry (section 4) requires a **public** repository.

### Releasing a version

```bash
# bump "version" in package.json, add a CHANGELOG entry, then:
git commit -am "Release 1.1.0"
git tag v1.1.0
git push && git push --tags
```

## 3. Releasing the Dispatcharr plugin

The plugin lives in `dispatcharr-plugin/nhl_tonight/`. Its `plugin.json` and `plugin.py` both carry the version.

```bash
# bump the version in plugin.py (PLUGIN_VERSION) and regenerate plugin.json:
python3 scripts/build_plugin_manifest.py
git commit -am "Plugin 1.0.1"
git tag plugin-v1.0.1
git push && git push --tags
```
**Actions → Release Dispatcharr plugin** checks that the tag matches `plugin.json`, builds
`nhl-tonight-plugin.zip` (one `nhl_tonight/` folder with `plugin.json`, `plugin.py`, `logo.png`, `README.md`) and
publishes it at:

```
https://github.com/your-github-username/nhl-tonight/releases/download/plugin-v1.0.1/nhl-tonight-plugin.zip
```
Anyone can import that zip in Dispatcharr → Plugins → Import Plugin.

The same workflow also refreshes this project's **own Dispatcharr plugin repository**: the release tagged
`plugin-repo` (a pre-release, so it never shows as the latest app release) holds `manifest.json` (the catalog),
`plugin-manifest.json` (every released version with download URL and SHA-256) and `logo.png`. They are built by
`scripts/build_plugin_repo.py`. Add it in Dispatcharr → Plugins → Repositories:

```
https://github.com/your-github-username/nhl-tonight/releases/download/plugin-repo/manifest.json
```
The GitHub repository must be **public** for Dispatcharr to download these files.

## 4. Submitting to the Dispatcharr plugin registry (Plugin Hub)

The [Dispatcharr Plugins](https://github.com/Dispatcharr/Plugins) repository is the official registry. Listed
plugins appear under **Plugins → Find Plugins** in every Dispatcharr. NHL Tonight is submitted as an
**external plugin**: the code stays in your repository; the registry stores a catalog entry, downloads your
release zip, scans it (CodeQL, ClamAV), and republishes it with checksums and signed metadata.

**Before submitting** (registry requirements):

- your repository is **public** and has an OSI license (this repo: MIT);
- a stable release exists (`plugin-v1.0.0`) and its zip URL works;
- the catalog `version` and `manifest_version` exactly match the release zip's `plugin.json`;
- the README explains setup — reviewers and users must understand that the plugin needs the NHL Tonight container;
- you tested the exact zip in Dispatcharr (import, enable, every action, disable, reload, delete).

**Steps:**

1. Generate the catalog entry (already personalized by `scripts/personalize.sh`):

   ```bash
   python3 scripts/build_plugin_manifest.py      # writes registry/plugin.json
   ```
   It is the plugin manifest plus the catalog fields:

   ```json
   {
     "name": "NHL Tonight", "version": "1.0.0", "manifest_version": 2,
     "description": "…", "author": "your-github-username", "license": "MIT",
     "min_dispatcharr_version": "0.34.0",
     "repo_url": "https://github.com/your-github-username/nhl-tonight",
     "source_type": "external",
     "source_url": "https://github.com/your-github-username/nhl-tonight/releases/download/plugin-v{version}/nhl-tonight-plugin.zip",
     "capabilities": ["outbound_network", "persistent_service"], "fields": […], "actions": […]
   }
   ```
2. **Fork** `https://github.com/Dispatcharr/Plugins` and create a branch.
3. Add the folder `plugins/nhl-tonight/` (slug: lower-case letters, numbers, hyphens) containing:
   - `plugin.json` ← `registry/plugin.json`
   - `README.md` ← `registry/README.md` (optional, shown in the registry)
   - `logo.png` ← `dispatcharr-plugin/nhl_tonight/logo.png` (optional)
4. Open a pull request against `main` titled **`[nhl-tonight] Add NHL Tonight plugin`** with a meaningful
   description (what it does, that it requires the companion container, link to this repository and the release
   notes). Your GitHub account must be the `author` (or listed in `maintainers`).
5. Read the validation comment and fix anything it reports. New plugins are reviewed by a maintainer;
   capability findings from the security scan are reviewed manually.

**Updating later:** release a new `plugin-vX.Y.Z`, regenerate `registry/plugin.json`, and open a PR titled
`[nhl-tonight] Bump version to X.Y.Z` that changes only `plugins/nhl-tonight/`. Updates to existing plugins can
be merged automatically when validation passes. Use a prerelease such as `1.1.0-rc.1` to test before a stable
release.

Support questions for the plugin belong in your repository's issues (or a thread in the Dispatcharr Discord),
not in the registry repository.

## Checklist

- [ ] `scripts/personalize.sh` run; no `YOUR_GITHUB_USER` left (`grep -r YOUR_GITHUB_USER .`)
- [ ] Image workflow green; package visibility set
- [ ] `docker compose pull` works on the host
- [ ] `plugin-v1.0.0` release has `nhl-tonight-plugin.zip`
- [ ] Zip tested in Dispatcharr from a clean import
- [ ] Registry PR opened with `plugins/nhl-tonight/plugin.json`
