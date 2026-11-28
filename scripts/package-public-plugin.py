"""Build and check the directory upload for RIG Motion Studio with Python 3."""

import argparse
import hashlib
import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_STORED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "plugins" / "rig-public"
FILES = ("plugin.json", "mcp.json", "LICENSE", "assets/rig.svg", "skills/rig-motion-studio/SKILL.md")
PUBLIC_TOOLS = {
    "rig_get_account", "rig_get_capabilities", "rig_open_studio",
    "rig_get_generation", "rig_get_recent_generation",
}


def build(output_directory):
    # Explicit entries keep private review materials and the personal .app.json out of the ZIP.
    content = {name: (PACKAGE / name).read_bytes() for name in FILES}
    manifest = json.loads(content["plugin.json"])
    settings = manifest["extensions"]["com.openai"]
    listing = settings["interface"]
    cases = settings["review"]["test_cases"]
    server = json.loads(content["mcp.json"])["mcpServers"]["rig"]
    if "apps" in settings or "hooks" in settings or server["type"] != "streamable-http":
        raise ValueError("The directory package must use the hosted RIG MCP endpoint.")
    auth = server["extensions"]["com.openai"]["auth"]
    resource = listing["websiteURL"].rstrip("/") + "/mcp"
    if auth.get("type") != "oauth" or auth.get("resource") != resource or auth.get("baseScopes") != ["resource.invoke"]:
        raise ValueError("Use the existing RIG OAuth resource and its invocation scope.")
    if server["url"] != resource + "?profile=chatgpt-directory":
        raise ValueError("The public plugin must connect to the restricted directory tool set.")
    if not 0 < len(listing["shortDescription"]) <= 30 or not 0 < len(listing["displayName"]) <= 30:
        raise ValueError("Check the directory name and subtitle.")
    for key in ("websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"):
        if not listing[key].startswith("https://"):
            raise ValueError("A public HTTPS listing URL is required for " + key)
    for key in ("logo", "composerIcon"):
        if listing[key].removeprefix("./") not in content:
            raise ValueError("Missing packaged asset for " + key)
    if len(cases["positive"]) != 5 or len(cases["negative"]) != 3:
        raise ValueError("Account review requires five positive and three negative cases.")
    if {case["tools_triggered"] for case in cases["positive"]} != PUBLIC_TOOLS:
        raise ValueError("Review cases must exercise the five public tools.")

    output_directory.mkdir(parents=True, exist_ok=True)
    output = output_directory / f'{manifest["name"]}-{manifest["version"]}.zip'
    with NamedTemporaryFile(dir=output_directory, suffix=".zip", delete=False) as temp:
        temporary = Path(temp.name)
    try:
        with ZipFile(temporary, "w") as archive:
            for name, data in content.items():
                info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, data, compress_type=ZIP_STORED)
        with ZipFile(temporary) as archive:
            if any(archive.read(name) != content[name] for name in FILES) or archive.testzip():
                raise ValueError("ZIP read-back failed.")
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"{hashlib.sha256(output.read_bytes()).hexdigest()}  {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "dist" / "plugins")
    build(parser.parse_args().output_dir)
