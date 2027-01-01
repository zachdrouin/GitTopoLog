"""GitTopoLog local, read-only repository, branch & worktree explorer."""

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit
import argparse
import hashlib
import json
import os
import re
import subprocess
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parent
PORT = int(os.getenv("GTL_PORT") or "8430")
CACHE = ROOT / ".github-cache.json"
CAPTURE_DIRS = (
    "output/playwright",
    "screenshots",
    "docs/screenshots",
    ".playwright-cli",
)
IMAGE = re.compile(r"\.(png|jpe?g|gif|webp|avif)$", re.I)

# A checkout's own .git/config can name programs for Git to run. Reading history
# never needs them, so override every such setting the commands below can reach.
SAFE_CONFIG = (
    "-c", "core.fsmonitor=false",
    "-c", "core.hooksPath=" + os.devnull,
    "-c", "log.showSignature=false",
    "-c", "diff.submodule=short",
)
SAFE_DIFF = ("--no-ext-diff", "--no-textconv")
# Block every transport so a partial clone never downloads missing objects.
SAFE_ENV = {
    "GIT_ALLOW_PROTOCOL": "",
    "GIT_NO_LAZY_FETCH": "1",
    "GIT_TERMINAL_PROMPT": "0",
}

sync_lock = threading.Lock()
graph_lock = threading.Lock()
graph_cache: OrderedDict[tuple[str, str], dict] = OrderedDict()


def load_catalog():
    try:
        data = json.loads(CACHE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        # A missing or interrupted cache write should trigger a fresh sync.
        return {}
    if not isinstance(data, dict) or not isinstance(data.get("repos"), dict):
        return {}
    # Older caches included per-user review alerts.
    for repo in data.get("repos", {}).values():
        for pr in repo.get("prs", []):
            pr.pop("reason", None)
    return data


catalog: dict = {}
local: dict[str, dict] = {}
# Object folders of additional clones, keyed by the primary checkout's path.
alternates: dict[str, str] = {}
scan_roots = [ROOT.parent]
error = ""


def run(*args, timeout=35, input_data=None, objects=None):
    if catalog.get("demo") and args[0] != "git":
        raise ValueError("Demo mode is offline")
    env = None
    if args[0] == "git":
        args = ("git", *SAFE_CONFIG, *args[1:])
        env = {**os.environ, **SAFE_ENV}
        if objects:
            env["GIT_ALTERNATE_OBJECT_DIRECTORIES"] = objects
    return subprocess.check_output(
        args, stderr=subprocess.PIPE, timeout=timeout, input=input_data, env=env
    )


def lines(text):
    # str.splitlines also breaks on separators that are valid in commit titles.
    return text.split("\n") if text else []


def git(path, *args, timeout=35, input_data=None):
    return git_bytes(
        path, *args, timeout=timeout, input_data=input_data
    ).decode(errors="replace").strip()


def git_lines(path, *args, timeout=35, input_data=None):
    return lines(git(path, *args, timeout=timeout, input_data=input_data))


def git_bytes(path, *args, timeout=35, input_data=None):
    return run("git", "-C", str(path), *args, timeout=timeout, input_data=input_data,
               objects=alternates.get(str(path)))


def parse_changes(raw):
    """Read NUL-separated --name-status output as (status, paths) pairs."""
    fields = iter(raw.decode(errors="replace").split("\0"))
    changes = []
    for status in fields:
        if status:
            paths = [next(fields)]
            if status[0] in "RC":
                paths.append(next(fields))
            changes.append((status, paths))
    return changes


def name_status(path, base, tip, *options, timeout=35):
    command = ("diff", *SAFE_DIFF, "--name-status", "-z", *options)
    try:
        raw = git_bytes(path, *command, base, tip, timeout=timeout)
    except subprocess.CalledProcessError:
        # Rename detection reads file contents, which a partial clone may lack.
        raw = git_bytes(path, *command, "--no-renames", base, tip, timeout=timeout)
    return parse_changes(raw)


def api(route, *options):
    return json.loads(run("gh", "api", route, *options))


def slug(url):
    # Only combine local and remote history for a GitHub origin.
    m = re.fullmatch(
        r"(?:(?:https?|ssh|git)://(?:[^/@]+@)?github\.com(?::\d+)?/|(?:git@)?github\.com:)"
        r"([\w.-]+/[\w.-]+)/?",
        url or "", re.I,
    )
    return m[1].lower().removesuffix(".git") if m else ""


def normalize_subject(s):
    if not s:
        return ""
    s = re.sub(r"\s*\(#\d+\)\s*$", "", s.strip())
    return re.sub(r"\s+", " ", s).strip().lower()


def api_partial(route, *options):
    """GraphQL can return usable data next to errors, which gh reports as failure."""
    try:
        return api(route, *options), False
    except subprocess.CalledProcessError as e:
        try:
            result = json.loads(e.output)
            usable = result["data"]["viewer"]["repositories"]["nodes"] is not None
        except (TypeError, ValueError, KeyError):
            usable = False
        if not usable:
            raise
        return result, True


QUERY = """query($after:String) {
viewer { login repositories(first:20,after:$after,orderBy:{field:PUSHED_AT,direction:DESC},
affiliations:[OWNER,COLLABORATOR,ORGANIZATION_MEMBER]) {
 pageInfo {hasNextPage endCursor}
 nodes { nameWithOwner isPrivate description pushedAt primaryLanguage {name}
 defaultBranchRef {name target {...on Commit {oid messageHeadline committedDate}}}
 refs(refPrefix:"refs/heads/",first:30,orderBy:{field:TAG_COMMIT_DATE,direction:DESC}){
 totalCount nodes{name target{...on Commit{oid messageHeadline committedDate}}}}
 pullRequests(states:OPEN,first:30,orderBy:{field:UPDATED_AT,direction:DESC}){
 nodes{title url headRefName isDraft}}
 }}}}"""


def refresh():
    global catalog, error
    if not sync_lock.acquire(False):
        return
    try:
        repos = {}
        cursor = []
        skipped = False
        while True:
            result, partial = api_partial("graphql", "-f", "query=" + QUERY, *cursor)
            skipped = skipped or partial
            v = result["data"]["viewer"]
            page = v["repositories"]
            for r in page["nodes"]:
                # Organizations can withhold a repository, for example until SSO.
                if not r or not r["refs"] or not r["pullRequests"]:
                    skipped = True
                    continue
                key = r["nameWithOwner"]
                refs = r["refs"]
                branches = {b["name"]: b["target"] for b in refs["nodes"] if b and b["target"]}
                default = r["defaultBranchRef"]
                if default and default["target"]:
                    branches[default["name"]] = default["target"]
                prs = [p for p in r["pullRequests"]["nodes"] if p]
                repos[key] = dict(
                    name=key.split("/")[1],
                    private=r["isPrivate"],
                    description=r["description"],
                    date=r["pushedAt"],
                    language=(r["primaryLanguage"] or {}).get("name"),
                    default=default and default["name"],
                    branches=branches,
                    count=refs["totalCount"],
                    prs=prs,
                )
            if not page["pageInfo"]["hasNextPage"]:
                break
            cursor = ["-f", "after=" + page["pageInfo"]["endCursor"]]
        data = dict(login=v["login"], repos=repos, synced=time.time())
        tmp = CACHE.with_suffix(".tmp")
        tmp.write_text(json.dumps(data), encoding="utf-8")
        tmp.replace(CACHE)
        catalog = data
        error = (
            "Some GitHub repositories could not be read. Check organization access, such as SSO."
            if skipped
            else ""
        )
        with graph_lock:
            graph_cache.clear()
    except Exception as e:
        error = "GitHub sync failed. Check gh authentication and network."
        # CLI diagnostics may contain private repository or account details.
        print(error, type(e).__name__, flush=True)
    finally:
        sync_lock.release()


def unknown_status():
    return {"staged": 0, "modified": 0, "untracked": 0, "conflicts": 0, "clean": None}


def is_dirty(wt):
    # None means Git could not report a status.
    return not wt["bare"] and wt["dirty"]["clean"] is False


def without_local_filters(path):
    """Options that disable content filters defined by the checkout itself."""
    raw = git(path, "config", "--list", "--show-scope", "--name-only", "-z", timeout=3)
    fields = raw.split("\0")
    options = []
    for scope, key in zip(fields[::2], fields[1::2]):
        if scope not in ("local", "worktree") or not key.startswith("filter."):
            continue
        name, _, setting = key.rpartition(".")
        if setting not in ("clean", "smudge", "process", "required"):
            continue
        if "=" in name:
            raise ValueError("This filter cannot be overridden")
        options += ["-c", key + ("=false" if setting == "required" else "=")]
    return options


def worktree_dirty(wt_path):
    counts = unknown_status()
    if not wt_path or not wt_path.exists():
        return counts
    try:
        # Ignore edits inside submodules, which carry their own Git config.
        out = run("git", "--no-optional-locks", *without_local_filters(wt_path), "-C", str(wt_path),
                  "status", "--porcelain=v1", "--ignore-submodules=dirty", timeout=3).decode(
            errors="replace"
        )
    except (OSError, ValueError, subprocess.SubprocessError):
        return counts
    for line in lines(out):
        if len(line) < 2:
            continue
        x, y = line[0], line[1]
        if "U" in (x, y) or (x, y) in (("A", "A"), ("D", "D")):
            counts["conflicts"] += 1
        elif x == "?" and y == "?":
            counts["untracked"] += 1
        else:
            if x not in (" ", "?"):
                counts["staged"] += 1
            if y not in (" ", "?"):
                counts["modified"] += 1
    counts["clean"] = not (
        counts["staged"]
        or counts["modified"]
        or counts["untracked"]
        or counts["conflicts"]
    )
    return counts


def parse_worktrees(repo_path):
    raw = git(repo_path, "worktree", "list", "--porcelain", timeout=5)
    blocks = [b for b in raw.split("\n\n") if b.strip()]
    out = []
    for idx, block in enumerate(blocks):
        wt = {
            "index": idx,
            "path": None,
            "name": "",
            "head": "",
            "branch": None,
            "detached": False,
            "bare": False,
            "locked": False,
            "prunable": False,
            "main": idx == 0,
            "dirty": unknown_status(),
        }
        for line in lines(block):
            if line.startswith("worktree "):
                p = Path(line[9:].strip())
                wt["path"] = p
                wt["name"] = p.name
            elif line.startswith("HEAD "):
                wt["head"] = line[5:].strip()
            elif line.startswith("branch "):
                ref = line[7:].strip()
                wt["branch"] = ref.removeprefix("refs/heads/")
            elif line == "detached":
                wt["detached"] = True
            elif line == "bare":
                wt["bare"] = True
            elif line == "locked" or line.startswith("locked "):
                wt["locked"] = True
            elif line == "prunable" or line.startswith("prunable "):
                wt["prunable"] = True
        if wt["path"]:
            if not wt["bare"] and wt["path"].exists():
                wt["dirty"] = worktree_dirty(wt["path"])
            out.append(wt)
    return out


def scan():
    global local, alternates
    found: dict[str, dict] = {}
    objects: dict[str, list[str]] = {}
    seen_roots: set[Path] = set()
    for base in scan_roots:
        try:
            if not base.exists():
                continue
            markers = list(base.glob("*/.git"))
        except OSError:
            continue
        for marker in markers:
            try:
                path = marker.parent.resolve()
                if path in seen_roots:
                    continue
                key = slug(git(path, "remote", "get-url", "origin"))
                if not key:
                    continue
                wts = parse_worktrees(path)
                for wt in wts:
                    try:
                        seen_roots.add(wt["path"].resolve())
                    except OSError:
                        pass
                # Prefer first non-bare worktree as primary path
                primary = next(
                    (w["path"] for w in wts if not w["bare"] and w["path"].exists()),
                    path,
                )
                wt_by_branch = {
                    w["branch"]: w["index"]
                    for w in wts
                    if w["branch"] and not w["bare"]
                }
                head_lines = git_lines(
                    primary,
                    "for-each-ref",
                    "--format=%(refname:short)%00%(objectname)%00%(committerdate:iso8601-strict)%00%(authorname)%00%(upstream:short)%00%(subject)",
                    "refs/heads",
                )
                heads = {}
                for line in head_lines:
                    parts = line.split("\0", 5)
                    if len(parts) < 6:
                        continue
                    name, sha, date, author, upstream, msg = parts
                    heads[name] = dict(
                        oid=sha,
                        committedDate=date,
                        author=author,
                        upstream=upstream or None,
                        messageHeadline=msg,
                        local=True,
                        worktreeIndex=wt_by_branch.get(name),
                    )
                remote_lines = git_lines(
                    primary,
                    "for-each-ref",
                    "--format=%(refname:short)%00%(objectname)%00%(committerdate:iso8601-strict)%00%(authorname)%00%(subject)",
                    "refs/remotes/origin",
                )
                remotes = {}
                for line in remote_lines:
                    parts = line.split("\0", 4)
                    if len(parts) < 5:
                        continue
                    rname, sha, date, author, msg = parts
                    if rname == "origin/HEAD" or not rname.startswith("origin/"):
                        continue
                    short = rname.removeprefix("origin/")
                    remotes[short] = dict(
                        oid=sha,
                        committedDate=date,
                        author=author,
                        messageHeadline=msg,
                    )
                if key in found:
                    existing = found[key]
                    existing_paths = {w["path"].resolve() for w in existing["worktrees"]}
                    for w in wts:
                        if w["path"].resolve() not in existing_paths:
                            w_copy = dict(w, index=len(existing["worktrees"]), main=False)
                            existing["worktrees"].append(w_copy)
                            if w_copy["branch"] and w_copy["branch"] in heads:
                                heads[w_copy["branch"]]["worktreeIndex"] = w_copy["index"]
                    existing["heads"].update(heads)
                    existing["remotes"].update(remotes)
                    # Let the primary checkout read commits saved only in this clone.
                    shared = path / git(path, "rev-parse", "--git-path", "objects")
                    shallow = git(path, "rev-parse", "--is-shallow-repository") == "true"
                    if not shallow and os.pathsep not in str(shared):
                        objects.setdefault(str(existing["path"]), []).append(str(shared))
                else:
                    found[key] = {
                        "path": primary,
                        "worktrees": wts,
                        "heads": heads,
                        "remotes": remotes,
                    }
            except (OSError, ValueError, subprocess.SubprocessError):
                continue
    alternates = {path: os.pathsep.join(extra) for path, extra in objects.items()}
    local = found


def _serialize_worktrees(entry):
    if not entry:
        return []
    return [
        {
            "index": wt["index"],
            "name": wt["name"],
            "head": wt["head"],
            "branch": wt["branch"],
            "detached": wt["detached"],
            "bare": wt["bare"],
            "main": wt["main"],
            "dirty": wt["dirty"],
        }
        for wt in entry.get("worktrees", [])
    ]


def snapshot():
    data = catalog.copy()
    if not data:
        return dict(loading=sync_lock.locked(), error=error)
    repos = {}
    for k, r in data["repos"].items():
        entry = local.get(k.lower())
        heads = entry["heads"] if entry else {}
        branches = r["branches"].copy()
        for name, b in heads.items():
            old = branches.get(name)
            if old and old["oid"] != b["oid"]:
                branches["origin/" + name] = old
            branches[name] = dict(b, pushed=bool(old and old["oid"] == b["oid"]))
        wts = _serialize_worktrees(entry)
        dirty_count = sum(1 for w in wts if is_dirty(w))
        default_name = r.get("default")
        default_head = branches.get(default_name) if default_name else None
        default_oid = default_head.get("oid") if default_head else None
        same_as_default = sum(
            1
            for bname, binfo in branches.items()
            if bname != default_name
            and not bname.startswith("origin/")
            and default_oid
            and binfo.get("oid") == default_oid
        )
        repos[k] = dict(
            r,
            branches=branches,
            count=max(len(branches), r["count"]),
            local=bool(entry),
            worktrees=wts,
            dirtyCount=dirty_count,
            localCount=len(heads),
            sameAsDefault=same_as_default,
        )
    return dict(data, repos=repos, error=error)


def images(names):
    return sorted(
        (p for p in names if IMAGE.search(p)),
        key=lambda p: (
            not bool(re.search("screen|preview|playwright|capture|snapshot", p, re.I)),
            p,
        ),
    )


def working_images(path):
    if not path or not path.exists():
        return []
    try:
        files = git(
            path,
            "ls-files",
            "-z",
            "--others",
            "--",
            *CAPTURE_DIRS,
        ).split("\0")
    except (OSError, subprocess.SubprocessError):
        return []
    root = path.resolve()
    return images([p for p in files if (path / p).resolve().is_relative_to(root)])


def all_working_images(entry):
    if not entry:
        return []
    out = []
    for wt in entry.get("worktrees", []):
        if wt.get("bare") or not wt.get("path"):
            continue
        for f in working_images(wt["path"]):
            out.append(
                {
                    "file": f,
                    "wt": wt["index"],
                    "worktree": wt["name"],
                    "branch": wt["branch"],
                }
            )
    return out


def _branch_prefix(name):
    if "/" in name:
        return name.split("/", 1)[0]
    return "root"


def _patch_id(diff_bytes):
    if not diff_bytes:
        return ""
    try:
        out = subprocess.check_output(
            ["git", "patch-id", "--stable"],
            input=diff_bytes,
            stderr=subprocess.PIPE,
            timeout=5,
        ).decode(errors="replace")
        for line in out.splitlines():
            parts = line.split()
            if len(parts) >= 2:
                return parts[0]
    except (OSError, subprocess.SubprocessError):
        pass
    return ""


def _parse_iso_ts(iso_str):
    if not iso_str:
        return 0.0
    try:
        from datetime import datetime

        return datetime.fromisoformat(iso_str.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def _local_commit_exists(path, sha):
    try:
        git(path, "cat-file", "-e", sha + "^{commit}", timeout=3)
        return True
    except (OSError, subprocess.SubprocessError):
        return False


def analyze_repo(k, remote_compare=True):
    repo_meta = catalog.get("repos", {}).get(k)
    if not repo_meta:
        raise ValueError("Unknown repository")
    entry = local.get(k.lower())
    wts = _serialize_worktrees(entry)
    wt_by_branch = {w["branch"]: w for w in wts if w["branch"] and not w["bare"]}
    prs = repo_meta.get("prs", [])
    pr_by_branch = {}
    for p in prs:
        pr_by_branch.setdefault(p["headRefName"], p)

    # Fingerprint for caching
    fp_parts = [
        f"{k}:{len(wts)}:{len(prs)}",
        ",".join(
            f"{w['index']}:{w['head']}:{w['dirty']['staged']}:{w['dirty']['modified']}:{w['dirty']['untracked']}:{w['dirty']['clean']}"
            for w in wts
        ),
    ]
    if entry:
        fp_parts.append(
            ",".join(
                f"{n}={b['oid']}" for n, b in sorted(entry["heads"].items())
            )
        )
        fp_parts.append(
            ",".join(
                f"r:{n}={b['oid']}" for n, b in sorted(entry["remotes"].items())
            )
        )
    else:
        fp_parts.append(
            ",".join(
                f"{n}={b['oid']}" for n, b in sorted(repo_meta.get("branches", {}).items())
            )
        )
    fp = hashlib.blake2s("|".join(fp_parts).encode(), digest_size=12).hexdigest()
    cache_key = (k, fp)
    with graph_lock:
        if cache_key in graph_cache:
            graph_cache.move_to_end(cache_key)
            return graph_cache[cache_key]

    primary_path = entry["path"] if entry else None
    has_local = bool(primary_path and primary_path.exists())

    # Assemble unified branch dictionary
    branches: dict[str, dict] = {}
    gh_branches = dict(repo_meta.get("branches", {}))
    if not has_local and repo_meta.get("count", 0) > len(gh_branches) and repo_meta.get("count", 0) <= 100 and remote_compare:
        try:
            rows = api(f"repos/{k}/branches?per_page=100&page=1")
            for b in rows:
                gh_branches.setdefault(
                    b["name"],
                    {
                        "oid": b["commit"]["sha"],
                        "messageHeadline": "",
                        "committedDate": "",
                    },
                )
        except Exception:
            pass

    if has_local:
        heads = entry["heads"]
        remotes = entry["remotes"]
        for name, b in heads.items():
            rem = remotes.get(name) or gh_branches.get(name)
            pushed = bool(rem and rem.get("oid") == b["oid"])
            branches[name] = {
                "name": name,
                "oid": b["oid"],
                "committedDate": b.get("committedDate", ""),
                "messageHeadline": b.get("messageHeadline", ""),
                "author": b.get("author", ""),
                "isDefault": False,
                "isLocal": True,
                "isRemote": bool(rem),
                "pushed": pushed,
                "upstream": b.get("upstream"),
                "worktree": wt_by_branch.get(name),
                "pr": pr_by_branch.get(name),
                "prefix": _branch_prefix(name),
                "ahead": None,
                "behind": None,
                "compared": False,
                "isOrphan": False,
                "mergeBase": None,
                "changedFiles": [],
                "changedFileCount": 0,
                "changedImages": [],
                "uniqueCommits": [],
                "containedBy": [],
                "similarTitle": None,
                "contains": [],
                "duplicates": [],
                "overlaps": [],
                "status": "active",
            }
            if rem and rem.get("oid") and rem["oid"] != b["oid"]:
                r_name = "origin/" + name
                branches[r_name] = {
                    "name": r_name,
                    "oid": rem["oid"],
                    "committedDate": rem.get("committedDate", ""),
                    "messageHeadline": rem.get("messageHeadline", ""),
                    "author": rem.get("author", ""),
                    "isDefault": False,
                    "isLocal": False,
                    "isRemote": True,
                    "pushed": True,
                    "upstream": None,
                    "worktree": None,
                    "pr": None,
                    "prefix": "origin",
                    "ahead": None,
                    "behind": None,
                    "compared": False,
                    "isOrphan": False,
                    "mergeBase": None,
                    "changedFiles": [],
                    "changedFileCount": 0,
                    "changedImages": [],
                    "uniqueCommits": [],
                    "containedBy": [],
                    "similarTitle": None,
                    "contains": [],
                    "duplicates": [],
                    "overlaps": [],
                    "status": "active",
                }
        for name, rem in remotes.items():
            if name not in branches:
                branches[name] = {
                    "name": name,
                    "oid": rem["oid"],
                    "committedDate": rem.get("committedDate", ""),
                    "messageHeadline": rem.get("messageHeadline", ""),
                    "author": rem.get("author", ""),
                    "isDefault": False,
                    "isLocal": False,
                    "isRemote": True,
                    "pushed": True,
                    "upstream": None,
                    "worktree": None,
                    "pr": pr_by_branch.get(name),
                    "prefix": _branch_prefix(name),
                    "ahead": None,
                    "behind": None,
                    "compared": False,
                    "isOrphan": False,
                    "mergeBase": None,
                    "changedFiles": [],
                    "changedFileCount": 0,
                    "changedImages": [],
                    "uniqueCommits": [],
                    "containedBy": [],
                    "similarTitle": None,
                    "contains": [],
                    "duplicates": [],
                    "overlaps": [],
                    "status": "active",
                }
        for name, rem in gh_branches.items():
            if name not in branches and ("origin/" + name) not in branches:
                branches[name] = {
                    "name": name,
                    "oid": rem["oid"],
                    "committedDate": rem.get("committedDate", ""),
                    "messageHeadline": rem.get("messageHeadline", ""),
                    "author": "",
                    "isDefault": False,
                    "isLocal": False,
                    "isRemote": True,
                    "pushed": True,
                    "upstream": None,
                    "worktree": None,
                    "pr": pr_by_branch.get(name),
                    "prefix": _branch_prefix(name),
                    "ahead": None,
                    "behind": None,
                    "compared": False,
                    "isOrphan": False,
                    "mergeBase": None,
                    "changedFiles": [],
                    "changedFileCount": 0,
                    "changedImages": [],
                    "uniqueCommits": [],
                    "containedBy": [],
                    "similarTitle": None,
                    "contains": [],
                    "duplicates": [],
                    "overlaps": [],
                    "status": "active",
                }
    else:
        for name, rem in gh_branches.items():
            branches[name] = {
                "name": name,
                "oid": rem["oid"],
                "committedDate": rem.get("committedDate", ""),
                "messageHeadline": rem.get("messageHeadline", ""),
                "author": "",
                "isDefault": False,
                "isLocal": False,
                "isRemote": True,
                "pushed": True,
                "upstream": None,
                "worktree": None,
                "pr": pr_by_branch.get(name),
                "prefix": _branch_prefix(name),
                "ahead": None,
                "behind": None,
                "compared": False,
                "isOrphan": False,
                "mergeBase": None,
                "changedFiles": [],
                "changedFileCount": 0,
                "changedImages": [],
                "uniqueCommits": [],
                "containedBy": [],
                "similarTitle": None,
                "contains": [],
                "duplicates": [],
                "overlaps": [],
                "status": "active",
            }

    default_name = repo_meta.get("default")
    if default_name not in branches:
        for candidate in ("main", "master"):
            if candidate in branches:
                default_name = candidate
                break
        else:
            default_name = next(iter(branches), None)
    if default_name and default_name in branches:
        branches[default_name].update(isDefault=True, ahead=0, behind=0, compared=True)

    def priority_key(b):
        return (
            b["name"] != default_name,
            not bool(b["worktree"]),
            not bool(b["pr"]),
            -_parse_iso_ts(b["committedDate"]),
            b["name"],
        )

    ordered_names = [b["name"] for b in sorted(branches.values(), key=priority_key)]
    analyzed_names = ordered_names[:60]

    commits_map: dict[str, dict] = {}
    relations: list[dict] = []

    def add_contained(child_name, parent_name, kind, confidence, evidence):
        c = branches[child_name]
        p = branches[parent_name]
        if not any(x["branch"] == parent_name for x in c["containedBy"]):
            c["containedBy"].append(
                {
                    "branch": parent_name,
                    "kind": kind,
                    "confidence": confidence,
                    "evidence": evidence,
                }
            )
            relations.append(
                {
                    "from": child_name,
                    "to": parent_name,
                    "kind": "containment",
                    "method": kind,
                    "confidence": confidence,
                    "label": kind,
                }
            )
        if not any(x["branch"] == child_name for x in p["contains"]):
            p["contains"].append(
                {
                    "branch": child_name,
                    "kind": kind,
                    "confidence": confidence,
                }
            )

    def add_duplicate(a_name, b_name, kind, ratio, evidence):
        a = branches[a_name]
        if not any(x["branch"] == b_name for x in a["duplicates"]):
            a["duplicates"].append(
                {
                    "branch": b_name,
                    "kind": kind,
                    "overlapRatio": ratio,
                    "evidence": evidence,
                }
            )

    # Same-tip duplicates across all branches
    by_oid: dict[str, list[str]] = {}
    for bname in ordered_names:
        oid = branches[bname]["oid"]
        if oid:
            by_oid.setdefault(oid, []).append(bname)
    for oid, group in by_oid.items():
        if len(group) < 2:
            continue
        if default_name in group:
            for other in group:
                if other != default_name:
                    branches[other].update(ahead=0, behind=0, compared=True)
                    add_contained(
                        other,
                        default_name,
                        "same-tip",
                        "exact",
                        f"Identical commit to {default_name}",
                    )
        else:
            for i, a_name in enumerate(group):
                for b_name in group[i + 1 :]:
                    add_duplicate(
                        a_name, b_name, "same-tip", 1.0, f"Both point to {oid[:7]}"
                    )
                    add_duplicate(
                        b_name, a_name, "same-tip", 1.0, f"Both point to {oid[:7]}"
                    )
                    relations.append(
                        {
                            "from": a_name,
                            "to": b_name,
                            "kind": "duplicate",
                            "method": "same-tip",
                            "label": "same tip",
                        }
                    )

    default_oid = branches[default_name]["oid"] if default_name else ""
    branch_patch_ids: dict[str, str] = {}
    branch_file_sets: dict[str, set[str]] = {}

    if has_local and default_oid and _local_commit_exists(primary_path, default_oid):
        # Local Git analysis
        local_oids = {}
        for bname in analyzed_names:
            oid = branches[bname]["oid"]
            if oid and _local_commit_exists(primary_path, oid):
                local_oids[bname] = oid

        # Map full refnames to branch names for for-each-ref --contains
        ref_to_names: dict[str, list[str]] = {}
        for bname in analyzed_names:
            b = branches[bname]
            if bname.startswith("origin/"):
                ref_to_names.setdefault("refs/remotes/" + bname, []).append(bname)
            else:
                if b["isLocal"]:
                    ref_to_names.setdefault("refs/heads/" + bname, []).append(bname)
                if b["isRemote"]:
                    ref_to_names.setdefault(
                        "refs/remotes/origin/" + bname, []
                    ).append(bname)

        # Precompute default commits & patch-ids for squash-merge detection
        default_recent: list[tuple[str, str, str]] = []
        try:
            d_lines = git_lines(
                primary_path,
                "log",
                "-n",
                "80",
                "--format=%H%x00%aI%x00%s",
                default_oid,
                timeout=5,
            )
            for line in d_lines:
                parts = line.split("\0", 2)
                if len(parts) == 3:
                    default_recent.append((parts[0], parts[1], parts[2]))
        except (OSError, subprocess.SubprocessError):
            pass

        default_patch_ids: dict[str, str] = {}
        try:
            raw_patches = git_bytes(
                primary_path, "log", "-p", *SAFE_DIFF, "-n", "40", default_oid, timeout=8
            )
            if len(raw_patches) <= 4_000_000:
                pid_out = subprocess.check_output(
                    ["git", "patch-id", "--stable"],
                    input=raw_patches,
                    stderr=subprocess.PIPE,
                    timeout=5,
                ).decode(errors="replace")
                for line in pid_out.splitlines():
                    parts = line.split()
                    if len(parts) >= 2:
                        default_patch_ids.setdefault(parts[0], parts[1])
        except (OSError, subprocess.SubprocessError):
            pass

        # Per-branch metrics vs default & ancestry containment
        for bname, oid in local_oids.items():
            b = branches[bname]
            if bname != default_name:
                try:
                    lr = git(
                        primary_path,
                        "rev-list",
                        "--left-right",
                        "--count",
                        f"{default_oid}...{oid}",
                        timeout=4,
                    )
                    behind_s, ahead_s = lr.split()
                    b["behind"] = int(behind_s)
                    b["ahead"] = int(ahead_s)
                    b["compared"] = b["ahead"] == 0
                except (ValueError, OSError, subprocess.SubprocessError):
                    pass

                try:
                    b["mergeBase"] = git(
                        primary_path,
                        "merge-base",
                        default_oid,
                        oid,
                        timeout=4,
                    )
                except subprocess.CalledProcessError as e:
                    # Exit 1 means no shared history. Other codes are failures.
                    if e.returncode == 1:
                        b.update(isOrphan=True, ahead=None, behind=None)
                except (OSError, subprocess.SubprocessError):
                    pass

                if b["mergeBase"] and (b["ahead"] or 0) > 0:
                    try:
                        changes = []
                        fset = set()
                        for st, paths in name_status(primary_path, b["mergeBase"], oid, timeout=5):
                            changes.append({"status": st, "path": paths[-1]})
                            fset.update(paths)
                        b["compared"] = True
                        b["changedFileCount"] = len(changes)
                        b["changedFiles"] = changes[:500]
                        b["changedImages"] = images(
                            [c["path"] for c in changes if not c["status"].startswith("D")]
                        )
                        branch_file_sets[bname] = fset
                    except (OSError, subprocess.SubprocessError):
                        pass

                    try:
                        u_lines = git_lines(
                            primary_path,
                            "log",
                            "-n",
                            "30",
                            "--format=%H%x00%P%x00%aI%x00%an%x00%s",
                            f"{b['mergeBase']}..{oid}",
                            timeout=5,
                        )
                        for ul in u_lines:
                            parts = ul.split("\0", 4)
                            if len(parts) == 5:
                                csha, cparents, cdate, cauthor, csub = parts
                                p_list = cparents.split() if cparents else []
                                b["uniqueCommits"].append(csha)
                                commits_map.setdefault(
                                    csha,
                                    {
                                        "sha": csha,
                                        "parents": p_list,
                                        "date": cdate,
                                        "author": cauthor,
                                        "message": csub,
                                        "isMerge": len(p_list) >= 2,
                                        "refs": [],
                                    },
                                )
                    except (OSError, subprocess.SubprocessError):
                        pass
                elif b["isOrphan"]:
                    try:
                        o_lines = git_lines(
                            primary_path,
                            "log",
                            "-n",
                            "20",
                            "--format=%H%x00%P%x00%aI%x00%an%x00%s",
                            oid,
                            timeout=5,
                        )
                        for ol in o_lines:
                            parts = ol.split("\0", 4)
                            if len(parts) == 5:
                                csha, cparents, cdate, cauthor, csub = parts
                                p_list = cparents.split() if cparents else []
                                b["uniqueCommits"].append(csha)
                                commits_map.setdefault(
                                    csha,
                                    {
                                        "sha": csha,
                                        "parents": p_list,
                                        "date": cdate,
                                        "author": cauthor,
                                        "message": csub,
                                        "isMerge": len(p_list) >= 2,
                                        "refs": [],
                                    },
                                )
                    except (OSError, subprocess.SubprocessError):
                        pass

            # Ancestry containment via for-each-ref --contains
            try:
                containing_refs = git_lines(
                    primary_path,
                    "for-each-ref",
                    "--contains",
                    oid,
                    "--format=%(refname)",
                    "refs/heads",
                    "refs/remotes/origin",
                    timeout=5,
                )
                for cref in containing_refs:
                    for target_name in ref_to_names.get(cref, []):
                        if target_name == bname or branches[target_name]["oid"] == oid:
                            continue
                        add_contained(
                            bname,
                            target_name,
                            "ancestor",
                            "exact",
                            f"Commit {oid[:7]} is an ancestor of {target_name}",
                        )
            except (OSError, subprocess.SubprocessError):
                pass

            # Fallback ancestry check into default (e.g. if default came from GitHub)
            if (
                bname != default_name
                and not any(x["branch"] == default_name for x in b["containedBy"])
                and not b["isOrphan"]
                and b["ahead"] == 0
            ):
                try:
                    git(
                        primary_path,
                        "merge-base",
                        "--is-ancestor",
                        oid,
                        default_oid,
                        timeout=3,
                    )
                    add_contained(
                        bname,
                        default_name,
                        "ancestor",
                        "exact",
                        f"Commit {oid[:7]} is an ancestor of {default_name}",
                    )
                except (OSError, subprocess.SubprocessError):
                    pass

        # Squash-merge & patch-equivalent detection for unmerged branches
        for bname, oid in local_oids.items():
            if bname == default_name:
                continue
            b = branches[bname]
            already_in_default = any(
                x["branch"] == default_name for x in b["containedBy"]
            )
            if not b["mergeBase"] or (b["ahead"] or 0) <= 0:
                continue

            # Compute net patch-id from mergeBase..oid (also used for sibling duplicate detection)
            pid = ""
            try:
                diff_bytes = git_bytes(
                    primary_path, "diff", *SAFE_DIFF, b["mergeBase"], oid, timeout=6
                )
                if len(diff_bytes) <= 2_000_000:
                    pid = _patch_id(diff_bytes)
                    if pid:
                        branch_patch_ids[bname] = pid
            except (OSError, subprocess.SubprocessError):
                pass

            if already_in_default:
                continue

            # Tier A: git cherry
            try:
                cherry_lines = git_lines(
                    primary_path, "cherry", default_oid, oid, timeout=5
                )
                if cherry_lines and all(ln.startswith("- ") for ln in cherry_lines):
                    add_contained(
                        bname,
                        default_name,
                        "patch-equivalent",
                        "exact",
                        f"All {len(cherry_lines)} commit(s) already applied on {default_name}",
                    )
                    continue
            except (OSError, subprocess.SubprocessError):
                pass

            # Tier B1: exact file-state match across all touched paths
            fset = branch_file_sets.get(bname)
            if fset:
                try:
                    differs = {
                        p
                        for _, paths in name_status(
                            primary_path, default_oid, oid, "--no-renames", timeout=5
                        )
                        for p in paths
                    }
                    if fset.isdisjoint(differs):
                        add_contained(
                            bname,
                            default_name,
                            "squash-merged",
                            "high",
                            f"All {len(fset)} changed file(s) already match {default_name}",
                        )
                        continue
                except (OSError, subprocess.SubprocessError):
                    pass

            # Tier B2: squashed diff patch-id matches a commit on default
            if pid and pid in default_patch_ids:
                msha = default_patch_ids[pid]
                add_contained(
                    bname,
                    default_name,
                    "squash-merged",
                    "exact",
                    f"Squashed diff matches commit {msha[:7]} on {default_name}",
                )
                continue

            # A matching title is a hint to compare, never evidence of a merge.
            norm_b = normalize_subject(b.get("messageHeadline", ""))
            if len(norm_b) >= 10:
                b_ts = _parse_iso_ts(b.get("committedDate", ""))
                for dsha, ddate, dsub in default_recent:
                    if normalize_subject(dsub) == norm_b:
                        if re.search(r"\(#\d+\)\s*$", dsub) or _parse_iso_ts(ddate) >= b_ts:
                            b["similarTitle"] = {
                                "branch": default_name,
                                "evidence": f"Same title as commit {dsha[:7]}. Compare the changes before deleting.",
                            }
                            break

        # Sibling patch-equivalent duplicates
        pid_groups: dict[str, list[str]] = {}
        for bname, pid in branch_patch_ids.items():
            if pid:
                pid_groups.setdefault(pid, []).append(bname)
        for pid, group in pid_groups.items():
            if len(group) < 2:
                continue
            for i, a_name in enumerate(group):
                for b_name in group[i + 1 :]:
                    if (
                        any(x["branch"] == b_name for x in branches[a_name]["duplicates"])
                        or any(x["branch"] == b_name for x in branches[a_name]["containedBy"])
                        or any(x["branch"] == a_name for x in branches[b_name]["containedBy"])
                    ):
                        continue
                    add_duplicate(
                        a_name,
                        b_name,
                        "patch-equivalent",
                        1.0,
                        "Identical net diff from merge-base",
                    )
                    add_duplicate(
                        b_name,
                        a_name,
                        "patch-equivalent",
                        1.0,
                        "Identical net diff from merge-base",
                    )
                    relations.append(
                        {
                            "from": a_name,
                            "to": b_name,
                            "kind": "duplicate",
                            "method": "patch-equivalent",
                            "label": "same diff",
                        }
                    )

        # Unified commit DAG across analyzed local OIDs
        if local_oids:
            try:
                dag_lines = git_lines(
                    primary_path,
                    "log",
                    "-n",
                    "220",
                    "--topo-order",
                    "--date-order",
                    "--format=%H%x00%P%x00%aI%x00%an%x00%s",
                    *list(dict.fromkeys(local_oids.values())),
                    timeout=7,
                )
                for line in dag_lines:
                    parts = line.split("\0", 4)
                    if len(parts) == 5:
                        csha, cparents, cdate, cauthor, csub = parts
                        p_list = cparents.split() if cparents else []
                        commits_map.setdefault(
                            csha,
                            {
                                "sha": csha,
                                "parents": p_list,
                                "date": cdate,
                                "author": cauthor,
                                "message": csub,
                                "isMerge": len(p_list) >= 2,
                                "refs": [],
                            },
                        )
            except (OSError, subprocess.SubprocessError):
                pass
    else:
        # Remote-only analysis path
        default_recent: list[tuple[str, str, str]] = []
        if remote_compare and default_name and default_oid:
            try:
                drows = api(f"repos/{k}/commits?sha={quote(default_name)}&per_page=40")
                for c in drows:
                    default_recent.append(
                        (
                            c["sha"],
                            c["commit"]["author"]["date"],
                            c["commit"]["message"].split("\n")[0],
                        )
                    )
            except Exception:
                pass
        elif default_name and default_oid:
            default_recent.append(
                (
                    default_oid,
                    branches[default_name].get("committedDate", ""),
                    branches[default_name].get("messageHeadline", ""),
                )
            )

        # Matching titles are hints to compare, never evidence of a merge.
        for bname in analyzed_names:
            if bname == default_name:
                continue
            b = branches[bname]
            if any(x["branch"] == default_name for x in b["containedBy"]):
                continue
            norm_b = normalize_subject(b.get("messageHeadline", ""))
            if len(norm_b) >= 10:
                b_ts = _parse_iso_ts(b.get("committedDate", ""))
                for dsha, ddate, dsub in default_recent:
                    if normalize_subject(dsub) == norm_b:
                        if re.search(r"\(#\d+\)\s*$", dsub) or _parse_iso_ts(ddate) >= b_ts:
                            b["similarTitle"] = {
                                "branch": default_name,
                                "evidence": f"Same title as commit {dsha[:7]}. Compare the changes before deleting.",
                            }
                            break

        if remote_compare and default_name:
            compare_targets = [b for b in analyzed_names if b != default_name][:12]

            def _fetch_compare(bname):
                try:
                    return bname, api(
                        f"repos/{k}/compare/{quote(default_name, safe='')}...{quote(bname, safe='')}"
                    )
                except Exception:
                    return bname, None

            with ThreadPoolExecutor(max_workers=6) as pool:
                for bname, cmp_data in pool.map(_fetch_compare, compare_targets):
                    if not cmp_data:
                        continue
                    b = branches[bname]
                    b["ahead"] = cmp_data.get("ahead_by", 0)
                    b["behind"] = cmp_data.get("behind_by", 0)
                    mb = (cmp_data.get("merge_base_commit") or {}).get("sha")
                    b["mergeBase"] = mb
                    b["compared"] = True
                    st = cmp_data.get("status")
                    if st == "identical":
                        add_contained(
                            bname,
                            default_name,
                            "same-tip",
                            "exact",
                            f"Identical commit to {default_name}",
                        )
                    elif st == "behind" or (b["ahead"] == 0 and b["behind"] >= 0):
                        add_contained(
                            bname,
                            default_name,
                            "ancestor",
                            "exact",
                            f"No unique commits ahead of {default_name}",
                        )
                    files_list = cmp_data.get("files") or []
                    changes = [
                        {
                            "status": (f.get("status") or "M")[0].upper(),
                            "path": f["filename"],
                        }
                        for f in files_list
                    ]
                    b["changedFileCount"] = len(changes)
                    b["changedFiles"] = changes[:500]
                    b["changedImages"] = images(
                        [c["path"] for c in changes if not c["status"].startswith("D")]
                    )
                    if changes:
                        branch_file_sets[bname] = {c["path"] for c in changes}
                    for c in cmp_data.get("commits") or []:
                        csha = c["sha"]
                        p_list = [p["sha"] for p in c.get("parents") or []]
                        b["uniqueCommits"].append(csha)
                        commits_map.setdefault(
                            csha,
                            {
                                "sha": csha,
                                "parents": p_list,
                                "date": c["commit"]["author"]["date"],
                                "author": c["commit"]["author"]["name"],
                                "message": c["commit"]["message"].split("\n")[0],
                                "isMerge": len(p_list) >= 2,
                                "refs": [],
                            },
                        )

    # Cross-branch file overlap detection
    overlap_candidates = [
        bname
        for bname, fset in branch_file_sets.items()
        if fset and not any(x["branch"] == default_name for x in branches[bname]["containedBy"])
    ]
    for i, a_name in enumerate(overlap_candidates):
        f_a = branch_file_sets[a_name]
        for b_name in overlap_candidates[i + 1 :]:
            # Skip if one contains the other
            if any(x["branch"] == b_name for x in branches[a_name]["containedBy"]) or any(
                x["branch"] == a_name for x in branches[b_name]["containedBy"]
            ):
                continue
            f_b = branch_file_sets[b_name]
            shared = sorted(f_a & f_b)
            if not shared:
                continue
            ratio = len(shared) / min(len(f_a), len(f_b))
            if len(shared) >= 2 or (len(shared) == 1 and ratio >= 0.5):
                r_round = round(ratio, 2)
                branches[a_name]["overlaps"].append(
                    {
                        "branch": b_name,
                        "sharedFiles": shared[:20],
                        "sharedCount": len(shared),
                        "ratio": r_round,
                    }
                )
                branches[b_name]["overlaps"].append(
                    {
                        "branch": a_name,
                        "sharedFiles": shared[:20],
                        "sharedCount": len(shared),
                        "ratio": r_round,
                    }
                )
                relations.append(
                    {
                        "from": a_name,
                        "to": b_name,
                        "kind": "overlap",
                        "sharedCount": len(shared),
                        "label": f"{len(shared)} file{'s' if len(shared) != 1 else ''}",
                    }
                )

    # Attach refs to commits_map
    for bname in ordered_names:
        oid = branches[bname]["oid"]
        if oid in commits_map:
            commits_map[oid]["refs"].append(bname)

    # Finalize branch status classification
    now_ts = time.time()
    stale_cutoff = now_ts - 45 * 86400
    summary = {
        "total": len(ordered_names),
        "active": 0,
        "merged": 0,
        "squashMerged": 0,
        "contained": 0,
        "duplicate": 0,
        "overlapping": 0,
        "stale": 0,
        "worktrees": len(wts),
        "dirtyWorktrees": sum(1 for w in wts if is_dirty(w)),
        "prs": len(prs),
        "screenshots": 0,
    }
    work_imgs = all_working_images(entry)
    img_branches = {wi["branch"] for wi in work_imgs if wi["branch"]}

    for bname in ordered_names:
        b = branches[bname]
        cb = b["containedBy"]
        in_default = [x for x in cb if x["branch"] == default_name]
        if bname == default_name:
            b["status"] = "default"
        elif any(x["kind"] in ("ancestor", "same-tip") for x in in_default):
            b["status"] = "merged"
            summary["merged"] += 1
        elif any(x["kind"] in ("squash-merged", "patch-equivalent") for x in in_default):
            b["status"] = "squash-merged"
            summary["squashMerged"] += 1
        elif cb:
            b["status"] = "contained"
            summary["contained"] += 1
        elif b["duplicates"]:
            b["status"] = "duplicate"
            summary["duplicate"] += 1
        elif (
            not b["worktree"]
            and not b["pr"]
            and b["committedDate"]
            and _parse_iso_ts(b["committedDate"]) < stale_cutoff
        ):
            b["status"] = "stale"
            summary["stale"] += 1
        else:
            b["status"] = "active"
            summary["active"] += 1

        if b["overlaps"]:
            summary["overlapping"] += 1
        if b["changedImages"] or bname in img_branches:
            summary["screenshots"] += len(b["changedImages"])

    summary["screenshots"] += len(work_imgs)

    # Sort commits newest-first while keeping DAG entries
    commits_list = sorted(
        commits_map.values(),
        key=lambda c: _parse_iso_ts(c.get("date", "")),
        reverse=True,
    )

    result = {
        "repo": k,
        "default": default_name,
        "hasLocal": has_local,
        "worktrees": wts,
        "workingImages": work_imgs,
        "branches": {n: branches[n] for n in ordered_names},
        "order": ordered_names,
        "commits": commits_list,
        "relations": relations,
        "prs": prs,
        "summary": summary,
    }
    with graph_lock:
        graph_cache[cache_key] = result
        if len(graph_cache) > 24:
            graph_cache.popitem(last=False)
    return result


def terrain_history(k):
    """Collect parent evidence without checking out or fetching any refs."""
    repo = catalog["repos"][k]
    entry = local.get(k.lower())
    branches = repo["branches"].copy()
    if entry:
        for name, head in entry["heads"].items():
            other = branches.get(name)
            if other and other["oid"] != head["oid"]:
                branches["origin/" + name] = other
            branches[name] = head
    default = repo.get("default") or next(iter(branches), None)
    tips = {name: head["oid"] for name, head in branches.items()}
    if default not in tips:
        return dict(trunk=[], forks=[], incomplete=True)
    commits, tags = {}, {}
    if entry and _local_commit_exists(entry["path"], tips[default]):
        path = entry["path"]
        ids = list(dict.fromkeys(tips.values()))
        found = git_lines(path, "cat-file", "--batch-check=%(objecttype)",
                    input_data=("\n".join(ids) + "\n").encode())
        heads = [oid for oid, kind in zip(ids, found) if kind == "commit"]
        rows = git(path, "log", "--topo-order", "--max-count=12000",
                   "--format=%H%x00%P%x00%cI%x00%s", "--stdin",
                   input_data=("\n".join(heads) + "\n").encode())
        for line in rows.split("\n"):
            oid, parents, date, title = line.split("\0", 3)
            commits[oid] = dict(id=oid, parents=parents.split(), date=date, title=title)
        rows = git(path, "for-each-ref", "refs/tags",
                   "--format=%(objectname)%00%(*objectname)%00%(refname:short)")
        for line in lines(rows):
            oid, peeled, name = line.split("\0", 2)
            tags.setdefault(peeled or oid, []).append(name)
    else:
        # One bounded GitHub query. Keep branches outside this window unmapped.
        owner, name = k.split("/", 1)
        ids = list(dict.fromkeys([tips[default], *tips.values()]))[:24]
        fields = []
        for i, oid in enumerate(ids):
            if not re.fullmatch("[a-f0-9]{40}", oid):
                raise ValueError()
            fields.append('h%d:object(oid:"%s"){... on Commit{history(first:%d){nodes{'
                          'oid committedDate messageHeadline parents(first:12){nodes{oid}}'
                          '}}}}' % (i, oid, 48 if i else 100))
        query = """query($owner:String!,$name:String!){
          repository(owner:$owner,name:$name){
            refs(refPrefix:"refs/tags/",first:100){nodes{name target{oid ... on Tag{target{oid}}}}}
        """ + " ".join(fields) + "}}"
        data = api("graphql", "-f", "query=" + query, "-f", "owner=" + owner,
                   "-f", "name=" + name)["data"]["repository"]
        for tag in data["refs"]["nodes"]:
            target = tag["target"]
            tags.setdefault(target.get("target", target)["oid"], []).append(tag["name"])
        for i in range(len(ids)):
            for c in (data["h" + str(i)] or {}).get("history", {}).get("nodes", []):
                commits[c["oid"]] = dict(id=c["oid"], date=c["committedDate"],
                                         title=c["messageHeadline"],
                                         parents=[p["oid"] for p in c["parents"]["nodes"]])
    return terrain_story(tips, default, commits, tags)


def terrain_story(tips, default, commits, tags):
    """Project a DAG onto the first-parent trail. Never infer a merge from copy."""
    trunk = []
    oid = tips[default]
    while oid in commits:
        c = commits[oid]
        trunk.append(dict(c, tags=tags.get(oid, [])))
        oid = c["parents"][0] if c["parents"] else None
    trunk.reverse()
    index = {c["id"]: i for i, c in enumerate(trunk)}
    incomplete = oid is not None

    # First parents describe the continuing line of work. A later sync
    # from main is evidence of integration, not evidence of a new fork.
    aliases, returns, joined = {}, {}, {}
    for name, tip in tips.items():
        if name == default:
            continue
        if tip in index:
            trunk[index[tip]].setdefault("refs", []).append(name)
        else:
            aliases.setdefault(tip, []).append(name)
    for end, c in enumerate(trunk):
        for tip in c["parents"][1:]:
            if tip in index:
                continue
            returns.setdefault(tip, []).append(end)
            # Separate latest integration from the original split. A ref
            # several steps back can already be on main even if its line grew.
            pending = [tip]
            while pending:
                current = pending.pop()
                if current in index or current in joined:
                    continue
                joined[current] = end
                if current in commits:
                    pending.extend(commits[current]["parents"])
                else:
                    incomplete = True
            source = commits.get(tip)
            if source and source.get("title") and not source["title"].lower().startswith("merge "):
                c.setdefault("subject", source["title"])

    # Memoize shared prefixes, including in long chains of named checkpoints.
    origins = {oid: (i, 0) for oid, i in index.items()}
    def origin(tip):
        path, current = [], tip
        while current in commits and current not in origins:
            path.append(current)
            parents = commits[current]["parents"]
            current = parents[0] if parents else None
        base, depth = origins.get(current, (-1, 0))
        for node in reversed(path):
            depth += 1
            origins[node] = base, depth
        return base, depth

    # The longest continuation owns each shared save. Subsequently drawn
    # paths begin at a real junction on that line, never back at main.
    forks, owner = [], {}
    candidates = set(aliases) | set(returns)
    for tip in sorted(candidates, key=lambda t: (-origin(t)[1], t)):
        base, depth = origin(tip)
        if base < 0:
            incomplete = True
            continue
        if tip in owner:
            continue
        ids, current = [], tip
        while current not in index and current not in owner:
            ids.append(current)
            owner[current] = tip
            current = commits[current]["parents"][0]
        ids.reverse()
        refs = [dict(id=node, names=sorted(aliases[node]), merged=joined.get(node))
                for node in ids if node in aliases]
        joins = [dict(id=node, end=end) for node in ids for end in returns.get(node, [])]
        forks.append(dict(tip=tip, names=[n for ref in refs for n in ref["names"]],
                          start=base, via=current, ids=ids, refs=refs, joins=joins,
                          end=joined.get(tip), title=commits[tip].get("title", ""), count=depth))

    # Include a side-to-side return when the source itself has a mapped
    # endpoint. Internal, unnamed merges stay in the detailed commit history.
    for fork in forks:
        for node in fork["ids"]:
            for parent in commits[node]["parents"][1:]:
                if parent in owner and owner[parent] != fork["tip"]:
                    fork.setdefault("incoming", []).append(dict(id=parent, into=node))
    forks.sort(key=lambda f: (f["start"], f["end"] is None, -f["count"], f["tip"]))
    return dict(trunk=trunk, forks=forks, incomplete=incomplete)


def details(k, sha, mode, page, file, base="", wt=0):
    entry = local.get(k.lower())
    path = entry["path"] if entry else None
    repo = "repos/" + k
    if mode == "branches":
        if catalog.get("demo"):
            return entry["heads"]
        result = {}
        for n in range(1, 100):
            rows = api(f"{repo}/branches?per_page=100&page={n}")
            for b in rows:
                result[b["name"]] = dict(oid=b["commit"]["sha"])
            if len(rows) < 100:
                break
        return result
    if mode == "working":
        return all_working_images(entry)
    if mode == "workimage":
        if not entry:
            raise ValueError()
        wts = entry.get("worktrees", [])
        if wt < 0 or wt >= len(wts):
            raise ValueError()
        wt_path = wts[wt].get("path")
        allowed_prefixes = tuple(d + "/" for d in CAPTURE_DIRS)
        if (
            not wt_path
            or not wt_path.exists()
            or not IMAGE.search(file)
            or ".." in file.split("/")
            or not file.startswith(allowed_prefixes)
            or not (wt_path / file).resolve().is_relative_to(wt_path.resolve())
            or (wt_path / file).stat().st_size > 30000000
        ):
            raise ValueError()
        if file not in working_images(wt_path):
            raise ValueError()
        return (wt_path / file).read_bytes()
    if mode == "diff":
        if not re.fullmatch("[a-f0-9]{40}", base) or not re.fullmatch("[a-f0-9]{40}", sha):
            raise ValueError()
        if path and _local_commit_exists(path, base) and _local_commit_exists(path, sha):
            behind, ahead = 0, 0
            try:
                lr = git(path, "rev-list", "--left-right", "--count", f"{base}...{sha}")
                behind, ahead = [int(x) for x in lr.split()]
            except (ValueError, subprocess.SubprocessError):
                pass
            changes = ["\t".join([st, *paths]) for st, paths in name_status(path, base, sha)]
            return dict(
                ahead=ahead,
                behind=behind,
                changes=changes[:500],
                partial=len(changes) > 500,
            )
        cmp_data = api(f"{repo}/compare/{base}...{sha}")
        files_list = cmp_data.get("files") or []
        return dict(
            ahead=cmp_data.get("ahead_by", 0),
            behind=cmp_data.get("behind_by", 0),
            changes=[
                (f.get("status") or "M")[0].upper() + "\t" + f["filename"]
                for f in files_list
            ],
            partial=len(files_list) >= 300,
        )
    if not re.fullmatch("[a-f0-9]{40}", sha):
        raise ValueError()
    if path and not _local_commit_exists(path, sha):
        path = None
    if mode == "history":
        if path:
            lines = git_lines(
                path,
                "log",
                sha,
                "--skip=" + str(page * 30),
                "-30",
                "--format=%H%x00%aI%x00%an%x00%s",
            )
            return [line.split("\0", 3) for line in lines]
        rows = api(f"{repo}/commits?sha={sha}&per_page=30&page={page + 1}")
        return [
            [
                c["sha"],
                c["commit"]["author"]["date"],
                c["commit"]["author"]["name"],
                c["commit"]["message"].split("\n")[0],
            ]
            for c in rows
        ]
    if mode == "tree":
        if path:
            return dict(
                files=[
                    f
                    for f in git(path, "ls-tree", "-r", "-z", "--name-only", sha).split("\0")
                    if f
                ]
            )
        tree = api(f"{repo}/git/trees/{sha}?recursive=1")
        return dict(
            files=[x["path"] for x in tree["tree"] if x["type"] == "blob"],
            partial=tree["truncated"],
        )
    if mode == "commit":
        if path:
            # Compare a merge once against the branch it landed on. Passing
            # -m to diff-tree would also count differences from every side.
            parents = git(path, "show", "-s", "--format=%P", sha).split()
            return dict(
                message=git(path, "show", "-s", "--format=%B", sha),
                parents=parents,
                author=git(path, "show", "-s", "--format=%an", sha),
                date=git(path, "show", "-s", "--format=%aI", sha),
                changes=[
                    "\t".join([st, *paths])
                    for st, paths in parse_changes(git_bytes(
                        path, "diff-tree", *SAFE_DIFF, "--root", "-r", "-z",
                        "--no-commit-id", "--name-status", *parents[:1], sha,
                    ))
                ],
            )
        c = api(f"{repo}/commits/{sha}?per_page=100")
        return dict(
            message=c["commit"]["message"],
            parents=[p["sha"] for p in c.get("parents") or []],
            author=c["commit"]["author"]["name"],
            date=c["commit"]["author"]["date"],
            changes=[f["status"] + "\t" + f["filename"] for f in c["files"]],
            partial=len(c["files"]) == 100,
        )
    if mode == "image" and IMAGE.search(file) and ".." not in file.split("/"):
        if path:
            size = int(git(path, "cat-file", "-s", sha + ":" + file))
            if size > 30000000:
                raise ValueError()
            return git_bytes(path, "cat-file", "blob", sha + ":" + file)
        return run(
            "gh",
            "api",
            repo + "/contents/" + quote(file) + "?ref=" + sha,
            "-H",
            "Accept: application/vnd.github.raw+json",
        )
    raise ValueError()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, obj, kind="application/json", status=200):
        buf = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        if self.path == "/":
            self.send_header("X-GTL-Mode", "demo" if catalog.get("demo") else "connected")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'",
        )
        self.send_header("Content-Length", str(len(buf)))
        self.end_headers()
        self.wfile.write(buf)

    def allowed(self):
        host = self.headers.get("Host")
        return (
            host in (f"127.0.0.1:{PORT}", f"localhost:{PORT}")
            and self.headers.get("Origin", "http://" + host) == "http://" + host
            and self.headers.get("Sec-Fetch-Site", "none") in ("none", "same-origin")
        )

    def do_POST(self):
        if not self.allowed() or self.headers.get("X-GTL") != "1":
            return self.send({}, status=403)
        if catalog.get("demo"):
            return self.send({}, status=403)
        if self.path == "/refresh":
            threading.Thread(target=refresh, daemon=True).start()
            scan()
            with graph_lock:
                graph_cache.clear()
            return self.send({})
        self.send({}, status=404)

    def do_GET(self):
        if not self.allowed() and not (
            urlsplit(self.path).path == "/"
            and self.headers.get("Host") in (f"127.0.0.1:{PORT}", f"localhost:{PORT}")
        ):
            return self.send({}, status=403)
        url = urlsplit(self.path)
        assets = {
            "/": ("index.html", "text/html"),
            "/trail.svg": ("trail.svg", "image/svg+xml"),
            "/app.js": ("app.js", "text/javascript"),
            "/atlas.js": ("atlas.js", "text/javascript"),
            "/trail-plan.js": ("trail-plan.js", "text/javascript"),
            "/landscape.js": ("landscape.js", "text/javascript"),
            "/atlas.css": ("atlas.css", "text/css"),
            "/vendor/three.min.js": ("vendor/three.min.js", "text/javascript"),
            "/graph.js": ("graph.js", "text/javascript"),
            "/style.css": ("style.css", "text/css"),
        }
        if url.path == "/favicon.ico":
            return self.send(b"", status=204)
        if url.path in assets:
            name, mime = assets[url.path]
            return self.send((ROOT / name).read_bytes(), mime + "; charset=utf-8")
        if url.path == "/data":
            return self.send(dict(snapshot(), syncing=sync_lock.locked()))
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        k = q.get("repo")
        if k not in catalog.get("repos", {}):
            return self.send({}, status=404)
        try:
            if url.path == "/terrain":
                return self.send(terrain_history(k))
            if url.path == "/graph":
                return self.send(analyze_repo(k, remote_compare=not catalog.get("demo")))
            if url.path not in {"/branches", "/working", "/workimage", "/diff",
                                "/history", "/tree", "/commit", "/image"}:
                return self.send({}, status=404)
            file = q.get("file", "")
            obj = details(
                k,
                q.get("sha", ""),
                url.path[1:],
                int(q.get("page", "0")),
                file,
                base=q.get("base", ""),
                wt=int(q.get("wt", "0")),
            )
            if isinstance(obj, bytes):
                return self.send(
                    obj, "image/" + Path(file).suffix[1:].lower().replace("jpg", "jpeg")
                )
            self.send(obj)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            self.send(
                dict(
                    error="Unable to load this revision. Check GitHub access and refresh."
                ),
                status=502,
            )


def loop():
    while True:
        scan()
        if time.time() - catalog.get("synced", 0) > 300:
            refresh()
        time.sleep(30)


class AtlasServer(ThreadingHTTPServer):
    # Browsers can request all map scripts, styles and data in one burst.
    request_queue_size = 32


def serve():
    with AtlasServer(("127.0.0.1", PORT), Handler) as httpd:
        print(f"GitTopoLog at http://127.0.0.1:{PORT}/  (Ctrl-C to stop)", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


def main():
    global catalog, local, scan_roots, PORT
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--demo", action="store_true", help="Explore fictional history offline")
    parser.add_argument("--scan", action="append", metavar="FOLDER",
                        help="Look for checkouts directly inside this folder (repeatable). "
                        "Replaces GTL_ROOTS and the default, the folder that contains GitTopoLog")
    args = parser.parse_args()
    os.umask(0o077)
    if args.demo:
        import demo

        # Separate browser storage and never inherit a Git worktree or config.
        PORT = int(os.getenv("GTL_PORT") or "8431")
        for key in list(os.environ):
            if key.startswith("GIT_"):
                del os.environ[key]
        os.environ.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
        with tempfile.TemporaryDirectory(prefix="gtl-demo-") as tmp:
            catalog, local = demo.build(Path(tmp), git)
            serve()
        return
    chosen = args.scan or [p for p in os.getenv("GTL_ROOTS", "").split(os.pathsep) if p]
    if chosen:
        scan_roots = [Path(p).expanduser().resolve() for p in chosen]
        for root in scan_roots:
            if not root.is_dir():
                parser.error(f"Scan folder not found: {root}")
    print("Scanning for checkouts in " + ", ".join(map(str, scan_roots)), flush=True)
    catalog = load_catalog()
    scan()
    threading.Thread(target=loop, daemon=True).start()
    serve()


if __name__ == "__main__":
    main()
