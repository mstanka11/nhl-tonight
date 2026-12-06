#!/usr/bin/env python3
"""Build the files for a self-hosted Dispatcharr plugin repository.

Dispatcharr → Plugins → Repositories → add this URL:
  https://github.com/<owner>/<repo>/releases/download/plugin-repo/manifest.json

Writes two files into --out:
  manifest.json         the repository catalog (registry_name + plugins list)
  plugin-manifest.json  the plugin's detail manifest (every released version, with download URL + checksums)

Both are uploaded to the GitHub release tagged "plugin-repo" by .github/workflows/plugin-release.yml.
Existing versions are kept by passing the previous plugin-manifest.json with --previous.

Usage:
  python3 scripts/build_plugin_repo.py --repo owner/name --zip nhl-tonight-plugin.zip --tag plugin-v1.0.2 \
      [--previous old-plugin-manifest.json] [--commit <sha>] --out repo-out
"""
import argparse, datetime, hashlib, json, os, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
PLUGIN_JSON = ROOT / "dispatcharr-plugin" / "nhl_tonight" / "plugin.json"
REGISTRY_JSON = ROOT / "registry" / "plugin.json"   # catalog entry: author, license, description
SLUG = "nhl-tonight"
REPO_TAG = "plugin-repo"


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def vkey(v):
    return tuple(int(x) if x.isdigit() else 0 for x in str(v).split("."))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", required=True, help="owner/name on GitHub")
    ap.add_argument("--zip", required=True)
    ap.add_argument("--tag", required=True, help="release tag of this plugin version, e.g. plugin-v1.0.2")
    ap.add_argument("--previous", help="previous plugin-manifest.json (keeps older versions)")
    ap.add_argument("--commit", default="")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()

    meta = json.loads(PLUGIN_JSON.read_text())
    if REGISTRY_JSON.exists():
        reg = json.loads(REGISTRY_JSON.read_text())
        meta = {**meta, **{k: reg[k] for k in ("author", "license", "description", "min_dispatcharr_version") if reg.get(k)}}
    version = meta["version"]
    if a.tag != f"plugin-v{version}":
        raise SystemExit(f"tag {a.tag} does not match plugin.json version {version}")

    gh = f"https://github.com/{a.repo}"
    dl = f"{gh}/releases/download"
    blob = pathlib.Path(a.zip).read_bytes()
    ts = now()
    min_v = "v" + str(meta.get("min_dispatcharr_version", "0.34.0")).lstrip("v")

    entry = {
        "version": version,
        "commit_sha": a.commit,
        "commit_sha_short": a.commit[:7],
        "changelog": f"{gh}/blob/main/CHANGELOG.md",
        "build_timestamp": ts,
        "last_updated": ts,
        "checksum_md5": hashlib.md5(blob).hexdigest(),
        "checksum_sha256": hashlib.sha256(blob).hexdigest(),
        "min_dispatcharr_version": min_v,
        "source_url": f"{dl}/{a.tag}/{pathlib.Path(a.zip).name}",
        "url": f"{dl}/{a.tag}/{pathlib.Path(a.zip).name}",
        "size": round(len(blob) / 1024),
    }

    versions = [entry]
    if a.previous and os.path.exists(a.previous):
        try:
            old = json.loads(pathlib.Path(a.previous).read_text())
            for v in old.get("manifest", old).get("versions", []):
                if v.get("version") != version:
                    versions.append(v)
        except Exception as e:  # a broken previous file must not block a release
            print(f"warning: could not read previous manifest: {e}")
    versions.sort(key=lambda v: vkey(v.get("version")), reverse=True)
    latest = versions[0]

    common = {
        "slug": SLUG,
        "name": meta["name"],
        "description": meta["description"],
        "author": meta.get("author", ""),
        "license": meta.get("license", ""),
        "repo_url": gh,
        "registry_url": gh,
        "registry_name": f"{a.repo.split('/')[0]} — NHL Tonight",
        "last_updated": latest["last_updated"],
    }
    plugin_manifest = {
        "generated_at": ts,
        "manifest": {
            **common,
            "source_type": "external",
            "latest": {**latest, "latest_url": latest["url"]},
            "versions": versions,
        },
    }

    catalog = {
        "generated_at": ts,
        "manifest": {
            "registry_name": common["registry_name"],
            "registry_url": gh,
            "plugins": [{
                "slug": SLUG,
                "name": meta["name"],
                "description": meta["description"],
                "author": common["author"],
                "license": common["license"],
                "manifest_url": f"{dl}/{REPO_TAG}/plugin-manifest.json",
                "icon_url": f"{dl}/{REPO_TAG}/logo.png",
                "last_updated": latest["last_updated"],
                "latest_version": latest["version"],
                "latest_url": latest["url"],
                "latest_md5": latest["checksum_md5"],
                "latest_sha256": latest["checksum_sha256"],
                "latest_size": latest["size"],
                "min_dispatcharr_version": latest["min_dispatcharr_version"],
            }],
        },
    }

    out = pathlib.Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "manifest.json").write_text(json.dumps(catalog, indent=2) + "\n")
    (out / "plugin-manifest.json").write_text(json.dumps(plugin_manifest, indent=2) + "\n")
    print(f"repository files for {SLUG} {version} ({len(versions)} version(s)) written to {out}")


if __name__ == "__main__":
    main()
