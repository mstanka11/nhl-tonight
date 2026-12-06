#!/usr/bin/env python3
"""Regenerate the plugin manifest and the plugin-registry catalog entry from plugin.py.

  dispatcharr-plugin/nhl_tonight/plugin.json   runtime manifest (inside the release zip)
  registry/plugin.json                          catalog entry for github.com/Dispatcharr/Plugins

Run from the repository root:  python3 scripts/build_plugin_manifest.py
plugin.py imports `requests`; a stub is used if it isn't installed.
"""
import importlib.util
import json
import pathlib
import sys
import types

ROOT = pathlib.Path(__file__).resolve().parent.parent
PLUGIN_DIR = ROOT / "dispatcharr-plugin" / "nhl_tonight"
REGISTRY = ROOT / "registry"

GITHUB_USER = "YOUR_GITHUB_USER"     # replaced by scripts/personalize.sh
REPO = "nhl-tonight"

try:
    import requests  # noqa: F401
except ImportError:
    sys.modules["requests"] = types.ModuleType("requests")

spec = importlib.util.spec_from_file_location("nhl_tonight_plugin", PLUGIN_DIR / "plugin.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
P = mod.Plugin

manifest = {
    "manifest_version": 2,
    "name": P.name,
    "version": P.version,
    "description": P.description,
    "author": P.author,
    "capabilities": ["outbound_network", "persistent_service"],
    "fields": mod.build_fields(),
    "actions": P.actions,
}
(PLUGIN_DIR / "plugin.json").write_text(json.dumps(manifest, indent=2) + "\n")

catalog = {
    "manifest_version": 2,
    "name": P.name,
    "version": P.version,
    "description": P.description,
    "author": GITHUB_USER,
    "license": "MIT",
    "min_dispatcharr_version": "0.34.0",
    "repo_url": f"https://github.com/{GITHUB_USER}/{REPO}",
    "source_type": "external",
    "source_url": f"https://github.com/{GITHUB_USER}/{REPO}/releases/download/plugin-v{{version}}/nhl-tonight-plugin.zip",
    "capabilities": manifest["capabilities"],
    "fields": manifest["fields"],
    "actions": manifest["actions"],
}
REGISTRY.mkdir(exist_ok=True)
(REGISTRY / "plugin.json").write_text(json.dumps(catalog, indent=2) + "\n")
print(f"plugin {P.version}: wrote {PLUGIN_DIR / 'plugin.json'} and {REGISTRY / 'plugin.json'}")
