/* GitTopoLog SPA Controller: Repo Directory, Studio Workspace, Inspector Drawer */
(() => {
  const $ = (s) => document.querySelector(s);
  const view = $("#view");
  const searchInput = $("#search");
  const lightbox = $("#lightbox");

  const icons = {
    branch: "M6 3v12m0 0a3 3 0 1 0 .01 0M18 3a3 3 0 1 0 .01 0M18 9q0 7-10 7",
    sync: "M20 10a8 8 0 0 0-14-4L3 9m0-6v6h6m-5 5a8 8 0 0 0 14 4l3-3m0 6v-6h-6",
    search: "M10 3a7 7 0 1 0 .01 0M15 15l6 6",
    right: "M9 6l6 6-6 6",
    left: "M15 6l-6 6 6 6",
    external: "M13 4h7v7m0-7L9 15M9 5H4v15h15v-5",
    close: "M6 6l12 12M6 18L18 6",
    lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3",
    copy: "M9 9h11v11H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
    focus: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
  };

  const icon = (name, size = 15) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;

  const esc = (t) =>
    String(t ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");

  const age = (d) => {
    if (!d) return "";
    const t = Math.max(
      0,
      (Date.now() - new Date(typeof d === "number" ? d * 1000 : d)) / 1000,
    );
    return t < 60
      ? "now"
      : t < 3600
        ? Math.floor(t / 60) + "m"
        : t < 86400
          ? Math.floor(t / 3600) + "h"
          : t < 31536000
            ? Math.floor(t / 86400) + "d"
            : Math.floor(t / 31536000) + "y";
  };

  const count = (n, label) =>
    n + " " + label + (n === 1 ? "" : label === "branch" ? "es" : "s");

  const pill = (text, cls = "") =>
    `<span class="pill ${cls}">${esc(text)}</span>`;

  const ext = (href, label, cls = "btn") =>
    data?.demo ? "" : `<a class="${cls}" target="_blank" rel="noopener noreferrer" href="${esc(href)}">${esc(label)}${icon("external", 13)}</a>`;

  let data = null;
  let mode = window.TrailAtlas ? "atlas" : "repos";
  let atlas = null;
  let repoKey = "";
  let groupMode = "topology"; // topology | status | prefix
  let selectedBranch = "";
  let selectedCommit = "";
  let inspTab = "commits"; // commits | changes | screenshots | files | activity
  let dirFilter = "all"; // all | multi | local
  let dirSort = "pushed"; // pushed | branches | name
  let repoFilters = {
    hideMerged: false,
    onlyWorktrees: false,
    onlyOverlaps: false,
    onlyScreenshots: false,
  };

  let graphData = null;
  let canvas = null;
  let lbGallery = [];
  let lbIndex = 0;
  let toastTimer = null;
  let renderRev = 0;
  const memo = new Map();

  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.style.display = "block";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.style.display = "none"), 3600);
  }

  async function get(path, opt) {
    const r = await fetch(path, opt);
    const obj = await r.json();
    if (!r.ok) throw Error(obj.error || "Request failed");
    return obj;
  }

  const urlFor = (route, args = {}) =>
    "/" + route + "?" + new URLSearchParams({ repo: repoKey, ...args });

  async function read(route, args = {}) {
    const u = urlFor(route, args);
    if (!memo.has(u)) {
      memo.set(
        u,
        get(u).catch((e) => {
          memo.delete(u);
          throw e;
        }),
      );
    }
    return memo.get(u);
  }

  function matchesSearch(...vals) {
    const q = searchInput.value.trim().toLowerCase();
    if (!q) return true;
    return vals.join(" ").toLowerCase().includes(q);
  }

  function updateHeader() {
    document.body.classList.toggle("atlas-mode", mode === "atlas");
    const nav = $("#nav");
    const crumb = $("#crumb");
    if (mode === "repo" && repoKey && data?.repos[repoKey]) {
      nav.innerHTML = "";
      const r = data.repos[repoKey];
      crumb.innerHTML = `
        <button data-act="trailRoute" data-repo="${esc(repoKey)}">Route</button>
        ${icon("right", 13)}
        <button data-act="repos">Repositories</button>
        ${icon("right", 13)}
        <button data-act="clearSelection" title="${esc(repoKey)}">${esc(r.name)}</button>
      `;
      document.title = `${r.name} · GitTopoLog`;
      searchInput.placeholder = "Filter branches, commits, worktrees…";
    } else {
      crumb.innerHTML = "";
      nav.innerHTML = `
        <button data-act="atlas" class="${mode === "atlas" ? "active" : ""}">Trail Atlas</button>
        <button data-act="repos" class="${mode === "repos" ? "active" : ""}">Repositories <span class="nav-badge">${Object.keys(data?.repos || {}).length}</span></button>
      `;
      document.title = mode === "atlas" ? "GitTopoLog · Trail Atlas" : "GitTopoLog · Branch & Repository Explorer";
      searchInput.placeholder = mode === "atlas" ? "Find a project…" : "Search repositories, branches…";
    }
    $("#demo-label").hidden = !data?.demo;
    $("#sync").hidden = !!data?.demo;
    $("#sync").title =
      data?.error ||
      (data?.synced
        ? "Synced " + new Date(data.synced * 1000).toLocaleTimeString()
        : "Refresh");
  }

  function saveHash() {
    const q = new URLSearchParams({ view: mode });
    if (mode === "repo" && repoKey) {
      q.set("repo", repoKey);
      q.set("group", groupMode);
      if (selectedBranch) q.set("branch", selectedBranch);
      if (inspTab && inspTab !== "commits") q.set("tab", inspTab);
    }
    if (mode === "atlas" && atlas) atlas.save(q);
    const target = "#" + q.toString();
    if (location.hash !== target) {
      history.pushState(null, "", target);
    }
  }

  function applyHash() {
    if (!data) return;
    const q = new URLSearchParams(location.hash.slice(1));
    const v = q.get("view");
    searchInput.value = "";
    const r = q.get("repo");
    if (v === "repo" && r && Object.hasOwn(data.repos, r)) {
      mode = "repo";
      repoKey = r;
      groupMode = ["topology", "status", "prefix"].includes(q.get("group"))
        ? q.get("group")
        : "topology";
      selectedBranch = q.get("branch") || "";
      selectedCommit = "";
      inspTab = ["commits", "changes", "screenshots", "files", "activity"].includes(
        q.get("tab"),
      )
        ? q.get("tab")
        : "commits";
    } else if ((!v || v === "atlas") && window.TrailAtlas) {
      mode = "atlas";
      repoKey = selectedBranch = selectedCommit = "";
      atlas?.restore(q);
    } else {
      mode = "repos";
      repoKey = "";
      selectedBranch = "";
      selectedCommit = "";
    }
    render();
  }

  function renderPullCard(k, p) {
    return `
      <div class="card">
        <div class="card-top">
          <span class="mono" style="font-size:12px;color:var(--text-2)">${esc(k)} / ${esc(p.headRefName)}</span>
          ${pill(p.isDraft ? "Draft" : "Open PR", "violet")}
        </div>
        <h3>${esc(p.title)}</h3>
        <div class="card-actions">
          <button class="btn" data-act="openRepoBranch" data-repo="${esc(k)}" data-branch="${esc(p.headRefName)}">${icon("branch", 14)} Explore branch</button>
          ${ext(p.url, "View pull request")}
        </div>
      </div>
    `;
  }

  function renderDirectory() {
    view.classList.remove("studio-mode");
    const allKeys = Object.keys(data.repos);
    const filtered = allKeys.filter((k) => {
      const r = data.repos[k];
      if (dirFilter === "multi" && r.count < 2) return false;
      if (dirFilter === "local" && !r.local) return false;
      return matchesSearch(
        k,
        r.description,
        r.language,
        ...Object.keys(r.branches || {}),
        ...(r.worktrees || []).map((w) => w.name),
      );
    });

    filtered.sort((a, b) => {
      const ra = data.repos[a];
      const rb = data.repos[b];
      if (dirSort === "branches") {
        return rb.count - ra.count || Date.parse(rb.date) - Date.parse(ra.date);
      }
      if (dirSort === "name") {
        return ra.name.localeCompare(rb.name);
      }
      return Date.parse(rb.date) - Date.parse(ra.date);
    });

    const rowsHtml = filtered
      .map((k) => {
        const r = data.repos[k];
        const [owner, name] = k.split("/");
        const wtCount = (r.worktrees || []).length;
        const dirty = r.dirtyCount || 0;

        const telemetry = [];
        if (wtCount > 0) {
          telemetry.push(
            `<span class="pill ${dirty ? "amber" : "cyan"}">${wtCount} WT${dirty ? ` · ${dirty} dirty` : ""}</span>`,
          );
        }
        telemetry.push(
          `<span class="pill">${count(r.count, "branch")}</span>`,
        );
        if (r.sameAsDefault > 0) {
          telemetry.push(
            `<span class="pill teal">${r.sameAsDefault} same as default</span>`,
          );
        }
        if (r.prs?.length) {
          telemetry.push(
            `<span class="pill violet">${count(r.prs.length, "PR")}</span>`,
          );
        }

        return `
          <button class="repo-row" data-act="openRepo" data-val="${esc(k)}">
            <div class="repo-main">
              <div class="repo-title">
                ${owner !== data.login ? `<span class="repo-owner">${esc(owner)}/</span>` : ""}
                <span class="repo-name cut">${esc(name)}</span>
                ${r.private ? `<span style="color:var(--muted)" title="Private">${icon("lock", 12)}</span>` : ""}
                ${r.language ? `<span class="pill muted">${esc(r.language)}</span>` : ""}
              </div>
              ${r.description ? `<div class="repo-desc cut">${esc(r.description)}</div>` : ""}
            </div>
            <div class="repo-telemetry">
              ${telemetry.join("")}
              <span class="repo-age">${age(r.date)}</span>
            </div>
          </button>
        `;
      })
      .join("");

    view.innerHTML = `
      <div class="page">
        <div class="page-head">
          <div>
            <h1>Repositories</h1>
            <p>Explore branches, worktrees, and shared changes in each repository.</p>
          </div>
        </div>
        <div class="dir-controls">
          <div class="chip-group">
            ${[
              ["all", "All"],
              ["multi", "Multi-branch"],
              ["local", "Worktrees / Local"],
            ]
              .map(
                ([id, label]) =>
                  `<button class="chip ${dirFilter === id ? "active" : ""}" data-act="dirFilter" data-val="${id}">${label}</button>`,
              )
              .join("")}
          </div>
          <label class="sort-wrap">
            <span>Sort</span>
            <select id="dir-sort">
              <option value="branches" ${dirSort === "branches" ? "selected" : ""}>Most branches</option>
              <option value="pushed" ${dirSort === "pushed" ? "selected" : ""}>Recently pushed</option>
              <option value="name" ${dirSort === "name" ? "selected" : ""}>Name</option>
            </select>
          </label>
        </div>
        <div class="repo-list">${rowsHtml || `<div class="empty-state">No matching repositories</div>`}</div>
      </div>
    `;

    $("#dir-sort").addEventListener("change", (e) => {
      dirSort = e.target.value;
      renderDirectory();
    });
  }

  async function renderRepoStudio(rev, preserveViewport = false) {
    view.classList.add("studio-mode");
    const needsShell = !view.querySelector(".studio-bar");
    if (needsShell) {
      view.innerHTML = `
        <div class="studio-bar"></div>
        <div class="studio-body">
          <div class="canvas-stage" data-lod="standard"><div class="empty-state">Analyzing branches, worktrees &amp; containment…</div></div>
          <aside class="inspector hidden"></aside>
        </div>
      `;
      canvas = null;
    }

    try {
      const g = await read("graph");
      if (rev !== renderRev || mode !== "repo") return;
      const prevRepo = graphData?.repo;
      graphData = g;
      if (selectedBranch && !g.branches[selectedBranch]) {
        selectedBranch = "";
        selectedCommit = "";
      }

      renderStudioBar();
      const stage = view.querySelector(".canvas-stage");
      if (!canvas) {
        canvas = new window.BranchCanvas(stage, {
          onSelectBranch: (bName) => {
            selectedBranch = bName;
            selectedCommit = "";
            canvas.setSelectedBranch(bName);
            renderInspector();
            saveHash();
          },
          onSelectCommit: (bName, sha) => {
            if (bName) selectedBranch = bName;
            selectedCommit = sha;
            canvas.setSelectedBranch(selectedBranch);
            renderInspector();
            saveHash();
          },
          onOpenPhoto: (src, title, gallery) => {
            openLightbox(src, title, gallery);
          },
        });
      }

      // The inspector consumes layout width. Size the graph after it opens.
      renderInspector();
      canvas.setData(g, {
        groupMode,
        selectedBranch,
        filterQuery: searchInput.value,
        filters: repoFilters,
        preserveViewport: preserveViewport && prevRepo === g.repo,
      });

      if (selectedBranch && !preserveViewport && canvas.scale < 0.7)
        canvas.focusBranch(selectedBranch, 1.0);
    } catch (e) {
      if (rev !== renderRev) return;
      const stage = view.querySelector(".canvas-stage");
      if (stage) stage.innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
    }
  }

  function renderStudioBar() {
    const bar = view.querySelector(".studio-bar");
    if (!bar || !graphData) return;
    const s = graphData.summary || {};
    const containedTotal = (s.merged || 0) + (s.squashMerged || 0) + (s.contained || 0);
    const overlapTotal = (s.overlapping || 0) + (s.duplicate || 0);

    bar.innerHTML = `
      <div class="studio-left">
        <div class="segmented" role="group" aria-label="Group branches">
          <button data-act="groupMode" data-val="topology" class="${groupMode === "topology" ? "active" : ""}">Topology</button>
          <button data-act="groupMode" data-val="status" class="${groupMode === "status" ? "active" : ""}">Status</button>
          <button data-act="groupMode" data-val="prefix" class="${groupMode === "prefix" ? "active" : ""}">Worktrees &amp; Prefix</button>
        </div>
        <button class="stat-chip ${repoFilters.hideMerged ? "active" : ""}" data-act="toggleRepoFilter" data-val="hideMerged">
          ${repoFilters.hideMerged ? "Showing active" : `Hide merged (${(s.merged || 0) + (s.squashMerged || 0)})`}
        </button>
        ${
          s.worktrees
            ? `<button class="stat-chip ${repoFilters.onlyWorktrees ? "active" : ""}" data-act="toggleRepoFilter" data-val="onlyWorktrees">Worktrees (${s.worktrees}${s.dirtyWorktrees ? ` · ${s.dirtyWorktrees} dirty` : ""})</button>`
            : ""
        }
        ${
          overlapTotal
            ? `<button class="stat-chip ${repoFilters.onlyOverlaps ? "active" : ""}" data-act="toggleRepoFilter" data-val="onlyOverlaps">Overlaps &amp; Dups (${overlapTotal})</button>`
            : ""
        }
        ${
          s.screenshots
            ? `<button class="stat-chip ${repoFilters.onlyScreenshots ? "active" : ""}" data-act="toggleRepoFilter" data-val="onlyScreenshots">Screenshots (${s.screenshots})</button>`
            : ""
        }
      </div>
      <div class="studio-right">
        <span class="pill muted">${s.total || 0} branches · ${containedTotal} contained</span>
        ${ext(`https://github.com/${repoKey}`, "GitHub")}
      </div>
    `;
  }

  function renderDiagnosisBox(b) {
    const items = [];
    if (b.containedBy?.length) {
      for (const c of b.containedBy) {
        items.push(`
          <div class="diag-box contained">
            <div class="diag-title">⊂ Contained in <button class="pill teal" data-act="jumpBranch" data-val="${esc(c.branch)}">${esc(c.branch)}</button> · ${esc(c.kind)} (${esc(c.confidence)})</div>
            <div class="diag-ev">${esc(c.evidence)}</div>
          </div>
        `);
      }
    }
    if (b.similarTitle) {
      items.push(`
        <div class="diag-box">
          <div class="diag-title">? Similar title on <button class="pill" data-act="jumpBranch" data-val="${esc(b.similarTitle.branch)}">${esc(b.similarTitle.branch)}</button></div>
          <div class="diag-ev">${esc(b.similarTitle.evidence)}</div>
        </div>
      `);
    }
    if (b.contains?.length) {
      items.push(`
        <div class="diag-box">
          <div class="diag-title">⊃ Contains ${b.contains.length} branch${b.contains.length === 1 ? "" : "es"}</div>
          <div class="mini-chips">
            ${b.contains.map((c) => `<button class="pill cyan" data-act="jumpBranch" data-val="${esc(c.branch)}">${esc(c.branch)} (${esc(c.kind)})</button>`).join("")}
          </div>
        </div>
      `);
    }
    if (b.duplicates?.length) {
      for (const d of b.duplicates) {
        items.push(`
          <div class="diag-box overlap">
            <div class="diag-title">≈ Duplicate of <button class="pill rose" data-act="jumpBranch" data-val="${esc(d.branch)}">${esc(d.branch)}</button> · ${esc(d.kind)}</div>
            <div class="diag-ev">${esc(d.evidence)}</div>
          </div>
        `);
      }
    }
    if (b.overlaps?.length) {
      for (const o of b.overlaps) {
        items.push(`
          <div class="diag-box overlap">
            <div class="diag-title">⇄ Overlaps ${o.sharedCount} file${o.sharedCount === 1 ? "" : "s"} with <button class="pill rose" data-act="jumpBranch" data-val="${esc(o.branch)}">${esc(o.branch)}</button></div>
            <div class="diag-ev mono" style="font-size:11px">${o.sharedFiles.slice(0, 6).map(esc).join(", ")}${o.sharedCount > 6 ? ` (+${o.sharedCount - 6} more)` : ""}</div>
          </div>
        `);
      }
    }
    return items.join("");
  }

  async function renderInspector() {
    const insp = view.querySelector(".inspector");
    if (!insp || !graphData) return;
    if (!selectedBranch || !graphData.branches[selectedBranch]) {
      insp.classList.add("hidden");
      insp.innerHTML = "";
      return;
    }
    const opening = insp.classList.contains("hidden");
    insp.classList.remove("hidden");
    if (opening && canvas?.graph === graphData)
      canvas.keepVisible(selectedBranch);

    if (selectedCommit) {
      await renderCommitInspector(insp);
      return;
    }

    const b = graphData.branches[selectedBranch];
    const remoteCommitUrl =
      !b.isLocal || b.pushed
        ? `https://github.com/${repoKey}/tree/${encodeURIComponent(b.name)}`
        : `https://github.com/${repoKey}`;

    const wtBar = b.worktree
      ? `<div class="mini-chips">
          <span class="pill cyan">WT · ${esc(b.worktree.name)}</span>
          ${
            b.worktree.dirty?.clean == null
              ? `<span class="pill muted">Working tree status unavailable</span>`
              : b.worktree.dirty.clean
              ? `<span class="pill emerald">Working tree clean</span>`
              : `<span class="pill amber">${b.worktree.dirty.staged} staged · ${b.worktree.dirty.modified} modified · ${b.worktree.dirty.untracked} untracked</span>`
          }
         </div>`
      : "";

    const tabs = [
      ["commits", "Commits"],
      ["changes", b.compared ? `Changes (${b.changedFileCount || 0})` : "Changes"],
      ["screenshots", "Screenshots"],
      ["files", "Files"],
      ["activity", `Pull requests (${graphData.prs?.length || 0})`],
    ];

    insp.innerHTML = `
      <div class="insp-head">
        <div class="insp-title-row">
          <span class="insp-title cut" title="${esc(b.name)}">${esc(b.name)}</span>
          <div class="insp-actions">
            <button class="btn" data-act="copyBranch" data-val="${esc(b.name)}" title="Copy branch name">${icon("copy", 13)}</button>
            <button class="btn" data-act="focusBranch" data-val="${esc(b.name)}" title="Center on canvas">${icon("focus", 13)}</button>
            ${ext(remoteCommitUrl, "GitHub", "btn")}
            <button class="btn" data-act="clearSelection" title="Close inspector">${icon("close", 13)}</button>
          </div>
        </div>
        <div class="mini-chips">
          <span class="pill mono">${esc((b.oid || "").slice(0, 7))}</span>
          ${
            !b.isDefault && b.ahead != null
              ? `<span class="pill">+${b.ahead} / -${b.behind} vs ${esc(graphData.default)}</span>`
              : !b.isDefault && !b.isOrphan
                ? `<span class="pill muted">Not compared with ${esc(graphData.default)}</span>`
                : ""
          }
          ${b.isLocal && !b.pushed ? `<span class="pill amber">Unpushed local</span>` : ""}
        </div>
        ${wtBar}
      </div>
      <div class="insp-tabs">
        ${tabs
          .map(
            ([id, label]) =>
              `<button class="${inspTab === id ? "active" : ""}" data-act="inspTab" data-val="${id}">${esc(label)}</button>`,
          )
          .join("")}
      </div>
      <div class="insp-body" id="insp-body">
        ${renderDiagnosisBox(b)}
        <div id="insp-tab-content"><div class="empty-state">Loading…</div></div>
      </div>
    `;

    const tabEl = $("#insp-tab-content");
    const targetBranch = b.name;
    const sha = b.oid;

    // A failed request replaces the loading message in its own tab.
    const load = async (route) => {
      try {
        return await read(route, { sha });
      } catch (e) {
        tabEl.innerHTML = `<div class="empty-state">${esc(e.message)} <button class="btn" data-act="retryInspector">Try again</button></div>`;
        return null;
      }
    };

    if (inspTab === "activity") {
      const prHtml = b.pr
        ? `<div class="section-label">Pull request</div>${renderPullCard(repoKey, b.pr)}`
        : "";
      const otherPrs = (graphData.prs || []).filter(
        (p) => p.headRefName !== b.name,
      );
      tabEl.innerHTML =
        prHtml +
        (otherPrs.length
          ? `<div class="section-label">Other open PRs</div><div class="card-list">${otherPrs.map((p) => renderPullCard(repoKey, p)).join("")}</div>`
          : "") +
        (!b.pr && !otherPrs.length
          ? `<div class="empty-state">No open pull requests</div>`
          : "");
      return;
    }

    if (inspTab === "changes") {
      const overlapByFile = new Map();
      for (const o of b.overlaps || []) {
        for (const f of o.sharedFiles || []) {
          if (!overlapByFile.has(f)) overlapByFile.set(f, []);
          overlapByFile.get(f).push(o.branch);
        }
      }
      if (!b.changedFiles?.length) {
        tabEl.innerHTML = `<div class="empty-state">${b.isDefault ? "Default branch" : (b.isOrphan ? "No shared history with " : b.compared ? "No changed files vs " : "Not compared with ") + esc(graphData.default)}</div>`;
        return;
      }
      tabEl.innerHTML =
        `<div class="section-label">Changed since merge-base (${b.changedFileCount})</div>` +
        b.changedFiles
          .map((f) => {
            const st = (f.status || "M")[0];
            const also = overlapByFile.get(f.path);
            return `
              <div class="file-row">
                <div style="display:flex;align-items:center;gap:6px;min-width:0">
                  <span class="file-status ${esc(st)}">${esc(st)}</span>
                  <span>${esc(f.path)}</span>
                </div>
                ${also ? `<span class="pill rose" title="Also modified on: ${esc(also.join(", "))}">Also in ${esc(also[0])}</span>` : ""}
              </div>
            `;
          })
          .join("");
      return;
    }

    if (inspTab === "commits") {
      const rows = await load("history");
      if (!rows) return;
      if (selectedBranch !== targetBranch || inspTab !== "commits" || selectedCommit) return;
      const uniqueSet = new Set(b.uniqueCommits || []);
      tabEl.innerHTML =
        `<div class="section-label">Commit history</div>` +
        renderCommitRows(rows, 0, uniqueSet);
      return;
    }

    const tree = await load("tree");
    if (!tree) return;
    if (selectedBranch !== targetBranch || selectedCommit) return;

    if (inspTab === "files") {
      tabEl.innerHTML = `
        ${tree.partial ? `<p style="color:var(--amber);font-size:12px">GitHub returned a partial file tree.</p>` : ""}
        <div class="section-label">${tree.files.length} files at ${esc(sha.slice(0, 7))}</div>
        <input id="insp-file-filter" class="btn" style="width:100%;margin-bottom:8px;text-align:left" placeholder="Filter file paths…" />
        <div id="insp-file-list"></div>
      `;
      const filterEl = $("#insp-file-filter");
      const listEl = $("#insp-file-list");
      const drawFiles = () => {
        const q = filterEl.value.trim().toLowerCase();
        const items = tree.files.filter((f) => f.toLowerCase().includes(q));
        listEl.innerHTML = items
          .slice(0, 400)
          .map((f) => {
            if (!data.demo && (!b.isLocal || b.pushed)) {
              const href = `https://github.com/${repoKey}/blob/${sha}/${f.split("/").map(encodeURIComponent).join("/")}`;
              return `<a class="file-row" target="_blank" rel="noopener" href="${esc(href)}">${esc(f)}</a>`;
            }
            return `<div class="file-row">${esc(f)}</div>`;
          })
          .join("");
      };
      filterEl.addEventListener("input", drawFiles);
      drawFiles();
      return;
    }

    // Screenshots tab
    const isImg = (f) => /\.(png|jpe?g|gif|webp|avif)$/i.test(f);
    const tipImages = (tree.files || []).filter(isImg);
    const branchWorkImgs = (graphData.workingImages || []).filter(
      (wi) => wi.branch === b.name,
    );
    const otherWorkImgs = (graphData.workingImages || []).filter(
      (wi) => wi.branch !== b.name,
    );

    const galleryBlock = (title, items) => {
      if (!items.length) return "";
      return `
        <div class="section-label">${esc(title)} (${items.length})</div>
        <div class="gallery">
          ${items
            .map(
              (item) => `
              <button class="gallery-item" data-act="openPhoto" data-src="${esc(item.src)}" data-title="${esc(item.title)}">
                <img loading="lazy" src="${esc(item.src)}" alt="${esc(item.title)}" />
                <span class="cut">${esc(item.label)}</span>
              </button>
            `,
            )
            .join("")}
        </div>
      `;
    };

    const changedGallery = (b.changedImages || []).map((f) => ({
      src: urlFor("image", { sha, file: f }),
      title: `${b.name} · ${f}`,
      label: f.split("/").pop(),
    }));
    const wtGallery = branchWorkImgs.map((wi) => ({
      src: urlFor("workimage", { wt: wi.wt, file: wi.file }),
      title: `${wi.worktree} (untracked) · ${wi.file}`,
      label: wi.file.split("/").pop(),
    }));
    const otherWtGallery = otherWorkImgs.map((wi) => ({
      src: urlFor("workimage", { wt: wi.wt, file: wi.file }),
      title: `${wi.worktree} (${wi.branch || "detached"}) · ${wi.file}`,
      label: `${wi.worktree}: ${wi.file.split("/").pop()}`,
    }));
    const tipGallery = tipImages.slice(0, 60).map((f) => ({
      src: urlFor("image", { sha, file: f }),
      title: `${b.name} @ ${sha.slice(0, 7)} · ${f}`,
      label: f.split("/").pop(),
    }));

    const combinedHtml =
      galleryBlock("Changed on this branch", changedGallery) +
      galleryBlock("Untracked captures in this worktree", wtGallery) +
      galleryBlock("Untracked captures in other worktrees", otherWtGallery) +
      galleryBlock(`All images at ${sha.slice(0, 7)}`, tipGallery);

    tabEl.innerHTML =
      combinedHtml || `<div class="empty-state">No screenshots or images found</div>`;
  }

  function renderCommitRows(rows, page, uniqueSet) {
    return (
      rows
        .map(([sha, d, author, msg]) => {
          const isUniq = uniqueSet?.has(sha);
          return `
            <button class="commit-row" data-act="selectCommit" data-val="${esc(sha)}">
              <div class="commit-row-top">
                <span class="mono" style="font-size:11.5px;color:var(--indigo)">${esc(sha.slice(0, 7))}</span>
                <div class="mini-chips">
                  ${isUniq ? `<span class="pill cyan">Unique</span>` : ""}
                  <span class="commit-meta">${age(d)}</span>
                </div>
              </div>
              <div class="commit-msg">${esc(msg)}</div>
              <div class="commit-meta">${esc(author)}</div>
            </button>
          `;
        })
        .join("") +
      (rows.length === 30
        ? `<button class="btn" style="width:100%;justify-content:center" data-act="moreCommits" data-val="${page + 1}">Load older commits</button>`
        : "")
    );
  }

  async function renderCommitInspector(insp) {
    const sha = selectedCommit;
    const b = graphData.branches[selectedBranch];
    const ghCommit =
      !b?.isLocal || b?.pushed
        ? ext(`https://github.com/${repoKey}/commit/${sha}`, "GitHub", "btn")
        : "";

    insp.innerHTML = `
      <div class="insp-head">
        <div class="insp-title-row">
          <button class="btn" data-act="backToBranch">${icon("left", 13)} ${esc(selectedBranch)}</button>
          <div class="insp-actions">
            ${ghCommit}
            <button class="btn" data-act="clearSelection">${icon("close", 13)}</button>
          </div>
        </div>
        <div class="mini-chips">
          <span class="pill mono">${esc(sha.slice(0, 10))}</span>
        </div>
      </div>
      <div class="insp-body" id="commit-body"><div class="empty-state">Loading commit…</div></div>
    `;

    try {
      const c = await read("commit", { sha });
      if (selectedCommit !== sha) return;
      const isImg = (f) => /\.(png|jpe?g|gif|webp|avif)$/i.test(f);
      const imgs = (c.changes || [])
        .filter((f) => !/^D\s|^removed\s/.test(f))
        .map((f) => f.split("\t").pop())
        .filter(isImg);

      $("#commit-body").innerHTML = `
        <p style="white-space:pre-wrap;margin:0 0 12px;line-height:1.5">${esc(c.message)}</p>
        <div class="mini-chips" style="margin-bottom:12px">
          ${c.author ? `<span class="pill muted">${esc(c.author)}</span>` : ""}
          ${c.date ? `<span class="pill muted">${age(c.date)}</span>` : ""}
          ${(c.parents || []).map((p) => `<button class="pill mono" data-act="selectCommit" data-val="${esc(p)}">parent ${esc(p.slice(0, 7))}</button>`).join("")}
        </div>
        ${
          imgs.length
            ? `<div class="section-label">Changed images (${imgs.length})</div>
               <div class="gallery" style="margin-bottom:14px">
                 ${imgs
                   .map((f) => {
                     const src = urlFor("image", { sha, file: f });
                     return `<button class="gallery-item" data-act="openPhoto" data-src="${esc(src)}" data-title="${esc(sha.slice(0, 7) + " · " + f)}"><img loading="lazy" src="${esc(src)}" alt="${esc(f)}"/><span class="cut">${esc(f.split("/").pop())}</span></button>`;
                   })
                   .join("")}
               </div>`
            : ""
        }
        <div class="section-label">${count((c.changes || []).length, "changed file")}${c.partial ? " · first 100" : ""}</div>
        ${(c.changes || [])
          .map((line) => {
            const parts = line.split("\t");
            const st = (parts[0] || "M")[0];
            const path = parts[parts.length - 1];
            return `<div class="file-row"><div style="display:flex;align-items:center;gap:6px;min-width:0"><span class="file-status ${esc(st)}">${esc(st)}</span><span>${esc(path)}</span></div></div>`;
          })
          .join("")}
      `;
    } catch (e) {
      if (selectedCommit === sha) {
        $("#commit-body").innerHTML = `<div class="empty-state">${esc(e.message)}</div>`;
      }
    }
  }

  function openLightbox(src, title, gallery = []) {
    lbGallery = gallery.length ? gallery : [{ src, title }];
    lbIndex = Math.max(
      0,
      lbGallery.findIndex((g) => g.src === src),
    );
    drawLightbox();
    if (!lightbox.open) lightbox.showModal();
  }

  function drawLightbox() {
    const item = lbGallery[lbIndex] || { src: "", title: "" };
    lightbox.innerHTML = `
      <div class="lb-head">
        <span class="cut mono" style="font-size:12.5px">${esc(item.title)}</span>
        <div class="insp-actions">
          ${
            lbGallery.length > 1
              ? `<button class="btn" data-act="lbPrev" title="Previous">${icon("left", 14)}</button>
                 <span style="font-size:12px;color:var(--muted)">${lbIndex + 1} / ${lbGallery.length}</span>
                 <button class="btn" data-act="lbNext" title="Next">${icon("right", 14)}</button>`
              : ""
          }
          <button class="btn" data-act="closeLightbox">${icon("close", 14)}</button>
        </div>
      </div>
      <div class="lb-img-wrap">
        <img src="${esc(item.src)}" alt="${esc(item.title)}" />
      </div>
    `;
  }

  function render(preserveViewport = false) {
    const rev = ++renderRev;
    updateHeader();
    if (mode === "atlas" && window.TrailAtlas) {
      if (!atlas) {
        view.classList.remove("studio-mode");
        atlas = new window.TrailAtlas(view, { get, esc, icon, age, saveHash, searchInput });
        atlas.restore(new URLSearchParams(location.hash.slice(1)));
      }
      atlas.update(data);
      return;
    }
    if (atlas) {
      atlas.destroy();
      atlas = null;
    }
    if (mode === "repo" && repoKey) {
      renderRepoStudio(rev, preserveViewport);
    } else {
      renderDirectory();
    }
  }

  // Global delegated actions
  document.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-act]");
    if (!el || (!data && el.dataset.act !== "refresh")) return;
    const act = el.dataset.act;
    const val = el.dataset.val;
    try {
      switch (act) {
        case "trailRoute": {
          const q = new URLSearchParams({
            view: "atlas",
            level: "route",
            project: el.dataset.repo,
          });
          if (val) q.set("stop", val);
          if (el.dataset.branch) q.set("version", el.dataset.branch);
          history.pushState(null, "", "#" + q);
          applyHash();
          break;
        }
        case "atlas":
          mode = window.TrailAtlas ? "atlas" : "repos";
          repoKey = selectedBranch = selectedCommit = searchInput.value = "";
          atlas?.restore(new URLSearchParams());
          render();
          saveHash();
          break;
        case "repos":
          mode = "repos";
          repoKey = "";
          selectedBranch = "";
          selectedCommit = "";
          searchInput.value = "";
          render();
          saveHash();
          break;
        case "openRepo":
          mode = "repo";
          repoKey = val;
          selectedBranch = "";
          selectedCommit = "";
          searchInput.value = "";
          render();
          saveHash();
          break;
        case "openRepoBranch":
          mode = "repo";
          repoKey = el.dataset.repo;
          selectedBranch = el.dataset.branch || "";
          selectedCommit = el.dataset.commit || "";
          inspTab = el.dataset.tab === "screenshots" ? "screenshots" : "commits";
          searchInput.value = "";
          render();
          saveHash();
          break;
        case "dirFilter":
          dirFilter = val;
          renderDirectory();
          break;
        case "groupMode":
          groupMode = val;
          render(false);
          saveHash();
          break;
        case "toggleRepoFilter":
          repoFilters[val] = !repoFilters[val];
          render(true);
          break;
        case "clearSelection":
          selectedBranch = "";
          selectedCommit = "";
          canvas?.setSelectedBranch("");
          renderInspector();
          saveHash();
          break;
        case "jumpBranch":
          selectedBranch = val;
          selectedCommit = "";
          canvas?.setSelectedBranch(val);
          canvas?.focusBranch(val, 1.0);
          renderInspector();
          saveHash();
          break;
        case "focusBranch":
          canvas?.focusBranch(val, 1.05);
          break;
        case "copyBranch":
          await navigator.clipboard.writeText(val);
          toast("Copied " + val);
          break;
        case "inspTab":
          inspTab = val;
          renderInspector();
          saveHash();
          break;
        case "retryInspector":
          renderInspector();
          break;
        case "selectCommit":
          selectedCommit = val;
          renderInspector();
          break;
        case "backToBranch":
          selectedCommit = "";
          renderInspector();
          break;
        case "moreCommits": {
          const sha = graphData?.branches[selectedBranch]?.oid;
          if (!sha) return;
          el.disabled = true;
          const rows = await read("history", { sha, page: val });
          const uniqueSet = new Set(
            graphData?.branches[selectedBranch]?.uniqueCommits || [],
          );
          el.outerHTML = renderCommitRows(rows, Number(val), uniqueSet);
          break;
        }
        case "openPhoto": {
          const cards = [...el.closest(".gallery").querySelectorAll(".gallery-item")];
          const gallery = cards.map((c) => ({
            src: c.dataset.src,
            title: c.dataset.title,
          }));
          openLightbox(el.dataset.src, el.dataset.title, gallery);
          break;
        }
        case "lbPrev":
          lbIndex = (lbIndex - 1 + lbGallery.length) % lbGallery.length;
          drawLightbox();
          break;
        case "lbNext":
          lbIndex = (lbIndex + 1) % lbGallery.length;
          drawLightbox();
          break;
        case "closeLightbox":
          lightbox.close();
          break;
        case "refresh":
          await get("/refresh", { method: "POST", headers: { "X-GTL": "1" } });
          memo.clear();
          await update(true);
          break;
      }
    } catch (err) {
      toast(err.message);
    }
  });

  $("#find").insertAdjacentHTML("afterbegin", icon("search", 15));
  $("#sync").innerHTML = icon("sync", 16);

  searchInput.addEventListener("input", () => {
    if (!data) return;
    if (mode === "repo") {
      render(true);
    } else {
      render();
    }
  });

  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }
    if (lightbox.open) {
      if (e.key === "ArrowLeft" && lbGallery.length > 1) {
        lbIndex = (lbIndex - 1 + lbGallery.length) % lbGallery.length;
        drawLightbox();
      } else if (e.key === "ArrowRight" && lbGallery.length > 1) {
        lbIndex = (lbIndex + 1) % lbGallery.length;
        drawLightbox();
      }
      return;
    }
    if (atlas && atlas.handleKey(e)) return;
    if (e.key === "Escape") {
      if (document.activeElement === searchInput && searchInput.value) {
        searchInput.value = "";
        render(true);
      } else if (atlas) {
        // The atlas handles navigation separately from focused form controls.
        return;
      } else if (selectedCommit) {
        selectedCommit = "";
        renderInspector();
      } else if (selectedBranch) {
        selectedBranch = "";
        canvas?.setSelectedBranch("");
        renderInspector();
        saveHash();
      }
    }
  });

  window.addEventListener("popstate", applyHash);

  async function update(force = false) {
    try {
      const d = await get("/data");
      $("#sync svg")?.classList.toggle("spin", Boolean(d.syncing));
      if (!d.repos) {
        view.innerHTML = d.error
          ? `<div class="empty-state"><section class="startup-help">
              <h1>Explore Trail Atlas</h1>
              <p>${esc(d.error)}</p>
              <p>To try a sample project without signing in, run <code>python3 server.py --demo</code> in the project folder and open <a href="http://127.0.0.1:8431/">the offline demo</a>.</p>
              <p>For your own repositories, run <code>gh auth status</code>, then use Refresh once GitHub is connected.</p>
            </section></div>`
          : '<div class="empty-state">Loading GitHub repositories…</div>';
        if (d.loading) setTimeout(() => update(true), 1500);
        return;
      }
      const changed =
        !data ||
        data.synced !== d.synced ||
        JSON.stringify(data.repos) !== JSON.stringify(d.repos);

      if (d.error && (!data || force || !data.error)) toast(d.error);
      if (force || changed) {
        const initial = !data;
        const repoChanged =
          mode === "repo" &&
          repoKey &&
          data?.repos?.[repoKey] &&
          JSON.stringify(data.repos[repoKey]) !== JSON.stringify(d.repos[repoKey]);
        data = d;
        if (force) atlas?.refresh();
        if (initial && d.demo && !location.hash) {
          const q = new URLSearchParams({ view: "atlas", level: "journey", project: Object.keys(d.repos)[0] });
          history.replaceState(null, "", "#" + q);
        }
        if (initial && location.hash) {
          applyHash();
        } else if (mode === "repo") {
          if (force || repoChanged || initial) {
            memo.delete(urlFor("graph"));
            render(true);
          } else {
            updateHeader();
          }
        } else {
          render();
        }
      }
      if (d.syncing) setTimeout(() => update(), 2500);
    } catch (e) {
      toast("GitTopoLog server unavailable. Start server.py and refresh.");
      console.error(e);
    }
  }

  update();
  setInterval(() => {
    if (!document.hidden && !lightbox.open) update();
  }, 15000);
})();
