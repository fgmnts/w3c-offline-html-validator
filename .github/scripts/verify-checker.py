#!/usr/bin/env python3
"""Checks whether a new version of vnu-jar is what the official project built.

Runs before anything uses the new version, and runs nothing from it. It compares
vnu-jar in package-lock.json with the one on main, says in plain words what
it found, and fails when something is wrong.

Usage: verify-checker.py [version [previous version]]
"""
import base64
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import urllib.error
import urllib.request
import zipfile
from collections import Counter
from datetime import datetime, timedelta, timezone

HERE = "fgmnts/w3c-offline-html-validator"
PROJECT = "validator/validator"
WORKFLOW = ".github/workflows/build.yml"
REGISTRY = "https://registry.npmjs.org"
JAR = "package/build/dist/vnu.jar"
GRACE_DAYS = 7
# A copy of the text of the HTML standard, which every build downloads again.
SPEC = "nu/validator/localentities/files/html5spec"

good, bad, notes = [], [], []


def check(ok, yes, no):
    (good if ok else bad).append(yes if ok else no)
    return ok


def check_lock(locked, on_main):
    """What npm will install: the version number alone does not say where it comes from."""
    version = locked["version"]
    check(locked.get("resolved") == f"{REGISTRY}/vnu-jar/-/vnu-jar-{version}.tgz",
          "package-lock.json takes it from the npm registry.",
          f"package-lock.json takes it from another place: {locked.get('resolved')}.")
    if version == on_main["version"]:
        same = all(locked.get(key) and locked.get(key) == on_main.get(key) for key in ("resolved", "integrity"))
        check(same, "Its address and checksum are the same as on main.",
              "The version is the same as on main, but its address or checksum in package-lock.json is not.")


def check_age(published, fixes, now):
    """A security fix has to wait as long as any other version."""
    if fixes:
        good.append(f"It fixes {', '.join(fixes)}.")
    try:
        published = datetime.fromisoformat(published.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        bad.append("npm does not say when it was published.")
        return
    age = (now - published).total_seconds() / 86400
    ready = published + timedelta(days=GRACE_DAYS)
    check(age >= GRACE_DAYS, f"It has been out for {age:.1f} days.",
          f"It is only {age:.1f} days old. Wait until it is {GRACE_DAYS} days old, on {ready:%Y-%m-%d %H:%M} UTC.")


def fetch(url):
    headers = {"User-Agent": "verify-checker"}
    if url.startswith("https://api.github.com/") and os.environ.get("GH_TOKEN"):
        headers["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as response:
        return response.read()


def fetch_json(url):
    return json.loads(fetch(url))


def github(path):
    return fetch_json(f"https://api.github.com/repos/{PROJECT}/{path}")


def sha512(data):
    return "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()


def read_package(data):
    """The files in an npm package."""
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        members = tar.getmembers()
        names = [member.name for member in members]
        if len(set(names)) != len(names) or not all(member.isfile() for member in members):
            raise ValueError("The package has double names, or something else than files")
        return {member.name: tar.extractfile(member).read() for member in members}


def read_jar(data):
    """The files in a jar."""
    with zipfile.ZipFile(io.BytesIO(data)) as jar:
        entries = [entry for entry in jar.infolist() if not entry.is_dir()]
        if len({entry.filename for entry in entries}) != len(entries):
            raise ValueError("The jar has two files with the same name")
        return {entry.filename: jar.read(entry) for entry in entries}


def build_of(jar):
    """The version and commit a jar says it is."""
    match = re.search(rb"Implementation-Version: (\S+) \(([0-9a-f]{7,40})\)", jar.get("META-INF/MANIFEST.MF", b""))
    return (match[1].decode(), match[2].decode()) if match else ("unknown", "unknown")


def without_build(name, data, commit):
    """The contents without the commit and time of the build."""
    data = data.replace(commit.encode(), b"COMMIT")
    return re.sub(rb"\A#.*\n", b"", data) if name.endswith("/misc.properties") else data


def verified_attestation(version):
    """What npm's own check says, and the build statement that it verified."""
    with tempfile.TemporaryDirectory() as folder:
        with open(os.path.join(folder, "package.json"), "w") as file:
            json.dump({"name": "x", "version": "1.0.0", "private": True}, file)
        npm = lambda *args: subprocess.run(["npm", *args], cwd=folder, capture_output=True, text=True, timeout=300)
        install = npm("install", "--ignore-scripts", "--no-audit", "--no-fund", "--save-exact", f"vnu-jar@{version}")
        if install.returncode:
            raise RuntimeError("npm could not fetch the package: " + install.stderr[-500:])
        with open(os.path.join(folder, "package-lock.json")) as file:
            packages = json.load(file)["packages"]
        audit = npm("audit", "signatures", "--json", "--include-attestations")
        result = json.loads(audit.stdout)
    valid = audit.returncode == 0 and not result["invalid"] and not result["missing"]
    for item in result.get("verified", []):
        for attestation in item["attestationBundles"]:
            if attestation["predicateType"].startswith("https://slsa.dev/provenance/") and item["version"] == version:
                bundle = attestation["bundle"]
                material = bundle["verificationMaterial"]
                certificate = material.get("certificate") or material["x509CertificateChain"]["certificates"][0]
                statement = json.loads(base64.b64decode(bundle["dsseEnvelope"]["payload"]))
                return valid, len(packages) - 1, statement, base64.b64decode(certificate["rawBytes"])
    return False, len(packages) - 1, None, b""


def verify(version, previous, locked):
    registry = fetch_json(f"{REGISTRY}/vnu-jar")
    new, old = registry["versions"][version], registry["versions"][previous]

    # The package itself.
    archive = fetch(new["dist"]["tarball"])
    check(
        sha512(archive) == new["dist"]["integrity"] == (locked or new["dist"]["integrity"]),
        "The download has the checksum that npm and package-lock.json give.",
        "The checksum of the download, npm and package-lock.json are not the same.",
    )
    valid, count, statement, certificate = verified_attestation(version)
    check(valid and statement, "npm's signature and the signed build statement are valid.",
          "npm's signature or the signed build statement is missing or not valid.")

    # Where it was built.
    commit = ""
    if statement:
        definition = statement["predicate"]["buildDefinition"]
        source = f"https://github.com/{PROJECT}"
        commit = definition["resolvedDependencies"][0]["digest"]["gitCommit"]
        check(
            definition["externalParameters"]["workflow"] == {"ref": "refs/heads/main", "repository": source, "path": WORKFLOW}
            and f"{source}/{WORKFLOW}@refs/heads/main".encode() in certificate
            and statement["predicate"]["runDetails"]["builder"]["id"] == "https://github.com/actions/runner/github-hosted"
            and statement["subject"][0]["digest"]["sha512"] == hashlib.sha512(archive).hexdigest(),
            f"GitHub built exactly this package, from commit {commit[:7]} on main of {PROJECT}.",
            f"The package was not built by {WORKFLOW} on main of {PROJECT}.",
        )
        try:
            tag = github(f"git/tags/{github(f'git/ref/tags/{version}')['object']['sha']}")
            tagged = tag["object"]["sha"] == commit and tag["verification"]["verified"]
        except (urllib.error.HTTPError, KeyError):
            tagged = False
        check(tagged, f"The project's signed tag {version} points to that commit.",
              f"The project has no signed tag {version} that points to that commit.")
        check(github(f"compare/{commit}...main")["status"] in ("ahead", "identical"),
              "That commit is still on main.", "That commit is not on main (any more).")
    publisher = lambda item: item.get("_npmUser", {}).get("trustedPublisher")
    check(publisher(new) and publisher(new) == publisher(old),
          f"It was published in the same way as {previous}, without a person's password or token.",
          f"It was published in another way than {previous}.")

    # What is in it.
    files, before = read_package(archive), read_package(fetch(old["dist"]["tarball"]))
    describe = lambda data: {**json.loads(data["package/package.json"]), "version": None}
    others = lambda data: {name: body for name, body in data.items() if name not in (JAR, "package/package.json")}
    check(count == 1 and describe(files) == describe(before),
          "No new dependencies or install scripts. (The install script it has never runs here.)",
          "Its package.json changed, or it brings other packages along: look at dependencies and scripts.")
    check(others(files) == others(before), f"Outside the jar, no file changed since {previous}.",
          f"Files outside the jar changed since {previous}: "
          + ", ".join(sorted(name for name in {*files, *before} - {JAR, "package/package.json"} if files.get(name) != before.get(name))))
    jar, jar_before = read_jar(files[JAR]), read_jar(before[JAR])
    check(build_of(jar)[0] == version and commit.startswith(build_of(jar)[1]),
          "The jar names the same version and commit.", f"The jar says it is {' '.join(build_of(jar))}.")

    # The other official copy.
    copy_data = fetch(f"https://github.com/{PROJECT}/releases/download/latest/vnu.jar")
    copy = read_jar(copy_data)
    copy_version, copy_commit = build_of(copy)
    if copy_data == files[JAR]:
        good.append("The jar is the same file as in the GitHub release.")
    elif copy_version != version:
        notes.append(f"**Not compared with the GitHub release:** that only has the newest build, which is {copy_version} now.")
    else:
        different = sorted(
            name for name in {*jar, *copy} - {SPEC}
            if name not in jar or name not in copy
            or without_build(name, jar[name], build_of(jar)[1]) != without_build(name, copy[name], copy_commit)
        )
        if check(not different,
                 f"The jar has the same contents as the one in the GitHub release (built from {copy_commit}).",
                 f"The jar differs from the one in the GitHub release (built from {copy_commit}): "
                 f"{len(different)} files, such as {', '.join(different[:5])}."):
            notes.append("The two jars are not the same file: they name another commit and build time"
                         + (", and hold another copy of the text of the HTML standard." if jar.get(SPEC) != copy.get(SPEC) else "."))

    # Known problems, and age.
    affects = lambda which: fetch_json(f"https://api.github.com/advisories?ecosystem=npm&affects=vnu-jar@{which}")
    known = [item["ghsa_id"] for item in affects(version)]
    check(not known, "It has no known vulnerabilities.", f"It has known vulnerabilities: {', '.join(known)}.")
    fixes = [item["ghsa_id"] for item in affects(previous) if item["ghsa_id"] not in known]
    check_age(registry["time"].get(version), fixes, datetime.now(timezone.utc))

    group = lambda names: ", ".join(
        f"{name} ({number})" for name, number in Counter("/".join(name.split("/")[:3]) for name in names).most_common(12)
    ) or "none"
    return "\n".join(f"- {title}: {len(names)}. {group(names)}" for title, names in {
        "Added": jar.keys() - jar_before.keys(),
        "Removed": jar_before.keys() - jar.keys(),
        "Changed": [name for name in jar.keys() & jar_before.keys() if jar[name] != jar_before[name]],
    }.items())


def main():
    with open("package-lock.json") as file:
        locked = json.load(file)["packages"]["node_modules/vnu-jar"]
    version = sys.argv[1] if len(sys.argv) > 1 else locked["version"]
    if len(sys.argv) > 2:
        previous = sys.argv[2]
    else:
        on_main = fetch_json(f"https://raw.githubusercontent.com/{HERE}/main/package-lock.json")
        on_main = on_main["packages"]["node_modules/vnu-jar"]
        previous = on_main["version"]
        if version == locked["version"]:
            check_lock(locked, on_main)
    if version == previous and not bad:
        report = f"The checker is still {version}, exactly as on main. Nothing to verify."
    elif version == previous:
        report = "\n".join([f"## Checker {version}", "", "**Do not use this.** It is not the checker that is on main.", "",
                            *(f"- ❌ {line}" for line in bad)])
        print(f"::error title=Checker {version}::It is not the checker that is on main.")
    else:
        try:
            changes = verify(version, previous, locked["integrity"] if version == locked["version"] else None)
        except Exception as error:  # Anything unexpected is a reason to stop.
            bad.append(f"The check could not finish: {type(error).__name__}: {error}")
            changes = "- Not known."
        verdict = (
            f"**Do not use this version yet.** {len(bad)} of the checks failed." if bad
            else "**This looks like the genuine version from the official project.**"
        )
        report = "\n".join([
            f"## Checker {previous} → {version}", "", verdict, "",
            *(f"- ❌ {line}" for line in bad), *(f"- ✅ {line}" for line in good), *(f"- ⚠️ {line}" for line in notes), "",
            f"### Files in the jar, compared with {previous}", "", changes, "",
            "### What this cannot tell", "",
            "- Whether the official project itself was hijacked: a bad change on its main branch would pass.",
            "- Whether the new code is free of mistakes. It is not read or judged here.",
        ])
        print(f"::{'error' if bad else 'notice'} title=Checker {version}::{verdict.replace('*', '')}")
    print(report)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as file:
            file.write(report + "\n")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
