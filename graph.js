/* Interactive 2D pan/zoom Visual Branch, Worktree & Merge Canvas */
(() => {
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

  const STATUS_META = {
    default: { label: "Default", cls: "indigo" },
    active: { label: "Active", cls: "indigo" },
    merged: { label: "Merged", cls: "teal" },
    "squash-merged": { label: "Squash-merged", cls: "teal" },
    contained: { label: "Contained", cls: "teal" },
    duplicate: { label: "Duplicate", cls: "rose" },
    stale: { label: "Stale", cls: "muted" },
  };

  class BranchCanvas {
    constructor(stageEl, callbacks = {}) {
      this.stage = stageEl;
      this.cb = callbacks;
      this.tx = 40;
      this.ty = 40;
      this.scale = 1;
      this.minScale = 0.25;
      this.maxScale = 2.2;
      this.showForks = true;
      this.showContainment = true;
      this.showOverlap = true;
      this.graph = null;
      this.opts = {};
      this.nodes = new Map(); // branchName -> { x, y, w, h, b }
      this.groups = [];
      this.commitMap = new Map();
      this.hoveredBranch = "";
      this.rafPending = false;
      this._panning = null;
      this._pinchDist = 0;

      this._initDOM();
      this._bindEvents();
    }

    _initDOM() {
      this.stage.innerHTML = `
        <div class="canvas-world">
          <svg class="canvas-edges"></svg>
          <div class="canvas-groups"></div>
          <div class="canvas-cards"></div>
        </div>
        <div class="canvas-hud-left">
          <button class="hud-toggle active" data-hud="forks" title="Toggle fork &amp; merge curves">Forks</button>
          <button class="hud-toggle active" data-hud="containment" title="Toggle containment arcs">⊂ Containment</button>
          <button class="hud-toggle active" data-hud="overlap" title="Toggle overlap &amp; duplicate arcs">⇄ Overlaps</button>
          <span class="hud-sep"></span>
          <span class="pill teal">Contained</span>
          <span class="pill rose">Overlap / Dup</span>
        </div>
        <div class="canvas-hud-right">
          <button class="zoom-btn" data-hud="out" title="Zoom out">−</button>
          <span class="zoom-readout">100%</span>
          <button class="zoom-btn" data-hud="in" title="Zoom in">+</button>
          <span class="hud-sep"></span>
          <button class="zoom-btn" data-hud="fit" title="Fit all branches" style="width:auto;padding:0 8px;font-size:11.5px;">Fit</button>
        </div>
      `;
      this.world = this.stage.querySelector(".canvas-world");
      this.svg = this.stage.querySelector(".canvas-edges");
      this.groupsLayer = this.stage.querySelector(".canvas-groups");
      this.cardsLayer = this.stage.querySelector(".canvas-cards");
      this.zoomReadout = this.stage.querySelector(".zoom-readout");
    }

    _bindEvents() {
      // HUD & card delegated clicks
      this.stage.addEventListener("click", (e) => {
        const hud = e.target.closest("[data-hud]");
        if (hud) {
          e.stopPropagation();
          const act = hud.dataset.hud;
          if (act === "in") this.zoomBy(1.22);
          else if (act === "out") this.zoomBy(1 / 1.22);
          else if (act === "fit") this.fitToView(48, true);
          else if (act === "forks") {
            this.showForks = !this.showForks;
            hud.classList.toggle("active", this.showForks);
            this._renderEdges();
          } else if (act === "containment") {
            this.showContainment = !this.showContainment;
            hud.classList.toggle("active", this.showContainment);
            this._renderEdges();
          } else if (act === "overlap") {
            this.showOverlap = !this.showOverlap;
            hud.classList.toggle("active", this.showOverlap);
            this._renderEdges();
          }
          return;
        }

        const photoBtn = e.target.closest("[data-photo-src]");
        if (photoBtn) {
          e.stopPropagation();
          const bName = photoBtn.closest(".branch-card")?.dataset.branch || "";
          const gallery = this._branchGallery(bName);
          this.cb.onOpenPhoto?.(
            photoBtn.dataset.photoSrc,
            photoBtn.dataset.photoTitle || "",
            gallery,
          );
          return;
        }

        const commitBtn = e.target.closest("[data-commit-sha]");
        if (commitBtn) {
          e.stopPropagation();
          const bName = commitBtn.closest(".branch-card")?.dataset.branch || "";
          this.cb.onSelectCommit?.(bName, commitBtn.dataset.commitSha);
          return;
        }

        const jumpBtn = e.target.closest("[data-jump-branch]");
        if (jumpBtn) {
          e.stopPropagation();
          const target = jumpBtn.dataset.jumpBranch;
          if (this.nodes.has(target)) {
            this.cb.onSelectBranch?.(target);
            this.focusBranch(target);
          }
          return;
        }

        const card = e.target.closest(".branch-card");
        if (card) {
          e.stopPropagation();
          this.cb.onSelectBranch?.(card.dataset.branch);
          return;
        }

        const edge = e.target.closest(".edge-group[data-edge-branch]");
        if (edge) {
          e.stopPropagation();
          this.cb.onSelectBranch?.(edge.dataset.edgeBranch);
        }
      });

      // Hover lineage highlight
      this.cardsLayer.addEventListener("pointerover", (e) => {
        const card = e.target.closest(".branch-card");
        const name = card ? card.dataset.branch : "";
        if (name !== this.hoveredBranch) {
          this.hoveredBranch = name;
          this._applyFocusHighlight();
        }
      });
      this.cardsLayer.addEventListener("pointerleave", () => {
        if (this.hoveredBranch) {
          this.hoveredBranch = "";
          this._applyFocusHighlight();
        }
      });

      // Wheel pan & pinch/Cmd-scroll zoom
      this.stage.addEventListener(
        "wheel",
        (e) => {
          if (e.target.closest(".bc-thumbs")) return;
          e.preventDefault();
          if (e.ctrlKey || e.metaKey) {
            const rect = this.stage.getBoundingClientRect();
            const px = e.clientX - rect.left;
            const py = e.clientY - rect.top;
            const factor = Math.exp(-e.deltaY * 0.0085);
            this._zoomAtPoint(px, py, this.scale * factor);
          } else {
            this.tx -= e.deltaX;
            this.ty -= e.deltaY;
            this._scheduleTransform();
          }
        },
        { passive: false },
      );

      // Pointer drag pan
      this.stage.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        if (
          e.target.closest(
            ".branch-card, .canvas-hud-left, .canvas-hud-right, button, a",
          )
        ) {
          return;
        }
        this._panning = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origTx: this.tx,
          origTy: this.ty,
          moved: false,
        };
        this.stage.setPointerCapture(e.pointerId);
        this.stage.classList.add("panning");
      });

      this.stage.addEventListener("pointermove", (e) => {
        if (!this._panning || e.pointerId !== this._panning.id) return;
        const dx = e.clientX - this._panning.startX;
        const dy = e.clientY - this._panning.startY;
        if (Math.hypot(dx, dy) > 3) this._panning.moved = true;
        this.tx = this._panning.origTx + dx;
        this.ty = this._panning.origTy + dy;
        this._scheduleTransform();
      });

      const endPan = (e) => {
        if (!this._panning || e.pointerId !== this._panning.id) return;
        this.stage.classList.remove("panning");
        try {
          this.stage.releasePointerCapture(e.pointerId);
        } catch {}
        this._panning = null;
      };
      this.stage.addEventListener("pointerup", endPan);
      this.stage.addEventListener("pointercancel", endPan);

      // Touch pinch zoom
      const touchDist = (t) =>
        Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
      this.stage.addEventListener(
        "touchstart",
        (e) => {
          if (e.touches.length === 2) {
            this._pinchDist = touchDist(e.touches);
          }
        },
        { passive: true },
      );
      this.stage.addEventListener(
        "touchmove",
        (e) => {
          if (e.touches.length === 2 && this._pinchDist > 0) {
            e.preventDefault();
            const d = touchDist(e.touches);
            const rect = this.stage.getBoundingClientRect();
            const px =
              (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
            const py =
              (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
            this._zoomAtPoint(px, py, this.scale * (d / this._pinchDist));
            this._pinchDist = d;
          }
        },
        { passive: false },
      );
    }

    _zoomAtPoint(px, py, nextScale) {
      const clamped = Math.max(this.minScale, Math.min(this.maxScale, nextScale));
      const ratio = clamped / this.scale;
      this.tx = px - (px - this.tx) * ratio;
      this.ty = py - (py - this.ty) * ratio;
      this.scale = clamped;
      this._scheduleTransform();
    }

    zoomBy(factor) {
      const rect = this.stage.getBoundingClientRect();
      this._zoomAtPoint(rect.width / 2, rect.height / 2, this.scale * factor);
    }

    _scheduleTransform() {
      if (this.rafPending) return;
      this.rafPending = true;
      requestAnimationFrame(() => {
        this.rafPending = false;
        this._applyTransform();
      });
    }

    _applyTransform() {
      this.world.style.transform = `translate3d(${this.tx.toFixed(1)}px, ${this.ty.toFixed(1)}px, 0) scale(${this.scale.toFixed(4)})`;
      const lod =
        this.scale < 0.52 ? "macro" : this.scale < 1.15 ? "standard" : "detail";
      if (this.stage.dataset.lod !== lod) {
        this.stage.dataset.lod = lod;
      }
      this.zoomReadout.textContent = Math.round(this.scale * 100) + "%";
    }

    setData(graphData, opts = {}) {
      this.graph = graphData;
      this.opts = opts;
      this.commitMap = new Map(
        (graphData.commits || []).map((c) => [c.sha, c]),
      );
      this._computeLayout();
      this._renderGroups();
      this._renderCards();
      this._renderEdges();
      this._applyFocusHighlight();
      if (!opts.preserveViewport) {
        this.fitToView(48, false);
      } else {
        this._applyTransform();
      }
    }

    setSelectedBranch(branchName) {
      this.opts.selectedBranch = branchName;
      this.cardsLayer.querySelectorAll(".branch-card").forEach((el) => {
        el.classList.toggle("selected", el.dataset.branch === branchName);
      });
      this._applyFocusHighlight();
    }

    _filteredBranches() {
      const { branches, order } = this.graph;
      const q = (this.opts.filterQuery || "").trim().toLowerCase();
      const f = this.opts.filters || {};
      const workImgs = this.graph.workingImages || [];
      const imgBranches = new Set(
        workImgs.map((w) => w.branch).filter(Boolean),
      );

      return order
        .map((n) => branches[n])
        .filter((b) => {
          if (!b) return false;
          if (b.isDefault) return true;
          if (
            f.hideMerged &&
            (b.status === "merged" || b.status === "squash-merged")
          ) {
            return false;
          }
          if (f.onlyWorktrees && !b.worktree) return false;
          if (
            f.onlyOverlaps &&
            !b.overlaps?.length &&
            !b.duplicates?.length
          ) {
            return false;
          }
          if (
            f.onlyScreenshots &&
            !b.changedImages?.length &&
            !imgBranches.has(b.name)
          ) {
            return false;
          }
          if (q) {
            const hay = [
              b.name,
              b.messageHeadline,
              b.author,
              b.worktree?.name,
            ]
              .join(" ")
              .toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
    }

    _estimateCardHeight(b) {
      let h = 104;
      if (b.worktree || b.pr) h += 26;
      if (
        b.containedBy?.length ||
        b.contains?.length ||
        b.overlaps?.length ||
        b.duplicates?.length
      ) {
        h += 30;
      }
      if (b.changedImages?.length) h += 16;
      return h;
    }

    _computeLayout() {
      this.nodes.clear();
      this.groups = [];
      const list = this._filteredBranches();
      if (!list.length) return;

      const mode = this.opts.groupMode || "topology";
      const defName = this.graph.default;
      const defBranch = list.find((b) => b.name === defName);

      if (mode === "status") {
        this._layoutStatus(list);
      } else if (mode === "prefix") {
        this._layoutPrefix(list);
      } else {
        this._layoutTopology(list, defBranch);
      }
    }

    _layoutTopology(list, defBranch) {
      const cardW = 340;
      const gapY = 18;
      let curY = 24;

      if (defBranch) {
        const w = 620;
        const h = this._estimateCardHeight(defBranch);
        this.nodes.set(defBranch.name, {
          x: 40,
          y: curY,
          w,
          h,
          b: defBranch,
        });
        curY += h + 38;
      }

      const others = list.filter((b) => !b.isDefault);
      const mergedInDefault = [];
      const activePool = [];

      for (const b of others) {
        if (b.status === "merged" || b.status === "squash-merged") {
          mergedInDefault.push(b);
        } else {
          activePool.push(b);
        }
      }

      // Separate children contained by another non-default branch in activePool
      const activeSet = new Set(activePool.map((b) => b.name));
      const childToParent = new Map();
      for (const b of activePool) {
        const parentRef = (b.containedBy || []).find(
          (c) => c.branch !== this.graph.default && activeSet.has(c.branch),
        );
        if (parentRef) childToParent.set(b.name, parentRef.branch);
      }

      const topActive = activePool.filter((b) => !childToParent.has(b.name));
      // Prioritize worktrees and PRs, followed by overlaps and recency.
      topActive.sort((a, b) => {
        const score = (x) =>
          (x.worktree ? 4 : 0) +
          (x.pr ? 3 : 0) +
          (x.overlaps?.length || x.duplicates?.length ? 2 : 0) +
          (x.status === "stale" ? -5 : 0);
        return (
          score(b) - score(a) ||
          Date.parse(b.committedDate || 0) - Date.parse(a.committedDate || 0)
        );
      });

      // Compute fork-recency X offset relative to default timeline
      const dates = others
        .map((b) => Date.parse(b.committedDate || 0))
        .filter((t) => t > 0);
      const minT = dates.length ? Math.min(...dates) : 0;
      const maxT = dates.length ? Math.max(...dates) : 1;
      const spanT = Math.max(1, maxT - minT);

      const xFor = (b, indent = 0) => {
        const t = Date.parse(b.committedDate || 0);
        const norm = t > 0 ? (t - minT) / spanT : 0.5;
        return Math.round(90 + norm * 220 + indent * 64);
      };

      const childrenByParent = new Map();
      for (const [child, parent] of childToParent.entries()) {
        if (!childrenByParent.has(parent)) childrenByParent.set(parent, []);
        childrenByParent.get(parent).push(
          activePool.find((b) => b.name === child),
        );
      }

      if (topActive.length) {
        const startY = curY;
        let maxX = 0;
        for (const b of topActive) {
          const x = xFor(b, 0);
          const h = this._estimateCardHeight(b);
          this.nodes.set(b.name, { x, y: curY, w: cardW, h, b });
          maxX = Math.max(maxX, x + cardW);
          curY += h + gapY;

          const kids = childrenByParent.get(b.name) || [];
          for (const kid of kids) {
            const kx = x + 64;
            const kh = this._estimateCardHeight(kid);
            this.nodes.set(kid.name, { x: kx, y: curY, w: cardW, h: kh, b: kid });
            maxX = Math.max(maxX, kx + cardW);
            curY += kh + gapY;
          }
        }
        this.groups.push({
          title: "Active & Unmerged Branches",
          count: activePool.length,
          x: 60,
          y: startY - 34,
          w: Math.max(460, maxX - 30),
          h: curY - startY + 24,
          cls: "",
        });
        curY += 28;
      }

      if (mergedInDefault.length) {
        const cols = mergedInDefault.length <= 2 ? mergedInDefault.length : 2;
        const startY = curY + 34;
        const colW = cardW + 24;
        let maxY = startY;
        mergedInDefault.forEach((b, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const x = 80 + col * colW;
          const h = this._estimateCardHeight(b);
          // Compute y based on previous row in same column
          let y = startY;
          for (let r = 0; r < row; r++) {
            const prev = mergedInDefault[r * cols + col];
            if (prev) y += this._estimateCardHeight(prev) + gapY;
          }
          this.nodes.set(b.name, { x, y, w: cardW, h, b });
          maxY = Math.max(maxY, y + h);
        });
        this.groups.push({
          title: `Contained in ${this.graph.default || "default"} · Likely merged`,
          count: mergedInDefault.length,
          x: 60,
          y: startY - 34,
          w: cols * colW + 20,
          h: maxY - startY + 52,
          cls: "cleanup",
        });
      }
    }

    _layoutStatus(list) {
      const buckets = [
        {
          title: "Default, Worktrees & PRs",
          cls: "",
          items: list.filter(
            (b) =>
              b.isDefault ||
              ((b.pr || b.worktree) &&
                b.status === "active"),
          ),
        },
        {
          title: "Unique Active Work",
          cls: "",
          items: list.filter(
            (b) =>
              !b.isDefault &&
              b.status === "active" &&
              !b.pr &&
              !b.worktree &&
              !b.overlaps?.length,
          ),
        },
        {
          title: "Overlapping & Duplicate",
          cls: "overlap",
          items: list.filter(
            (b) =>
              !b.isDefault &&
              (b.status === "duplicate" ||
                (b.overlaps?.length &&
                  b.status !== "merged" &&
                  b.status !== "squash-merged")),
          ),
        },
        {
          title: "Contained & Merged",
          cls: "cleanup",
          items: list.filter(
            (b) =>
              b.status === "merged" ||
              b.status === "squash-merged" ||
              b.status === "contained",
          ),
        },
        {
          title: "Stale (>45d)",
          cls: "",
          items: list.filter((b) => b.status === "stale"),
        },
      ].filter((bk) => bk.items.length > 0);

      const seen = new Set();
      const cardW = 330;
      const colGap = 36;
      const rowGap = 16;
      let curX = 28;

      for (const bk of buckets) {
        const items = bk.items.filter((b) => !seen.has(b.name));
        if (!items.length) continue;
        items.forEach((b) => seen.add(b.name));
        let curY = 58;
        for (const b of items) {
          const h = this._estimateCardHeight(b);
          this.nodes.set(b.name, { x: curX + 16, y: curY, w: cardW, h, b });
          curY += h + rowGap;
        }
        this.groups.push({
          title: bk.title,
          count: items.length,
          x: curX,
          y: 20,
          w: cardW + 32,
          h: curY - 4,
          cls: bk.cls,
        });
        curX += cardW + 32 + colGap;
      }
    }

    _layoutPrefix(list) {
      const bucketsMap = new Map();
      const worktreeItems = list.filter((b) => b.worktree);
      if (worktreeItems.length) {
        bucketsMap.set("Checked-out Worktrees", worktreeItems);
      }
      for (const b of list) {
        if (b.worktree) continue;
        const label = b.isDefault ? "Default" : b.prefix || "other";
        if (!bucketsMap.has(label)) bucketsMap.set(label, []);
        bucketsMap.get(label).push(b);
      }

      const cardW = 330;
      const colGap = 36;
      const rowGap = 16;
      let curX = 28;
      for (const [title, items] of bucketsMap.entries()) {
        let curY = 58;
        for (const b of items) {
          const h = this._estimateCardHeight(b);
          this.nodes.set(b.name, { x: curX + 16, y: curY, w: cardW, h, b });
          curY += h + rowGap;
        }
        this.groups.push({
          title,
          count: items.length,
          x: curX,
          y: 20,
          w: cardW + 32,
          h: curY - 4,
          cls: "",
        });
        curX += cardW + 32 + colGap;
      }
    }

    _renderGroups() {
      this.groupsLayer.innerHTML = this.groups
        .map(
          (g) => `
          <div class="group-box ${g.cls}" style="left:${g.x}px;top:${g.y}px;width:${g.w}px;height:${g.h}px">
            <div class="group-header">${esc(g.title)} <span>${g.count}</span></div>
          </div>`,
        )
        .join("");
    }

    _branchGallery(branchName) {
      const b = this.graph.branches[branchName];
      if (!b) return [];
      const imgs = [];
      for (const f of b.changedImages || []) {
        imgs.push({
          src: `/image?${new URLSearchParams({ repo: this.graph.repo, sha: b.oid, file: f })}`,
          title: `${branchName} · ${f}`,
        });
      }
      for (const wi of this.graph.workingImages || []) {
        if (wi.branch === branchName) {
          imgs.push({
            src: `/workimage?${new URLSearchParams({ repo: this.graph.repo, wt: wi.wt, file: wi.file })}`,
            title: `${wi.worktree} (untracked) · ${wi.file}`,
          });
        }
      }
      return imgs;
    }

    _renderCards() {
      const selected = this.opts.selectedBranch || "";
      const html = [];
      for (const [name, node] of this.nodes.entries()) {
        const { x, y, w, b } = node;
        const sm = STATUS_META[b.status] || STATUS_META.active;
        const hasOverlap =
          (b.overlaps && b.overlaps.length > 0) ||
          (b.duplicates && b.duplicates.length > 0);
        const cls = [
          "branch-card",
          "status-" + b.status,
          hasOverlap ? "has-overlap" : "",
          name === selected ? "selected" : "",
        ]
          .filter(Boolean)
          .join(" ");

        // Delta badge
        let deltaHtml = "";
        if (!b.isDefault) {
          if (b.isOrphan) {
            deltaHtml = `<span class="bc-delta">orphan</span>`;
          } else if (b.ahead != null && b.behind != null) {
            deltaHtml = `<span class="bc-delta">+${b.ahead} -${b.behind}</span>`;
          } else {
            deltaHtml = `<span class="bc-delta">not compared</span>`;
          }
        }

        // Badges row
        const badges = [];
        if (b.worktree) {
          const d = b.worktree.dirty || {};
          const dirtyParts = [];
          if (d.conflicts) dirtyParts.push(`${d.conflicts}!`);
          if (d.staged) dirtyParts.push(`${d.staged}S`);
          if (d.modified) dirtyParts.push(`${d.modified}M`);
          if (d.untracked) dirtyParts.push(`${d.untracked}U`);
          const dirtyText = d.clean == null ? "status unknown" : d.clean ? "clean" : dirtyParts.join(" ");
          badges.push(
            `<span class="pill cyan" title="Worktree: ${esc(b.worktree.name)}">WT · ${esc(b.worktree.name)} (${esc(dirtyText)})</span>`,
          );
        }
        if (b.pr) {
          badges.push(
            `<span class="pill violet" title="${esc(b.pr.title)}">PR · ${b.pr.isDraft ? "Draft" : "Open"}</span>`,
          );
        }
        // Containment / Overlap callout
        let callout = "";
        if (b.containedBy?.length) {
          const c = b.containedBy[0];
          callout = `<button class="bc-callout" data-jump-branch="${esc(c.branch)}" title="${esc(c.evidence)}">⊂ Contained in <b>${esc(c.branch)}</b> · ${esc(c.kind)}</button>`;
        } else if (b.contains?.length) {
          const c = b.contains[0];
          const extra =
            b.contains.length > 1 ? ` +${b.contains.length - 1}` : "";
          callout = `<button class="bc-callout contains" data-jump-branch="${esc(c.branch)}">⊃ Contains <b>${esc(c.branch)}</b>${extra}</button>`;
        } else if (b.duplicates?.length) {
          const d = b.duplicates[0];
          callout = `<button class="bc-callout overlap" data-jump-branch="${esc(d.branch)}">≈ Duplicate of <b>${esc(d.branch)}</b> (${esc(d.kind)})</button>`;
        } else if (b.overlaps?.length) {
          const o = b.overlaps[0];
          callout = `<button class="bc-callout overlap" data-jump-branch="${esc(o.branch)}">⇄ Overlaps ${o.sharedCount} file${o.sharedCount === 1 ? "" : "s"} with <b>${esc(o.branch)}</b></button>`;
        }

        // Commit rail
        const uShas = (b.uniqueCommits || []).slice(0, 6);
        const railCommits = uShas.length ? uShas : b.oid ? [b.oid] : [];
        const dots = railCommits
          .slice()
          .reverse()
          .map((sha, i) => {
            const cm = this.commitMap.get(sha);
            const title = cm ? `${sha.slice(0, 7)} · ${cm.message}` : sha.slice(0, 7);
            return (
              (i > 0 ? `<span class="rail-line"></span>` : "") +
              `<button class="commit-dot ${cm?.isMerge ? "merge" : ""}" data-commit-sha="${esc(sha)}" title="${esc(title)}"></button>`
            );
          })
          .join("");

        const detailRows = railCommits
          .slice(0, 4)
          .map((sha) => {
            const cm = this.commitMap.get(sha);
            if (!cm) return "";
            return `<button class="bc-commit-chip" data-commit-sha="${esc(sha)}"><span class="mono" style="color:var(--indigo)">${esc(sha.slice(0, 7))}</span><span class="cut">${esc(cm.message)}</span></button>`;
          })
          .join("");

        // Inline screenshots
        const gallery = this._branchGallery(name);
        const thumbs = gallery
          .slice(0, 4)
          .map(
            (img) =>
              `<button class="bc-thumb" data-photo-src="${esc(img.src)}" data-photo-title="${esc(img.title)}" title="${esc(img.title)}"><img loading="lazy" src="${esc(img.src)}" alt="${esc(img.title)}"></button>`,
          )
          .join("");

        html.push(`
          <div class="${cls}" data-branch="${esc(name)}" style="left:${x}px;top:${y}px;width:${w}px">
            <div class="bc-head">
              <div class="bc-name-wrap">
                <span class="bc-name cut" title="${esc(name)}">${esc(name)}</span>
                <span class="pill ${sm.cls}">${esc(sm.label)}</span>
              </div>
              ${deltaHtml}
            </div>
            ${badges.length ? `<div class="bc-badges">${badges.join("")}</div>` : ""}
            ${callout}
            <div class="bc-rail">
              ${dots}
              ${gallery.length ? `<span class="pill muted" style="margin-left:auto">📷 ${gallery.length}</span>` : ""}
            </div>
            <div class="bc-latest">
              <span class="bc-latest-msg cut">${esc(b.messageHeadline || b.oid?.slice(0, 7) || "")}</span>
              <span class="bc-latest-age">${age(b.committedDate)}</span>
            </div>
            <div class="bc-detail-commits">${detailRows}</div>
            <div class="bc-thumbs ${gallery.length ? "has-imgs" : ""}">${thumbs}</div>
          </div>
        `);
      }
      this.cardsLayer.innerHTML = html.join("");
    }

    _renderEdges() {
      if (!this.nodes.size) {
        this.svg.innerHTML = "";
        return;
      }
      let maxX = 0,
        maxY = 0;
      for (const n of this.nodes.values()) {
        maxX = Math.max(maxX, n.x + n.w + 120);
        maxY = Math.max(maxY, n.y + n.h + 120);
      }
      this.svg.setAttribute("width", maxX);
      this.svg.setAttribute("height", maxY);

      const defs = `
        <defs>
          <marker id="arrow-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#2dd4bf"/>
          </marker>
        </defs>
      `;

      const edgesHtml = [];
      const defNode = this.nodes.get(this.graph.default);

      // Fork curves from default (or non-default parent)
      if (this.showForks && defNode) {
        for (const [name, node] of this.nodes.entries()) {
          if (name === this.graph.default || node.b.isOrphan) continue;
          const parentRef = (node.b.containedBy || []).find(
            (c) => c.branch !== this.graph.default && this.nodes.has(c.branch),
          );
          const src = parentRef ? this.nodes.get(parentRef.branch) : defNode;
          const x1 = src.x + 28;
          const y1 = src.y + src.h;
          const x2 = node.x;
          const y2 = node.y + 24;
          const cx1 = x1;
          const cy1 = y1 + Math.max(30, (y2 - y1) * 0.45);
          const cx2 = x2 - 44;
          const cy2 = y2;
          const d = `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`;
          edgesHtml.push(
            `<g class="edge-group" data-from="${esc(src.b.name)}" data-to="${esc(name)}"><path d="${d}" fill="none" stroke="rgba(124,140,255,0.28)" stroke-width="1.6"/></g>`,
          );
        }
      }

      // Containment arcs
      if (this.showContainment) {
        for (const rel of this.graph.relations || []) {
          if (rel.kind !== "containment") continue;
          const fromN = this.nodes.get(rel.from);
          const toN = this.nodes.get(rel.to);
          if (!fromN || !toN) continue;
          const x1 = fromN.x + fromN.w * 0.72;
          const y1 = fromN.y;
          const x2 = toN.x + toN.w * 0.5;
          const y2 = toN.y + toN.h;
          const midX = (x1 + x2) / 2 + 28;
          const midY = (y1 + y2) / 2;
          const d = `M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`;
          const label = "⊂ " + rel.method;
          const pw = label.length * 6.5 + 14;
          edgesHtml.push(`
            <g class="edge-group interactive" data-from="${esc(rel.from)}" data-to="${esc(rel.to)}" data-edge-branch="${esc(rel.from)}">
              <path d="${d}" fill="none" stroke="rgba(45,212,191,0.58)" stroke-width="1.75" stroke-dasharray="5 4" marker-end="url(#arrow-teal)"/>
              <rect class="edge-pill-bg containment" x="${midX - pw / 2}" y="${midY - 10}" width="${pw}" height="20" rx="6"/>
              <text class="edge-label" x="${midX}" y="${midY + 3.5}" text-anchor="middle">${esc(label)}</text>
            </g>
          `);
        }
      }

      // Overlap & duplicate arcs
      if (this.showOverlap) {
        for (const rel of this.graph.relations || []) {
          if (rel.kind !== "overlap" && rel.kind !== "duplicate") continue;
          const fromN = this.nodes.get(rel.from);
          const toN = this.nodes.get(rel.to);
          if (!fromN || !toN) continue;
          const x1 = fromN.x + fromN.w;
          const y1 = fromN.y + fromN.h * 0.5;
          const x2 = toN.x + toN.w;
          const y2 = toN.y + toN.h * 0.5;
          const arcX = Math.max(x1, x2) + 56;
          const midY = (y1 + y2) / 2;
          const d = `M ${x1} ${y1} C ${arcX} ${y1}, ${arcX} ${y2}, ${x2} ${y2}`;
          const label =
            rel.kind === "duplicate" ? "≈ " + rel.label : "⇄ " + rel.label;
          const pw = label.length * 6.5 + 14;
          edgesHtml.push(`
            <g class="edge-group interactive" data-from="${esc(rel.from)}" data-to="${esc(rel.to)}" data-edge-branch="${esc(rel.from)}">
              <path d="${d}" fill="none" stroke="rgba(251,113,133,0.68)" stroke-width="1.75" stroke-dasharray="3 3"/>
              <rect class="edge-pill-bg overlap" x="${arcX - pw / 2 - 10}" y="${midY - 10}" width="${pw}" height="20" rx="6"/>
              <text class="edge-label" x="${arcX - 10}" y="${midY + 3.5}" text-anchor="middle">${esc(label)}</text>
            </g>
          `);
        }
      }

      this.svg.innerHTML = defs + edgesHtml.join("");
    }

    _applyFocusHighlight() {
      const focus = this.hoveredBranch || this.opts.selectedBranch || "";
      this.world.classList.toggle("has-focus", Boolean(focus));
      if (!focus) {
        this.cardsLayer
          .querySelectorAll(".branch-card")
          .forEach((el) => el.classList.remove("related"));
        this.svg
          .querySelectorAll(".edge-group")
          .forEach((el) => el.classList.remove("related"));
        return;
      }

      const b = this.graph.branches[focus];
      const related = new Set([focus]);
      if (this.graph.default) related.add(this.graph.default);
      if (b) {
        for (const x of b.containedBy || []) related.add(x.branch);
        for (const x of b.contains || []) related.add(x.branch);
        for (const x of b.duplicates || []) related.add(x.branch);
        for (const x of b.overlaps || []) related.add(x.branch);
      }

      this.cardsLayer.querySelectorAll(".branch-card").forEach((el) => {
        el.classList.toggle("related", related.has(el.dataset.branch));
      });
      this.svg.querySelectorAll(".edge-group").forEach((el) => {
        const match =
          el.dataset.from === focus || el.dataset.to === focus;
        el.classList.toggle("related", match);
      });
    }

    fitToView(padding = 48, animate = false) {
      if (!this.nodes.size) return;
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (const n of this.nodes.values()) {
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + n.w);
        maxY = Math.max(maxY, n.y + n.h);
      }
      for (const g of this.groups) {
        minX = Math.min(minX, g.x);
        minY = Math.min(minY, g.y);
        maxX = Math.max(maxX, g.x + g.w);
        maxY = Math.max(maxY, g.y + g.h);
      }
      const rect = this.stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const bw = Math.max(1, maxX - minX);
      const bh = Math.max(1, maxY - minY);
      const rawScale = Math.min(
        (rect.width - padding * 2) / bw,
        (rect.height - padding * 2) / bh,
      );
      this.scale = Math.max(0.35, Math.min(1.05, rawScale));
      this.tx = (rect.width - bw * this.scale) / 2 - minX * this.scale;
      this.ty = (rect.height - bh * this.scale) / 2 - minY * this.scale;
      if (animate) {
        this.world.style.transition = "transform 220ms cubic-bezier(.2,.8,.2,1)";
        setTimeout(() => (this.world.style.transition = ""), 230);
      }
      this._applyTransform();
    }

    keepVisible(branchName) {
      const n = this.nodes.get(branchName);
      if (!n) return;
      const rect = this.stage.getBoundingClientRect();
      const left = this.tx + n.x * this.scale;
      if (left < 0 || left + n.w * this.scale > rect.width)
        this.focusBranch(branchName, this.scale);
    }

    focusBranch(branchName, targetScale = 1.05) {
      const n = this.nodes.get(branchName);
      if (!n) return;
      const rect = this.stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const fitWidth = Math.max(this.minScale, (rect.width - 48) / n.w);
      this.scale = Math.min(fitWidth, Math.max(this.scale, targetScale));
      this.tx = rect.width / 2 - (n.x + n.w / 2) * this.scale;
      this.ty = rect.height / 2 - (n.y + n.h / 2) * this.scale;
      this.world.style.transition = "transform 240ms cubic-bezier(.2,.8,.2,1)";
      setTimeout(() => (this.world.style.transition = ""), 250);
      this._applyTransform();
    }
  }

  window.BranchCanvas = BranchCanvas;
})();
