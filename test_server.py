import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import server


class Integration(unittest.TestCase):
    def test_repository_and_branch_data_exclude_sessions(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "demo"
            _init_repo(path)
            repo = dict(name="demo", default="main", branches={}, prs=[], count=1)
            with (
                patch.dict(server.local, {"demo/app": _build_local_entry(path)}, clear=True),
                patch.dict(server.catalog, {"repos": {"demo/app": repo}}, clear=True),
                patch.object(server, "graph_cache", server.OrderedDict()),
            ):
                snapshot = server.snapshot()
                graph = server.analyze_repo("demo/app", remote_compare=False)
                for obj in (snapshot, graph, graph["summary"], graph["branches"]["main"]):
                    self.assertNotIn("sessions", obj)
                self.assertNotIn("live", snapshot)

    def test_github_origins(self):
        self.assertEqual(server.slug("git@github.com:Me/Sample.git"), "me/sample")
        self.assertEqual(server.slug("https://github.com/Me/Sample"), "me/sample")
        self.assertEqual(server.slug("ssh://git@github.com/Me/Sample.git/"), "me/sample")
        self.assertEqual(server.slug("https://othergithub.com/Me/Sample"), "")
        self.assertEqual(server.slug("/work/github.com/Me/Sample"), "")

    def test_missing_or_incomplete_cache_starts_empty(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / "catalog.json"
            with patch.object(server, "CACHE", cache):
                self.assertEqual(server.load_catalog(), {})
                for value in ('{"repos":', '[]', '{"repos":null}'):
                    cache.write_text(value)
                    self.assertEqual(server.load_catalog(), {})

    def test_sync_does_not_log_cli_output(self):
        failure = subprocess.CalledProcessError(1, "gh", stderr=b"private details")
        with (
            patch.object(server, "api", side_effect=failure),
            patch.object(server, "error", ""),
            patch("builtins.print") as log,
        ):
            server.refresh()
            self.assertIn("GitHub sync failed", server.error)
            self.assertNotIn("private details", str(log.call_args_list))


def _git(cwd, *args):
    return subprocess.check_output(
        [
            "git",
            "-C",
            str(cwd),
            "-c",
            "user.name=GTL Test",
            "-c",
            "user.email=test@example.com",
            "-c",
            "commit.gpgsign=false",
            *args,
        ],
        stderr=subprocess.PIPE,
    ).decode(errors="replace").strip()


def _init_repo(path):
    subprocess.check_call(["git", "init", "-b", "main", str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    _git(path, "remote", "add", "origin", "https://github.com/acme/demo.git")
    (path / "README.md").write_text("hello\n")
    _git(path, "add", "README.md")
    _git(path, "commit", "-m", "Initial commit")


def _build_local_entry(repo_path):
    wts = server.parse_worktrees(repo_path)
    wt_by_branch = {w["branch"]: w["index"] for w in wts if w["branch"] and not w["bare"]}
    heads = {}
    for line in _git(
        repo_path,
        "for-each-ref",
        "--format=%(refname:short)%00%(objectname)%00%(committerdate:iso8601-strict)%00%(authorname)%00%(upstream:short)%00%(subject)",
        "refs/heads",
    ).splitlines():
        name, sha, date, author, upstream, msg = line.split("\0", 5)
        heads[name] = dict(
            oid=sha,
            committedDate=date,
            author=author,
            upstream=upstream or None,
            messageHeadline=msg,
            local=True,
            worktreeIndex=wt_by_branch.get(name),
        )
    return {"path": repo_path, "worktrees": wts, "heads": heads, "remotes": {}}


class GraphAnalysisTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        server.graph_cache.clear()

    def tearDown(self):
        self._tmp.cleanup()
        server.graph_cache.clear()

    def _run_analysis(self, repo_path, key="acme/demo"):
        entry = _build_local_entry(repo_path)
        cat = {
            "login": "acme",
            "repos": {
                key: {
                    "name": "demo",
                    "private": False,
                    "description": "",
                    "date": "2026-12-19T00:00:00Z",
                    "language": "Python",
                    "default": "main",
                    "branches": {},
                    "count": len(entry["heads"]),
                    "prs": [],
                }
            },
            "synced": 1797700000,
        }
        with (
            patch.dict(server.local, {key.lower(): entry}, clear=True),
            patch.dict(server.catalog, cat, clear=True),
        ):
            return server.analyze_repo(key, remote_compare=False)

    def test_worktrees_and_dirty_detection(self):
        repo = self.root / "demo"
        wt_dir = self.root / "demo-wt"
        _init_repo(repo)
        _git(repo, "worktree", "add", "-b", "feat/wt", str(wt_dir))
        (wt_dir / "README.md").write_text("changed\n")
        (wt_dir / "screenshots").mkdir()
        (wt_dir / "screenshots" / "preview.png").write_bytes(b"\x89PNG\r\n\x1a\n")

        entry = _build_local_entry(repo)
        self.assertEqual(len(entry["worktrees"]), 2)
        wt = next(w for w in entry["worktrees"] if w["branch"] == "feat/wt")
        self.assertFalse(wt["dirty"]["clean"])
        self.assertEqual(wt["dirty"]["modified"], 1)
        self.assertEqual(wt["dirty"]["untracked"], 1)

        imgs = server.all_working_images(entry)
        self.assertEqual(len(imgs), 1)
        self.assertEqual(imgs[0]["branch"], "feat/wt")
        self.assertEqual(imgs[0]["file"], "screenshots/preview.png")

    def test_containment_ancestor_and_same_tip(self):
        repo = self.root / "demo"
        _init_repo(repo)

        # feat/merged -> merged into main
        _git(repo, "checkout", "-b", "feat/merged")
        (repo / "m.txt").write_text("m\n")
        _git(repo, "add", "m.txt")
        _git(repo, "commit", "-m", "Merged work")
        _git(repo, "checkout", "main")
        _git(repo, "merge", "--no-ff", "feat/merged", "-m", "Merge feat/merged")

        # feat/same -> same tip as main
        _git(repo, "branch", "feat/same", "main")

        # feat/child -> merged into feat/parent (not in main)
        _git(repo, "checkout", "-b", "feat/parent")
        (repo / "p.txt").write_text("p\n")
        _git(repo, "add", "p.txt")
        _git(repo, "commit", "-m", "Parent work")
        _git(repo, "checkout", "-b", "feat/child")
        (repo / "c.txt").write_text("c\n")
        _git(repo, "add", "c.txt")
        _git(repo, "commit", "-m", "Child work")
        _git(repo, "checkout", "feat/parent")
        _git(repo, "merge", "--no-ff", "feat/child", "-m", "Merge child into parent")
        _git(repo, "checkout", "main")

        g = self._run_analysis(repo)
        bs = g["branches"]
        self.assertEqual(bs["feat/merged"]["status"], "merged")
        self.assertTrue(any(c["branch"] == "main" and c["kind"] == "ancestor" for c in bs["feat/merged"]["containedBy"]))

        self.assertEqual(bs["feat/same"]["status"], "merged")
        self.assertTrue(any(c["branch"] == "main" and c["kind"] == "same-tip" for c in bs["feat/same"]["containedBy"]))

        self.assertEqual(bs["feat/child"]["status"], "contained")
        self.assertTrue(any(c["branch"] == "feat/parent" and c["kind"] == "ancestor" for c in bs["feat/child"]["containedBy"]))

        self.assertEqual(bs["feat/parent"]["status"], "active")
        self.assertTrue(any(c["branch"] == "feat/child" for c in bs["feat/parent"]["contains"]))

    def test_squash_merge_and_cherry_pick_detection(self):
        repo = self.root / "demo"
        _init_repo(repo)

        # codex/feature -> squash-merged onto main
        _git(repo, "checkout", "-b", "codex/feature")
        (repo / "app.txt").write_text("v1\n")
        _git(repo, "add", "app.txt")
        _git(repo, "commit", "-m", "Add feature")
        _git(repo, "checkout", "main")
        _git(repo, "merge", "--squash", "codex/feature")
        _git(repo, "commit", "-m", "Add feature (#42)")

        # codex/cherry -> cherry-picked onto diverged main
        _git(repo, "checkout", "-b", "codex/cherry")
        (repo / "cherry.txt").write_text("cherry\n")
        _git(repo, "add", "cherry.txt")
        _git(repo, "commit", "-m", "Add cherry")
        cherry_sha = _git(repo, "rev-parse", "HEAD")
        _git(repo, "checkout", "main")
        (repo / "other.txt").write_text("other\n")
        _git(repo, "add", "other.txt")
        _git(repo, "commit", "-m", "Later commit")
        _git(repo, "cherry-pick", cherry_sha)

        g = self._run_analysis(repo)
        bs = g["branches"]
        self.assertEqual(bs["codex/feature"]["status"], "squash-merged")
        self.assertTrue(any(c["branch"] == "main" for c in bs["codex/feature"]["containedBy"]))
        self.assertEqual(bs["codex/cherry"]["status"], "squash-merged")
        self.assertTrue(any(c["branch"] == "main" for c in bs["codex/cherry"]["containedBy"]))

    def test_duplicate_diff_and_file_overlap(self):
        repo = self.root / "demo"
        _init_repo(repo)

        _git(repo, "checkout", "-b", "agent/a")
        (repo / "shared.py").write_text("a = 1\n")
        (repo / "common.py").write_text("c = 1\n")
        _git(repo, "add", "shared.py", "common.py")
        _git(repo, "commit", "-m", "Agent A edits")

        _git(repo, "checkout", "main")
        _git(repo, "checkout", "-b", "agent/b")
        (repo / "shared.py").write_text("a = 2\n")
        (repo / "common.py").write_text("c = 2\n")
        (repo / "unique_b.py").write_text("b = 1\n")
        _git(repo, "add", "shared.py", "common.py", "unique_b.py")
        _git(repo, "commit", "-m", "Agent B edits")

        _git(repo, "checkout", "main")
        _git(repo, "checkout", "-b", "agent/dup")
        (repo / "shared.py").write_text("a = 1\n")
        (repo / "common.py").write_text("c = 1\n")
        _git(repo, "add", "shared.py", "common.py")
        _git(repo, "commit", "-m", "Duplicate of A")
        _git(repo, "checkout", "main")

        g = self._run_analysis(repo)
        bs = g["branches"]
        ov = next((o for o in bs["agent/a"]["overlaps"] if o["branch"] == "agent/b"), None)
        self.assertIsNotNone(ov)
        self.assertIn("shared.py", ov["sharedFiles"])
        self.assertIn("common.py", ov["sharedFiles"])

        self.assertTrue(
            any(d["branch"] == "agent/a" and d["kind"] == "patch-equivalent" for d in bs["agent/dup"]["duplicates"])
        )

    def test_orphan_branch_and_dag_parents(self):
        repo = self.root / "demo"
        _init_repo(repo)
        _git(repo, "checkout", "-b", "feat/x")
        (repo / "x.txt").write_text("x\n")
        _git(repo, "add", "x.txt")
        _git(repo, "commit", "-m", "X commit")
        _git(repo, "checkout", "main")
        _git(repo, "merge", "--no-ff", "feat/x", "-m", "Merge X")

        _git(repo, "checkout", "--orphan", "orphan-docs")
        _git(repo, "rm", "-rf", ".")
        (repo / "docs.md").write_text("orphan\n")
        _git(repo, "add", "docs.md")
        _git(repo, "commit", "-m", "Orphan root")
        _git(repo, "checkout", "main")

        g = self._run_analysis(repo)
        self.assertTrue(g["branches"]["orphan-docs"]["isOrphan"])
        self.assertIsNone(g["branches"]["orphan-docs"]["mergeBase"])
        self.assertTrue(any(c["isMerge"] for c in g["commits"]))

    def test_remote_only_heuristic_analysis(self):
        key = "acme/remote-only"
        cat = {
            "login": "acme",
            "repos": {
                key: {
                    "name": "remote-only",
                    "private": False,
                    "description": "",
                    "date": "2026-12-19T00:00:00Z",
                    "language": "TS",
                    "default": "main",
                    "branches": {
                        "main": {
                            "oid": "a" * 40,
                            "messageHeadline": "Refine copy (#18)",
                            "committedDate": "2026-12-18T12:00:00Z",
                        },
                        "codex/same": {
                            "oid": "a" * 40,
                            "messageHeadline": "Refine copy (#18)",
                            "committedDate": "2026-12-18T12:00:00Z",
                        },
                        "codex/squash": {
                            "oid": "b" * 40,
                            "messageHeadline": "Refine copy",
                            "committedDate": "2026-12-18T10:00:00Z",
                        },
                    },
                    "count": 3,
                    "prs": [],
                }
            },
            "synced": 1797700000,
        }
        with (
            patch.dict(server.local, {}, clear=True),
            patch.dict(server.catalog, cat, clear=True),
        ):
            g = server.analyze_repo(key, remote_compare=False)
        self.assertEqual(g["branches"]["codex/same"]["status"], "merged")
        # A matching title suggests a comparison, but never counts as a merge.
        squash = g["branches"]["codex/squash"]
        self.assertNotIn(squash["status"], ("merged", "squash-merged", "contained"))
        self.assertEqual(squash["similarTitle"]["branch"], "main")
        self.assertIsNone(squash["ahead"])


class ScanTests(unittest.TestCase):
    """Run the real scan over checkouts in a temporary folder."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        for name, value in (
            ("scan_roots", [self.root]),
            ("local", {}),
            ("alternates", {}),
            ("catalog", {}),
            ("graph_cache", server.OrderedDict()),
        ):
            patcher = patch.object(server, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        offline = patch.object(server, "api", side_effect=OSError("offline"))
        offline.start()
        self.addCleanup(offline.stop)

    def repo(self, name="demo"):
        path = self.root / name
        _init_repo(path)
        return path

    def commit(self, repo, file, title, content="new\n"):
        target = repo / file
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content)
        _git(repo, "add", "-A")
        _git(repo, "commit", "-m", title)

    def scan(self, key="acme/demo"):
        server.scan()
        server.catalog = {"login": "acme", "synced": 1, "repos": {key: {
            "name": "demo", "default": "main", "branches": {}, "prs": [], "count": 1}}}
        return server.analyze_repo(key, remote_compare=False)

    def test_checkout_config_cannot_run_programs(self):
        repo = self.repo()
        self.commit(repo, ".gitattributes", "Attributes", "*.md diff=x filter=x\n")
        _git(repo, "checkout", "-b", "work")
        self.commit(repo, "README.md", "Edit the readme", "edited\n")
        markers = self.root / "ran"
        markers.mkdir()
        trap = self.root / "trap.sh"
        trap.write_text(f'#!/bin/sh\ntouch "{markers}/$1"\ncat\n')
        trap.chmod(0o755)
        for key, name in (
            ("core.fsmonitor", "fsmonitor"),
            ("diff.external", "external"),
            ("diff.x.command", "driver"),
            ("diff.x.textconv", "textconv"),
            ("filter.x.clean", "clean"),
            ("filter.x.process", "process"),
        ):
            _git(repo, "config", key, f"{trap} {name}")
        gpg = self.root / "gpg.sh"
        gpg.write_text(f'#!/bin/sh\ntouch "{markers}/gpg"\n')
        gpg.chmod(0o755)
        _git(repo, "config", "log.showSignature", "true")
        _git(repo, "config", "gpg.program", str(gpg))
        hook = repo / ".git/hooks/post-index-change"
        hook.parent.mkdir(exist_ok=True)
        hook.write_text(f'#!/bin/sh\ntouch "{markers}/hook"\n')
        hook.chmod(0o755)
        (repo / "README.md").write_text("EDITED\n")  # Same size, so Git must read it.

        graph = self.scan()
        sha = graph["branches"]["work"]["oid"]
        base = graph["branches"]["main"]["oid"]
        for mode in ("history", "tree", "commit", "diff"):
            server.details("acme/demo", sha, mode, 0, "", base=base)
        server.terrain_history("acme/demo")
        self.assertEqual([p.name for p in markers.iterdir()], [])
        self.assertEqual(graph["worktrees"][0]["dirty"]["modified"], 1)

        # Git cannot override this name on the command line, so skip the status.
        _git(repo, "config", "filter.a=b.clean", f"{trap} equals")
        server.scan()
        self.assertIsNone(server.local["acme/demo"]["worktrees"][0]["dirty"]["clean"])
        self.assertEqual([p.name for p in markers.iterdir()], [])

    def test_unmerged_work_is_never_reported_as_merged(self):
        repo = self.repo()
        for branch, file in (("same-title", "only-here.py"), ("odd-name", 'we"ird\té.txt'),
                             ("magic-name", ":(exclude)x")):
            _git(repo, "checkout", "-b", branch, "main")
            self.commit(repo, file, "Update dependencies" if branch == "same-title" else "Add " + branch)
        _git(repo, "checkout", "main")
        self.commit(repo, "other.txt", "Update dependencies (#9)")
        branches = self.scan()["branches"]
        for name in ("same-title", "odd-name", "magic-name"):
            self.assertEqual(branches[name]["status"], "active", name)
            self.assertEqual(branches[name]["containedBy"], [], name)
        self.assertEqual(branches["same-title"]["similarTitle"]["branch"], "main")
        self.assertEqual(branches["odd-name"]["changedFiles"][0]["path"], 'we"ird\té.txt')

    def test_matching_file_contents_still_count_as_merged(self):
        repo = self.repo()
        _git(repo, "checkout", "-b", "work")
        self.commit(repo, "a.txt", "First half", "one\n")
        self.commit(repo, "a.txt", "Second half", "two\n")
        _git(repo, "checkout", "main")
        self.commit(repo, "a.txt", "Different route", "other\n")
        self.commit(repo, "a.txt", "Same destination", "two\n")
        self.assertEqual(self.scan()["branches"]["work"]["status"], "squash-merged")

    def test_branches_beyond_the_limit_are_not_compared(self):
        repo = self.repo()
        tree = _git(repo, "rev-parse", "HEAD^{tree}")
        for i in range(65):
            sha = _git(repo, "commit-tree", tree, "-p", "HEAD", "-m", f"Change number {i}")
            _git(repo, "branch", f"b{i}", sha)
        branches = self.scan()["branches"]
        skipped = [b for b in branches.values() if not b["compared"]]
        self.assertEqual(len(skipped), 6)
        self.assertTrue(all(b["ahead"] is None and b["behind"] is None for b in skipped))

    def test_unreadable_status_is_unknown(self):
        repo = self.repo()
        (repo / ".git/index").write_text("junk")
        graph = self.scan()
        self.assertIsNone(graph["worktrees"][0]["dirty"]["clean"])
        self.assertEqual(graph["summary"]["dirtyWorktrees"], 0)

    def test_unpushed_branches_in_two_clones(self):
        first = self.repo("one")
        second = self.root / "two"
        _git(self.root, "clone", str(first), str(second))
        _git(second, "remote", "set-url", "origin", "https://github.com/acme/demo.git")
        for repo, branch in ((first, "in-one"), (second, "in-two")):
            _git(repo, "checkout", "-b", branch)
            self.commit(repo, branch, "Work " + branch)
        graph = self.scan()
        for name in ("in-one", "in-two"):
            b = graph["branches"][name]
            self.assertEqual((b["ahead"], b["behind"]), (1, 0), name)
            rows = server.details("acme/demo", b["oid"], "history", 0, "")
            self.assertEqual(rows[0][3], "Work " + name)

    def test_partial_clone_is_left_untouched(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "source"
            _init_repo(source)
            _git(source, "config", "uploadpack.allowFilter", "true")
            _git(source, "checkout", "-b", "work")
            self.commit(source, "new.txt", "Add a file")
            clone = self.root / "partial"
            _git(self.root, "clone", "--filter=blob:none", "--no-checkout", source.as_uri(), str(clone))
            objects = lambda: sorted(p for p in (clone / ".git/objects").rglob("*") if p.is_file())
            before = objects()
            # The origin stays reachable, so an accidental fetch would succeed.
            with patch.object(server, "slug", return_value="acme/demo"):
                graph = self.scan()
            self.assertEqual(objects(), before)
            self.assertEqual(graph["branches"]["work"]["changedFiles"],
                             [{"status": "A", "path": "new.txt"}])

    def test_accented_screenshots_and_unusual_titles(self):
        repo = self.repo()
        self.commit(repo, "a.txt", "left\u2028right")
        (repo / "screenshots").mkdir()
        (repo / "screenshots/café.jpg").write_bytes(b"image")
        graph = self.scan()
        self.assertEqual([i["file"] for i in graph["workingImages"]], ["screenshots/café.jpg"])
        self.assertEqual(server.details("acme/demo", "", "workimage", 0, "screenshots/café.jpg"), b"image")
        rows = server.details("acme/demo", graph["branches"]["main"]["oid"], "history", 0, "")
        self.assertEqual([r[3] for r in rows], ["left\u2028right", "Initial commit"])


class SyncTests(unittest.TestCase):
    def test_one_blocked_organization_does_not_stop_the_sync(self):
        good = dict(nameWithOwner="acme/demo", isPrivate=False, description="", pushedAt="",
                    primaryLanguage=None, defaultBranchRef=None, refs=dict(totalCount=0, nodes=[]),
                    pullRequests=dict(nodes=[None]))
        body = {"errors": [{"message": "SAML"}], "data": {"viewer": {"login": "acme", "repositories": {
            "pageInfo": {"hasNextPage": False}, "nodes": [None, good]}}}}
        failure = subprocess.CalledProcessError(1, "gh", output=json.dumps(body).encode())
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(server, "CACHE", Path(tmp) / "cache.json"),
            patch.object(server, "catalog", {}),
            patch.object(server, "error", ""),
            patch.object(server, "run", side_effect=failure),
        ):
            server.refresh()
            self.assertEqual(list(server.catalog["repos"]), ["acme/demo"])
            self.assertIn("could not be read", server.error)


class TerrainHistory(unittest.TestCase):
    def test_shared_checkpoints_and_sync_from_main_keep_the_original_fork(self):
        parents = {"root": [], "main": ["root"], "first": ["root"],
                   "second": ["first"], "sync": ["second", "main"],
                   "sibling": ["first"]}
        commits = {k: dict(id=k, parents=v, title=k) for k, v in parents.items()}
        data = server.terrain_story(
            {"main": "main", "old": "first", "alias": "first", "new": "sync",
             "other": "sibling"}, "main", commits, {})
        self.assertEqual(len(data["forks"]), 2)
        long, short = data["forks"]
        self.assertEqual((long["start"], long["via"]), (0, "root"))
        self.assertEqual(long["ids"], ["first", "second", "sync"])
        self.assertEqual(long["refs"][0]["names"], ["alias", "old"])
        self.assertEqual((short["via"], short["ids"]), ("first", ["sibling"]))
        self.assertIsNone(long["end"])

    def test_one_continuing_line_can_return_more_than_once(self):
        parents = {"a": [], "b": ["a"], "c": ["b"], "d": ["c"],
                   "m1": ["a", "b"], "m2": ["m1", "c"]}
        commits = {k: dict(id=k, parents=v, title=k) for k, v in parents.items()}
        data = server.terrain_story(
            {"main": "m2", "early": "b", "current": "d"}, "main", commits, {})
        line, = data["forks"]
        self.assertEqual(line["joins"], [{"id": "b", "end": 1}, {"id": "c", "end": 2}])
        self.assertEqual([r["merged"] for r in line["refs"]], [1, None])
        self.assertEqual(data["trunk"][1]["subject"], "b")

    def test_real_fork_merged_branch_aliases_and_tag(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sample"
            _init_repo(path)
            _git(path, "tag", "v1")
            _git(path, "checkout", "-b", "feature")
            _git(path, "commit", "--allow-empty", "-m", "New feature")
            _git(path, "branch", "copy")
            _git(path, "checkout", "main")
            _git(path, "commit", "--allow-empty", "-m", "Merge is only a word here")
            _git(path, "merge", "--no-ff", "feature", "-m", "Bring it together")
            _git(path, "branch", "at-tip")
            _git(path, "checkout", "-b", "unmerged")
            _git(path, "commit", "--allow-empty", "-m", "Still in progress")
            repo = dict(default="main", branches={})
            with patch.dict(server.local, {"a/demo": _build_local_entry(path)}), patch.dict(
                server.catalog, {"repos": {"a/demo": repo}}
            ):
                data = server.terrain_history("a/demo")
            self.assertFalse(data["incomplete"])
            self.assertEqual(data["trunk"][0]["tags"], ["v1"])
            self.assertEqual(data["trunk"][-1]["refs"], ["at-tip"])
            merged, open_branch = data["forks"]
            self.assertEqual(set(merged["names"]), {"feature", "copy"})
            self.assertEqual((merged["start"], merged["end"]), (0, 2))
            self.assertEqual((open_branch["start"], open_branch["end"]), (2, None))
            self.assertEqual(_git(path, "branch", "--show-current"), "unmerged")

    def test_missing_ancestry_does_not_create_a_fork(self):
        data = server.terrain_story(
            {"main": "a", "lost": "b"}, "main",
            {"a": {"id": "a", "parents": ["older"]},
             "b": {"id": "b", "parents": ["missing"]}}, {})
        self.assertTrue(data["incomplete"])
        self.assertEqual(data["forks"], [])
        self.assertEqual(data["trunk"][0]["parents"], ["older"])

    def test_deleted_branch_still_has_a_bridge(self):
        data = server.terrain_story(
            {"main": "merge"}, "main",
            {"merge": {"id": "merge", "parents": ["a", "b"], "title": "Joined"},
             "a": {"id": "a", "parents": []},
             "b": {"id": "b", "parents": ["a"]}}, {})
        self.assertEqual(data["forks"][0]["names"], [])
        self.assertEqual(data["forks"][0]["end"], 1)



class OfflineDemo(unittest.TestCase):
    def test_real_history_and_first_parent_file_counts(self):
        import demo

        with tempfile.TemporaryDirectory() as tmp:
            catalog, local = demo.build(Path(tmp), server.git)
            with (
                patch.object(server, "catalog", catalog),
                patch.object(server, "local", local),
                patch.object(server, "graph_cache", server.OrderedDict()),
            ):
                k = "demo/wayfinder"
                self.assertEqual(list(server.snapshot()["repos"]), [k])
                self.assertEqual(server.analyze_repo(k)["summary"]["merged"], 2)
                trunk = server.terrain_history(k)["trunk"]
                self.assertIn(["v1.0"], [c["tags"] for c in trunk])
                merges = [c for c in trunk if len(c["parents"]) == 2]
                self.assertEqual(len(merges), 2)
                for commit, change in (
                    (trunk[0], "A\tguide.md"),
                    (merges[0], "A\tcache.md"),
                    (merges[1], "A\tsprings.md"),
                    (trunk[-1], "M\tguide.md"),
                ):
                    result = server.details(k, commit["id"], "commit", 0, "")
                    self.assertEqual(result["changes"], [change])
                with (
                    patch.object(server, "_local_commit_exists", return_value=False),
                    patch.object(subprocess, "check_output") as execute,
                ):
                    with self.assertRaisesRegex(ValueError, "offline"):
                        server.details(k, "0" * 40, "image", 0, "missing.png")
                    execute.assert_not_called()

    def test_demo_skips_real_data_and_sync(self):
        with (
            patch("sys.argv", ["server.py", "--demo"]),
            patch.dict(server.os.environ, {"GIT_DIR": "unused"}),
            patch.object(server, "catalog", {}),
            patch.object(server, "local", {}),
            patch.object(server, "PORT", 8430),
            patch.object(server, "scan") as scan,
            patch.object(server, "load_catalog") as load,
            patch.object(server, "refresh") as sync,
            patch.object(server, "serve") as serve,
            patch.object(server.os, "umask"),
        ):
            server.main()
            self.assertTrue(server.catalog["demo"])
            self.assertNotIn("GIT_DIR", server.os.environ)
            serve.assert_called_once()
            scan.assert_not_called()
            load.assert_not_called()
            sync.assert_not_called()
