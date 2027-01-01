/* Trail Atlas. The map, the accessible controls and the URL share one selection. */
(() => {
  const labels = {
    world: "World",
    atlas: "Journey",
    story: "Route",
    fork: "Path",
  };

  const number = (i) => String(i + 1).padStart(2, "0");
  const stamp = (value) =>
    typeof value === "number" ? value * 1000 : Date.parse(value) || 0;
  const date = (t, year = true) =>
    t
      ? new Date(t).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: year ? "numeric" : undefined,
        })
      : "Undated";
  const text = (value, len = 100) => {
    const s = String(value || "")
      .replace(/\s+/g, " ")
      .trim();
    return s.length > len ? s.slice(0, len - 1).trim() + "…" : s;
  };
  const headline = (s) =>
    text(s, 450)
      .replace(
        /^Merge pull request #(\d+) from .+$/i,
        "Combined changes from review #$1",
      )
      .replace(/\s+\(#\d+\)$/, "")
      .replace(
        /^(fix|feat|chore|docs|refactor|test|style|build|ci|perf)(\([^)]+\))?!?:\s*/i,
        "",
      )
      .replace(/^./, (c) => c.toUpperCase());
  const symbol = (d, n = 18) =>
    `<svg width="${n}" height="${n}" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" fill="none" aria-hidden="true"><path d="${d}"/></svg>`;
  const arrow = symbol("M4 12h16m-6-6 6 6-6 6"),
    mountain = symbol("M2 20L10 4l5 10 3-6 5 12H2Zm5-10 3 2 2-2", 21);
  const play = symbol("M7 4l12 8-12 8z", 16),
    pause = symbol("M8 5v14m8-14v14", 16);
  // A category is an interpretation of public project metadata, never a claim
  // about the repository's dependencies. Explicit choices live in this browser.
  const habitats = [
    [
      "Fir valley",
      "Mixed projects",
      "Open meadows, evergreens and a winding river.",
    ],
    [
      "Coastal heath",
      "Web & publishing",
      "Low maritime hills, pools and a striped lighthouse.",
    ],
    [
      "Signal forest",
      "Agents & automation",
      "Tall conifers and a relay mast above the canopy.",
    ],
    [
      "Amber grove",
      "Art & media",
      "Sunlit birch crowns, warm grass and scattered boulders.",
    ],
    [
      "Alpine pass",
      "Native apps",
      "Snowfields, frosted spruce and stone cairns.",
    ],
    [
      "Basalt gorge",
      "Tools & infrastructure",
      "Dark rock ledges and clusters of columnar basalt.",
    ],
  ];
  const clues = [
    [
      2,
      /(?:agent|assistant|personal[-_]?mcp|mcp[-_ ]?server|automation|chatbot|voice[- ]?(?:bot|control)|bot[-_]|[-_]bot|generative[- ]ai)/i,
    ],
    [
      3,
      /(?:video|photo|image|music|audio|media|clip-|gaussian|comic|canvas|illustration|artwork|render|animation|graphics)/i,
    ],
    [
      1,
      /(?:website|web[- ]?site|personal-site|portfolio|landing page|salespage|publishing|template|blog|\.com\b|social-|web app)/i,
    ],
    [4, /(?:iphone|ipad|\bios\b|macos|android|mobile app|swiftui|watchos)/i],
    [
      5,
      /(?:server|hardware|raspberry|\bapi\b|\bcli\b|framework|hammerspoon|network|security|printer|verify|format|database|robotics|firmware)/i,
    ],
  ];
  const byLanguage = {
    Swift: 4,
    Kotlin: 4,
    "Objective-C": 4,
    HTML: 1,
    CSS: 1,
    TypeScript: 1,
    JavaScript: 1,
    Python: 5,
    C: 5,
    "C++": 5,
    Rust: 5,
    Go: 5,
    Lua: 5,
    GLSL: 3,
  };
  // Carry forward saved places and terrain choices from the original app.
  function readPreference(key) {
    const current = localStorage.getItem(key);
    if (current !== null) return current;
    const oldKey = key.replace(/^gtl\./, "atc.");
    const previous = localStorage.getItem(oldKey);
    if (previous !== null) {
      localStorage.setItem(key, previous);
      localStorage.removeItem(oldKey);
    }
    return previous;
  }
  function habitat(key, r) {
    const storage = "gtl.terrain." + key;
    let manual = null;
    try {
      manual = readPreference(storage);
    } catch {}
    if (!/^[0-5]$/.test(manual)) manual = null;
    const match =
      clues.find(([, re]) => re.test(r.name)) ||
      clues.find(([, re]) => re.test(r.description || ""));
    const automatic = match?.[0] ?? byLanguage[r.language] ?? 0;
    const id = manual !== null ? Number(manual) : automatic;
    const reason =
      manual !== null
        ? "Chosen on this device"
        : match
          ? "Matched “" +
            (r.name.match(match[1]) ||
              (r.description || "").match(match[1]))[0] +
            "”"
          : automatic
            ? "Based on " + r.language
            : "No specific category matched";
    return { id, manual, reason, storage };
  }
  const changeIcon = symbol(
    "M2 12h6m8 0h6m-6 0a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    16,
  );
  const emptyStory = { trunk: [], forks: [] };
  const lastPlace = (demo) => demo ? "gtl.demo.place" : "gtl.trail.place";
  function readPlace(demo) {
    try {
      return new URLSearchParams(readPreference(lastPlace(demo)) || "");
    } catch {
      return new URLSearchParams();
    }
  }
  function journeySummary(plan, main) {
    const { forks, trunk } = plan.data;
    const most = (size) =>
      forks.reduce((best, f) => (size(f) > size(best) ? f : best), null);
    const family = most((f) => f?.names.length || 0);
    if (family?.names.length >= 4 && family.refs.length > 1) {
      const tip = family.refs
        .at(-1)
        .names[0].split("/")
        .pop()
        .replace(/[-_]+/g, " ");
      return `${family.names.length} branch names mark ${family.refs.length} stops along the trail to ${tip}.`;
    }
    const shared = most((f) => f?.joins.length || 0);
    if (shared?.joins.length > 1) {
      return `One side trail fed work back into ${main} at ${shared.joins.length} different merges.`;
    }
    if (plan.mergesCount)
      return `${plan.mergesCount} ${plan.mergesCount === 1 ? "merge brought" : "merges brought"} changes back to ${main}.`;
    if (forks.length)
      return `${forks.length} side ${forks.length === 1 ? "trail branches" : "trails branch"} away from ${main}.`;
    if (trunk.length === 1) return "One save is visible on " + main + ".";
    return trunk.length
      ? `The map follows ${trunk.length} saves along ${main}.`
      : "No connections are visible yet.";
  }
  function signTitle(name) {
    if (name.length <= 54) return name;
    const first = name.split(/, |: | \(| — /).find(Boolean);
    if (first.length >= 18 && first.length <= 54) return first;
    return (
      name
        .slice(0, 54)
        .replace(/\s+\S*$/, "")
        .replace(/[,.:]$/, "") + "…"
    );
  }

  window.TrailAtlas = class {
    constructor(view, helpers) {
      Object.assign(this, helpers);
      this.view = view;
      this.loaded = new Map();
      this.tilt = false;
      this.scope = "all";
      this.view.innerHTML = `<section id="trail" aria-label="Trail Atlas">
    <div class="trail-scene">
     <canvas aria-hidden="true"></canvas>
     <div class="trail-pins"></div>
     <div class="trail-levels" role="group" aria-label="Zoom level"></div>
     <button class="trail-angle" data-trail="tilt" aria-label="Change camera angle" title="Change camera angle">
       <svg viewBox="0 0 32 32" width="25" height="25" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 13l14-7 14 7-14 7z M2 18l14 7 14-7 M16 2v4 M16 25v5"/></svg>
     </button>
     <div class="trail-track"></div>
     <div class="trail-maptools"></div>
    </div>
    <section class="trail-dock">
      <section class="path-stops" aria-label="Path stops" hidden>
        <h2>Path stops <span class="path-count"></span></h2>
        <div class="path-stop-list"></div>
      </section>
      <div class="trail-reading">
        <div class="trail-caption" aria-live="polite"></div>
        <div class="trail-place"></div><div class="trail-context"></div>
      </div>
      <div class="trail-actions"></div>
      <div class="trail-keys" aria-label="Keyboard shortcuts">
        <span class="trail-move"></span>
        <span><kbd>Enter</kbd> Open</span>
        <span><kbd>←</kbd> Back</span>
      </div>
    </section>
    <dialog class="trail-journal" aria-labelledby="trail-journal-heading"></dialog>
   </section>`;
      this.root = view.firstElementChild;
      this.$ = (s) => this.root.querySelector(s);
      this.land = new window.TrailLandscape(this.$(".trail-scene"));
      this.stopObserver = new ResizeObserver(() => this.centerStop());
      this.stopObserver.observe(this.$(".path-stop-list"));
      this.land.onZoom = (forward) => {
        const order = Object.keys(labels),
          idx = order.indexOf(this.level);
        const level = order[idx + (forward ? 1 : -1)];
        if (this.level === "world" && forward) {
          if (this.hovered != null && this.visible?.[this.hovered]) {
            this.action("visit", this.hovered);
            return;
          }
          if (!this.visited && this.visible?.length !== 1) return;
        }
        if (this.project && level) this.action("level", level);
      };
      for (const event of ["pointerover", "pointerout", "focusin", "focusout"])
        this.root.addEventListener(event, (e) =>
          this.syncHover(e, event === "pointerover" || event === "focusin"),
        );
      this.root.onclick = (e) => {
        const el = e.target.closest("[data-trail]");
        if (el && !el.disabled) this.action(el.dataset.trail, el.dataset.value);
      };
      this.root.onchange = (e) => {
        if (e.target.dataset.select)
          this.action(e.target.dataset.select, e.target.value);
        if (e.target.type === "range") this.render();
      };
      this.root.oninput = (e) => {
        if (e.target.type === "range") {
          this.pause();
          this.current = this.events[+e.target.value]?.id;
          this.render(true);
          this.remember();
        }
      };
    }
    restore(q) {
      this.pause();
      this.look = null;
      this.tilt = false;
      // Accept existing shared links as well as the public scale names.
      this.visited = q.has("project");
      this.comparing = q.get("compare") === "1" || q.get("level") === "fork";
      this.hovered = null;
      this.panel = 0;
      const level = q.get("level");
      this.level = Object.hasOwn(labels, level)
        ? level
        : Object.keys(labels).find((k) => labels[k].toLowerCase() === level) ||
          "world";
      this.key = q.get("project") || "";
      this.current = q.get("stop") || "";
      this.landmark = "";
      this.version = q.get("version") || "";
      this.alternative = q.get("other") || "";
      this.side = q.get("side") === "main" ? 0 : 1;
      this.filter = q.get("filter") === "changes" ? "changes" : "all";
      this.scope = "all";
      this.query = "";
      this.pages = Math.max(1, Math.min(30, parseInt(q.get("pages"), 10) || 1));
    }
    save(q) {
      if (!this.key) return;
      q.set("level", labels[this.level].toLowerCase());
      if (this.level === "world" && !this.visited) return;
      q.set("project", this.key);
      if (this.comparing && this.level === "fork") q.set("compare", "1");

      if (this.current) q.set("stop", this.current);
      if (this.version) q.set("version", this.version);
      if (this.alternative) q.set("other", this.alternative);
      if (this.filter !== "all") q.set("filter", this.filter);
      if (this.side === 0) q.set("side", "main");
      if (this.pages > 1) q.set("pages", this.pages);
    }
    remember() {
      const q = new URLSearchParams({ view: "atlas" });
      this.save(q);
      history.replaceState(null, "", "#" + q);
      if (this.level !== "world" && this.key)
        try {
          localStorage.setItem(lastPlace(this.data.demo), q.toString());
        } catch {}
    }
    async request(route, args) {
      const url =
        "/" + route + "?" + new URLSearchParams({ repo: this.key, ...args });
      if (this.loaded.has(url)) return this.loaded.get(url);
      const entry = { loading: true };
      this.loaded.set(url, entry);
      try {
        entry.value = await this.get(url);
      } catch (e) {
        entry.error = e.message;
      }
      entry.loading = false;
      if (this.loaded.get(url) === entry && this.root.isConnected) {
        this.render();
        if (
          !this.busy &&
          this.level !== "world" &&
          !this.$(".trail-journal").open
        )
          this.remember();
      }
    }
    read(route, args = {}) {
      const url =
        "/" + route + "?" + new URLSearchParams({ repo: this.key, ...args });
      if (!this.loaded.has(url)) this.request(route, args);
      return this.loaded.get(url);
    }
    refresh() {
      this.loaded.clear();
    }
    update(d) {
      const query = this.searchInput.value.trim().toLowerCase();
      const searching = query !== this.query;
      if (query !== this.query) {
        if (query) {
          this.level = "world";
          this.visited = false;
          this.scope = "all";
          this.pause();
        }
        this.query = query;
        if (query) this.key = "";
      }
      if (this.data?.synced !== d.synced) this.refresh();
      if (
        this.data?.repos?.[this.key] &&
        d.repos[this.key] &&
        this.level !== "world"
      ) {
        const signature = (r) =>
          Object.entries(r.branches)
            .map(([name, b]) => name + "=" + b.oid)
            .join("|");
        if (
          signature(this.data.repos[this.key]) !== signature(d.repos[this.key])
        )
          this.refresh();
      }
      this.data = d;
      this.catalog = d.repos;
      this.render();
      if (searching) this.remember();
    }
    projects() {
      const entries = Object.entries(this.catalog).map(([key, r]) => {
        const latest = Math.max(
          stamp(r.date),
          ...Object.values(r.branches).map((b) => stamp(b.committedDate)),
        );
        const name = r.name.toLowerCase();
        const rank = !this.query
          ? 0
          : name === this.query
            ? 3
            : name.startsWith(this.query)
              ? 2
              : name.includes(this.query)
                ? 1
                : 0;
        return { key, r, latest, rank };
      });
      return entries
        .filter(
          ({ key, r }) =>
            (this.scope === "all" || r.local) &&
            (!this.query ||
              [key, r.description, ...Object.keys(r.branches)]
                .join(" ")
                .toLowerCase()
                .includes(this.query)),
        )
        .sort(
          (a, b) =>
            b.rank - a.rank ||
            b.latest - a.latest ||
            a.key.localeCompare(b.key),
        );
    }
    prepareHistory() {
      const { r } = this.project;
      const branch = r.branches[this.version];
      this.busy = !!(this.mapData?.loading && this.current);
      this.problem = "";
      this.more = false;
      let rows = [];
      if (branch?.oid) {
        for (let page = 0; page < this.pages; page++) {
          const res = this.read("history", { sha: branch.oid, page });
          if (res.loading) {
            this.busy = true;
            break;
          }
          if (res.error) {
            this.problem +=
              " Couldn’t load saved changes. Showing the latest available version.";
            break;
          }
          rows.push(...res.value);
          this.more = res.value.length === 30;
          if (!this.more) break;
        }
        if (!rows.length && branch.committedDate)
          rows.push([
            branch.oid,
            branch.committedDate,
            branch.author,
            branch.messageHeadline,
          ]);
      }
      // A Journey landmark may predate the first page of the branch log.
      const historic = this.mapData?.value?.trunk.find(
        (c) => c.id === (this.landmark || this.current),
      );
      if (
        this.version === this.main &&
        historic &&
        !rows.some((r) => r[0] === historic.id)
      ) {
        this.landmark = historic.id;
        rows.push([historic.id, historic.date, "", historic.title]);
      }
      this.saves = rows.map(([id, day, author, msg]) => ({
        id,
        t: stamp(day),
        author,
        title: headline(msg) || "Saved change",
        branch: this.version,
      }));
      // Keep the selected tip reachable even if it was a sync from main.
      const regular = this.saves.filter(
        (e) =>
          e.id === branch?.oid ||
          !/^Merge (branch|remote-tracking branch) /i.test(e.title),
      );
      const changes =
        this.filter === "all" && regular.length ? regular : this.saves;
      this.events = [...changes].sort((a, b) => a.t - b.t);
      const idx = this.events.findIndex((e) => e.id === this.current);
      this.index = idx < 0 ? this.events.length - 1 : idx;
      this.event = this.events[this.index];
      if (!this.busy && this.event) this.current = this.event.id;
      this.alternatives = Object.keys(r.branches)
        .filter((n) => n !== this.main)
        .sort(
          (a, b) =>
            stamp(r.branches[b].committedDate) -
            stamp(r.branches[a].committedDate),
        );
      if (!this.alternatives.includes(this.alternative)) {
        this.alternative =
          this.alternatives.find((n) => n === this.event?.branch) ||
          this.alternatives[0];
      }
    }
    btn(act, label, cls = "", val = "", attrs = "") {
      return `<button data-trail="${act}" data-value="${this.esc(val)}" class="${cls}" ${attrs}>${label}</button>`;
    }
    select(act, caption, choices, value) {
      return `<label class="trail-picker"><span>${this.esc(caption)}</span><select data-select="${act}" aria-label="${this.esc(caption)}">${choices.map(([k, label]) => `<option value="${this.esc(k)}" ${value === k ? "selected" : ""}>${this.esc(label)}</option>`).join("")}</select></label>`;
    }
    inspect(branch, title, commit = "", tab = "") {
      return `<button data-act="openRepoBranch" data-repo="${this.esc(this.key)}" data-branch="${this.esc(branch)}" data-commit="${this.esc(commit)}" data-tab="${tab}" class="trail-link">${title} ${this.icon("external", 13)}</button>`;
    }
    set(selector, html) {
      const el = this.$(selector);
      if (el._content === html) return;
      const focus = el.contains(document.activeElement)
        ? document.activeElement
        : null;
      el.innerHTML = html;
      el._content = html;
      if (focus) {
        const target = [...el.querySelectorAll("button,select,input")].find(
          (b) =>
            b.dataset.trail === focus.dataset.trail &&
            b.dataset.value === focus.dataset.value &&
            b.dataset.select === focus.dataset.select &&
            b.tagName === focus.tagName,
        );
        target?.focus({ preventScroll: true });
      }
    }
    pin(i, label, info, active, extra = "") {
      const kind = this.level;
      const n = kind === "fork" ? ["A", "B"][i] : number(this.start + i);
      this.rows.push({ label, info, active, extra, n });
      const t = kind === "story" && this.visible[i].t;
      const tooltip = t
        ? label +
          " · " +
          date(t) +
          " · " +
          new Date(t).toLocaleTimeString(undefined, {
            hour: "2-digit",
            minute: "2-digit",
          })
        : label;
      const short =
        kind !== "fork"
          ? label
          : i
            ? this.alternative
              ? "Alternative"
              : "Latest save"
            : this.alternative
              ? "Main version"
              : "Previous save";
      return this.btn(
        "pin",
        `<span class="trail-sign"><b>${n}</b><span>${this.esc(short)}</span></span><i></i>`,
        "trail-marker",
        i,
        `aria-label="${this.esc(label)}" aria-pressed="${active}" title="${this.esc(tooltip)}"`,
      );
    }
    terrainNote() {
      const { id, manual, reason } = habitat(this.key, this.project.r);
      const [name, category, desc] = habitats[id];
      this.set(
        ".trail-place",
        `<details class="trail-terrain"><summary>${mountain} ${name} <span>${this.esc(category)}</span></summary>
       <p>${desc} ${this.esc(reason)}.</p>
       ${this.select("terrain", "Terrain", [["auto", "Automatic"], ...habitats.map(([title], i) => [String(i), title])], manual ?? "auto")}</details>`,
      );
    }
    pathStops() {
      const panel = this.$(".path-stops");
      const show =
        this.level === "fork" &&
        !this.comparing &&
        !!this.event &&
        !!this.project;
      const entering = panel.hidden;
      panel.hidden = !show;
      this.set(
        ".trail-move",
        show
          ? "<kbd>↑</kbd> Next &nbsp; <kbd>↓</kbd> Previous"
          : "<kbd>↑</kbd><kbd>↓</kbd> Move",
      );
      if (!show) return;
      const list = this.$(".path-stop-list");
      const previous = list.querySelector('[aria-current="step"]');
      // Arrow repeats and commit detail responses only move the highlight.
      const changed =
        this.pathEvents?.length !== this.events.length ||
        this.events.some((e, i) => {
          const old = this.pathEvents[i];
          return e.id !== old.id || e.t !== old.t || e.title !== old.title;
        });
      if (changed) {
        this.pathEvents = this.events;
        this.set(
          ".path-stop-list",
          this.events
            .map((e, i) =>
              this.btn(
                "stop",
                `<b>${number(i)}</b><span>${this.esc(e.title)}</span><small>${date(e.t, false)}</small>`,
                "path-stop",
                e.id,
                `title="${this.esc(e.title)}" tabindex="-1"`,
              ),
            )
            .join(""),
        );
      }
      const current = list.children[this.index];
      if (!entering && previous === current) return;
      previous?.removeAttribute("aria-current");
      if (previous) previous.tabIndex = -1;
      current.setAttribute("aria-current", "step");
      current.tabIndex = 0;
      this.$(".path-count").textContent =
        `${this.index + 1} of ${this.events.length}`;
      this.centerStop();
      this.$(".trail-reading").scrollTop = 0;
    }
    centerStop() {
      // Scroll only the list. Scrolling its ancestors would move the scene.
      const list = this.$(".path-stop-list");
      const current = list.querySelector('[aria-current="step"]');
      if (current && list.clientHeight)
        list.scrollTop =
          current.offsetTop - (list.clientHeight - current.offsetHeight) / 2;
    }
    readingList() {
      const { esc } = this;
      const rows = this.rows
        .map(({ label, info, active, extra, n }, j) =>
          this.btn(
            "pin",
            `<span class="trail-num">${n}</span><span class="trail-name">${esc(label)}</span><span class="trail-date">${extra}${esc(info)}</span>`,
            "trail-item",
            j,
            `aria-pressed="${active}"`,
          ),
        )
        .join("");
      const tag =
        this.level === "atlas"
          ? "Recent projects"
          : this.level === "story"
            ? "Along this route"
            : "Version comparison";
      let files = "";
      if (this.fileChanges?.length) {
        files = `<details class="trail-files"><summary>Changed files (${this.fileChanges.length})</summary>${this.fileChanges.map((line) => `<div>${esc(line.split("\t").slice(1).join(" → "))}</div>`).join("")}</details>`;
      }
      const source =
        this.level === "fork" && this.comparing && this.event
          ? `<div class="trail-origin">From ${esc(this.project.r.name)} · ${date(this.event.t)}<br/>${esc(this.event.title)}</div>`
          : "";
      this.set(
        ".trail-context",
        (rows
          ? `<section class="trail-list"><h2>${tag}</h2>${rows}</section>`
          : "") +
          files +
          source,
      );
    }
    caption(meta, title, desc, links = "") {
      this.set(
        ".trail-caption",
        `<div class="trail-eyebrow">${meta}</div><h1>${this.esc(title)}</h1><p>${this.esc(desc)}</p>${links ? `<div class="trail-links">${links}</div>` : ""}`,
      );
    }
    mentions(source) {
      if (!source) return "";
      const words = new Set(source.toLowerCase().split(/[^a-z0-9_-]+/));
      const matches = Object.entries(this.data.repos).filter(
        ([key, r]) =>
          key !== this.key &&
          (source.toLowerCase().includes(key.toLowerCase()) ||
            (r.name.length >= 5 &&
              words.has(r.name.toLowerCase()) &&
              source.includes(r.name))),
      );
      return matches
        .slice(0, 2)
        .map(([key, r]) =>
          this.btn(
            "mention",
            "Mentions " + this.esc(r.name) + " " + this.icon("right", 12),
            "trail-link",
            key,
          ),
        )
        .join("");
    }
    journal() {
      const dialog = this.$(".trail-journal");
      const { esc } = this;
      const days = new Map();
      for (const e of this.events.slice().reverse()) {
        const day = date(e.t);
        if (!days.has(day)) days.set(day, []);
        days.get(day).push(e);
      }
      const tally = (n, word) => n + " " + word + (n === 1 ? "" : "s");
      const summary = [
        tally(days.size, "active day"),
        tally(this.events.length, "saved change"),
      ].join(" · ");
      const sections = [...days.entries()]
        .map(([day, events]) => {
          const note = tally(events.length, "saved change");
          const rows = events
            .map((e) =>
              this.btn(
                "jump",
                `<span>${changeIcon}</span><span><small>${esc(e.author || "Saved change")} · ${e.t ? new Date(e.t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Time unknown"}</small>${esc(e.title)}</span>${arrow}`,
                "trail-row",
                e.id,
                `aria-current="${e === this.event}"`,
              ),
            )
            .join("");
          return `<section><h3>${day}<span>${note}</span></h3>${rows}</section>`;
        })
        .join("");
      dialog.innerHTML = `<header><div class="trail-eyebrow">${mountain} ${esc(this.project.r.name)}</div>${this.btn("dismiss", this.icon("close", 19), "trail-step", "", 'aria-label="Close journal"')}
   <h2 id="trail-journal-heading">Trail journal</h2><p>${summary}</p></header><div class="trail-days">${sections}</div>`;
      dialog.showModal();
      dialog
        .querySelector("[aria-current=true]")
        ?.scrollIntoView({ block: "center" });
    }
    world() {
      const { esc } = this;
      const projects = this.list;
      this.visible = projects;
      const age = (t) =>
        t ? this.age(t / 1000).replace(/(\d[smhdy])$/, "$1 ago") : "";
      const markers = projects
        .map(({ r, key }, i) =>
          this.btn(
            "visit",
            `<span class="trail-sign"><b>${number(i)}</b><span>${esc(r.name)}</span></span><i></i>`,
            "trail-marker",
            i,
            `aria-label="Open ${esc(r.name)} journey" aria-pressed="${key === this.key && this.visited}"`,
          ),
        )
        .join("");
      const rows = projects
        .map(({ key, r, latest }, i) =>
          this.btn(
            "visit",
            `<span class="trail-num">${number(i)}</span><span class="trail-name">${esc(r.name)}<small>${habitats[habitat(key, r).id][0]} · ${r.count} ${r.count === 1 ? "branch" : "branches"}</small></span><span class="trail-date">${esc(age(latest))} ${arrow}</span>`,
            "trail-item",
            i,
            `aria-pressed="${key === this.key && this.visited}"`,
          ),
        )
        .join("");
      const saved = readPlace(this.data.demo),
        resume = this.catalog[saved.get("project")];
      this.set(
        ".trail-caption",
        `<div class="trail-eyebrow">${mountain} World · ${projects.length} ${projects.length === 1 ? "repository" : "repositories"}</div>
      <h1>${this.query || this.scope !== "all" ? "Matching projects" : "All projects"}</h1><p>Choose a project to see its journey.</p>`,
      );
      this.set(".trail-context", `<div class="trail-list">${rows}</div>`);
      this.set(".trail-place", "");
      this.set(".trail-track", "");
      this.set(
        ".trail-actions",
        resume
          ? this.btn(
              "resume",
              "Resume " + esc(text(resume.name, 16)) + " " + arrow,
              "trail-primary",
            )
          : "",
      );
      this.set(".trail-pins", markers);
      this.set(
        ".trail-maptools",
        this.select(
          "scope",
          "Show",
          [
            ["all", "All repositories"],
            ["local", "On this computer"],
          ],
          this.scope,
        ) +
          `<div class="world-guide">Most recent first <b>01 — ${number(Math.max(0, projects.length - 1))}</b></div>`,
      );
      const focus = projects.findIndex((p) => p.key === this.look?.project);
      this.land.show(
        "world",
        focus >= 0 ? focus : this.visited ? this.position : -1,
        this.tilt,
        null,
        projects.map((p) => ({ region: habitat(p.key, p.r).id })),
        undefined,
        focus >= 0 ? { key: this.look.project } : null,
      );
    }
    journey() {
      const { esc, plan, main, version } = this;
      const { r } = this.project;
      const count = Object.keys(r.branches).length;
      const story = this.mapData;
      const list = [main, ...this.alternatives].filter(Boolean);
      const summary = story.loading
        ? "Reading the project history…"
        : story.error
          ? "History map unavailable. You can still open a branch."
          : !count
            ? "No branches have been published yet."
            : this.data.demo
              ? "Follow a hiking guide from its first map to the summit. Open a numbered stop to see what changed."
              : journeySummary(plan, main);
      this.caption(
        `${mountain} Journey · Repository`,
        r.name,
        summary,
        this.inspect(main || "", "Branch graph") +
          (count > 1
            ? this.btn("compare", "Compare branches", "trail-link")
            : "") +
          (story.error ? this.btn("retry", "Retry map", "trail-link") : ""),
      );
      this.terrainNote();
      const groups = new Map();
      const add = (label, name, status) => {
        if (!groups.has(label)) groups.set(label, []);
        groups
          .get(label)
          .push(
            this.btn(
              "branch",
              `<span class="trail-num">${this.icon("branch", 15)}</span><span class="trail-name">${esc(name)}<small>${esc(status)} · ${date(stamp(r.branches[name].committedDate), false)}</small></span>${arrow}`,
              "trail-item",
              name,
              `aria-pressed="${name === version}"`,
            ),
          );
      };
      if (main) add("Main trail", main, "Main branch");
      for (const c of plan.data.trunk)
        for (const name of c.refs || [])
          if (r.branches[name]) add("Main trail", name, "On " + main);
      const known = new Set([
        main,
        ...plan.data.trunk.flatMap((c) => c.refs || []),
      ]);
      for (const f of plan.data.forks) {
        if (!f.names.length) continue;
        const family = f.refs.at(-1).names[0];
        const parent = plan.points.get(f.via);
        const origin = plan.lines[parent?.slot]?.fork?.refs.at(-1)?.names[0];
        const group = origin
          ? "Forked off " + origin
          : f.names.length > 1
            ? "Along " + family
            : "From " + main;
        for (const ref of f.refs)
          for (const name of ref.names) {
            if (!r.branches[name]) continue;
            known.add(name);
            const label =
              ref.merged != null
                ? "Merged into " + main
                : ref.id !== f.tip
                  ? "Earlier checkpoint"
                  : f.incoming
                    ? "Continuing branch"
                    : "Side branch";
            add(
              group,
              name,
              label + (ref.names.length > 1 ? " · Shared tip" : ""),
            );
          }
      }
      for (const name of list)
        if (!known.has(name))
          add(
            story.loading ? "Locating branches" : "Connection unknown",
            name,
            "Branch",
          );
      const branchRows = [...groups]
        .map(
          ([label, rows]) =>
            `<h3 class="family-title">${esc(label)}</h3>${rows.join("")}`,
        )
        .join("");
      const isTip = (p) => p.i === plan.data.trunk.length - 1;
      const eventRows = plan.events
        .map((e, j) =>
          this.btn(
            "mark",
            `<span class="trail-num">${e.chapter ? number(e.chapter - 1) : this.markIcon(e.kind)}</span><span class="trail-name">${esc(e.title)}<small>${esc(e.label)} · ${date(stamp(e.date), false)}</small></span>${arrow}`,
            "trail-item" + (e.chapter ? " chapter-row" : "") + (isTip(e) ? " latest" : ""),
            j,
            `aria-pressed="${this.current === e.id}"`,
          ),
        )
        .join("");
      const notice =
        story.value?.incomplete || plan.limited
          ? '<p class="map-note">Partial map · Only verified connections are drawn. Some routes or landmarks are omitted.</p>'
          : "";
      this.set(
        ".trail-context",
        notice +
          (count
            ? `<div class="journey-tabs">${["History", "Branches"].map((s, i) => this.btn("panel", s + " · " + (i ? count : plan.events.length) + ` <kbd aria-hidden="true">${s[0]}</kbd>`, "", i, `aria-keyshortcuts="${s[0]}" aria-pressed="${i === this.panel}"`)).join("")}</div><div class="journey-items">${this.panel || !eventRows ? branchRows : eventRows}</div>`
            : ""),
      );
      if (this.look && this.showPreview()) return;
      this.set(
        ".trail-actions",
        this.btn(
          "level",
          "Follow " + esc(text(version || "branch", 24)) + " " + arrow,
          "trail-primary",
          "story",
        ),
      );
      this.set(".trail-track", "");
      this.set(
        ".trail-maptools",
        !plan.events.length
          ? ""
          : `<div class="map-key"><span><b></b>${esc(text(main, 15))} ↑</span>${plan.lines.length > 1 ? `<span class="key-side">Side trail</span>` : ""}${plan.mergesCount ? `<span>${this.markIcon("merge")} Merge</span>` : ""}<span>${this.panel ? "Branches" : "Oldest to newest"}</span></div>`,
      );
      const pins = (this.journeyPins = story.value?.trunk.length
        ? this.panel
          ? plan.branchPins
          : plan.pins
        : []);
      const selected = this.panel
        ? pins.findIndex(
            (p) => p.branch === version || p.names?.includes(version),
          )
        : pins.findIndex((p) => p.id === this.current);
      this.set(
        ".trail-pins",
        pins
          .map((p, i) => {
            const name = p.chapter
              ? p.title
              : p.kind === "fork"
                ? p.label
                    .split("/")
                    .pop()
                    .replace(/^\d+-/, "")
                    .replace(/[-_]+/g, " ")
                : p.label;
            const meta = p.chapter
              ? p.i === 0
                ? p.label
                : p.i === plan.data.trunk.length - 1
                  ? "Latest on " + main
                  : p.kind === "merge"
                    ? "Merged"
                    : p.tagged
                      ? p.label
                      : ""
              : "";
            const sub = p.chapter
              ? [meta, date(stamp(p.date), false)].filter(Boolean).join(" · ")
              : p.names?.length > 1
                ? p.names.length + " branch names"
                : "";
            const title = p.chapter ? signTitle(name) : name;
            const latest = p.chapter && isTip(p);
            const glyph = p.chapter && (p.kind === "merge" || p.tagged || latest)
              ? this.markIcon(p.kind) : "";
            return this.btn(
              "feature",
              `<span class="trail-sign"><b>${p.chapter ? number(p.chapter - 1) : this.markIcon(p.kind)}</b><span>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ""}</span></span><i></i>${glyph}`,
              "trail-marker " + (p.chapter ? "chapter " : "family ") + p.kind + (latest ? " latest" : ""),
              i,
              `title="${esc(name)}" aria-label="${esc(name + " · " + (sub || "Open branch"))}" aria-pressed="${i === selected}"`,
            );
          })
          .join(""),
      );
      // Descend while the history request runs. Avoid building a temporary
      // single-track scene just before the real network arrives.
      this.land.show(
        "atlas",
        selected,
        this.tilt,
        story.loading ? null : plan,
        pins,
      );
    }
    // Keyboard exploration is transient. Only activating the row changes
    // the branch, stop, history URL or saved place.
    showPreview() {
      const { trail, value } = this.look;
      const { esc, main } = this;
      const head = trail === "branch" && this.project.r.branches[value];
      const event = trail === "mark" && this.plan.events[value];
      if (!head && !event) return false;
      let plan = this.plan;
      const { forks } = plan.data;
      if (
        head &&
        !plan.refs.has(value) &&
        forks.some((f) => f.names.includes(value))
      ) {
        plan = { ...plan, ...trailPlan(plan.data, main, value, headline) };
      }
      const p = head && plan.refs.get(value);
      const target = event || p || plan.points.get(head.oid);
      const title = event ? event.title : value;
      const description = event
        ? event.label
        : headline(head.messageHeadline) || "Latest save";
      const open = event ? "Open change" : "Follow branch";
      this.set(
        ".trail-actions",
        this.btn(trail, open + " " + arrow, "trail-primary", value),
      );
      this.set(".trail-track", "");
      if (!target) {
        this.set(".trail-pins", "");
        this.set(
          ".trail-maptools",
          `<div class="map-key">${esc(description)} · ${this.mapData.loading ? "Locating branch…" : "Branch location unavailable"}</div>`,
        );
        this.land.show(
          "atlas",
          -1,
          this.tilt,
          this.mapData.loading ? null : plan,
        );
        return true;
      }
      const points = [target];
      const pin = (label, kind, primary = false) =>
        this.btn(
          trail,
          `<span class="trail-sign"><b>${this.markIcon(kind)}</b><span>${esc(label)}</span></span><i></i>`,
          "trail-marker scout " + (primary ? "destination" : "waypoint"),
          value,
          `aria-pressed="${primary}" ${primary ? "" : 'tabindex="-1" aria-hidden="true"'}`,
        );
      let pins = pin(title, event?.kind || "fork", true);
      const join = plan.merges.get(event ? event.i : p?.ref.merged);
      // An indirect merge through another family has no single return edge
      // on this trail. Keep the preview on the selected checkpoint.
      const merge = event || join?.source.slot === p?.slot ? join : null;
      const source = merge?.source || p;
      const route = plan.chain(source);
      const slot = source?.slot || 0;
      if (slot) {
        const fork = plan.lines[route[0].slot].parent;
        points.push(fork);
        pins += pin("Fork", "fork");
        if (merge) {
          route.push({ slot: merge.slot, end: 1 });
          if (!event) {
            points.push(merge.target);
            pins += pin("Merged", "merge");
          }
        }
      } else
        route.push({ slot: 0, end: event ? plan.progress(event.i) : target.t });
      const step = p && p.line.fork.refs.indexOf(p.ref) + 1;
      const checkpoint =
        p && p.line.fork.refs.length > 1
          ? `Stop ${step} of ${p.line.fork.refs.length}`
          : "Branch tip";
      const status = event
        ? date(stamp(event.date))
        : p?.ref.merged != null
          ? "Merged into " + main
          : p
            ? checkpoint
            : value === main
              ? "Main branch"
              : "On " + main;
      this.set(".trail-pins", pins);
      this.set(
        ".trail-maptools",
        `<div class="trail-preview"><strong>${esc(status)}</strong><span>${esc(description)}</span></div>`,
      );
      this.land.show("atlas", 0, this.tilt, plan, points, target, {
        key: trail + "/" + value,
        slot,
        route,
      });
      return true;
    }
    markIcon(kind) {
      if (kind === "merge")
        return symbol(
          "M2 9h20M2 19v-6h20v6M5 9V6m7 3V6m7 3V6M5 18q7-9 14 0",
          16,
        );
      if (kind === "fork" || kind === "main") return this.icon("branch", 16);
      return symbol("M5 21V3m0 1h14l-4 4 4 4H5", 16);
    }
    openBranch(name) {
      this.landmark = "";
      if (this.version !== name) {
        this.resetProject();
        this.version = name;
        this.alternative = name !== this.main ? name : "";
      }
      this.current = this.project.r.branches[name]?.oid || "";
      this.panel = 1;
      this.level = "story";
    }
    openEvent(e) {
      this.openBranch(this.main);
      this.panel = 0;
      this.current = e.id;
      this.filter = "changes";
      this.level = "fork";
      this.comparing = false;
    }
    syncHover(e, active) {
      if (!["world", "atlas"].includes(this.level)) return;
      const el = e.target.closest("[data-trail]");
      if (!el || el.contains(e.relatedTarget)) return;
      const { trail, value } = el.dataset;
      if (this.look && this.level === "atlas") return;
      if (this.look && e.type.startsWith("pointer")) return;
      if (trail === "visit") this.hovered = active ? Number(value) : null;
      if (!["visit", "feature", "mark", "branch"].includes(trail)) return;
      const feature = trail === "feature" ? this.journeyPins?.[value] : null;
      const event = trail === "mark" ? this.plan.events[value] : null;
      const index =
        trail === "branch"
          ? this.journeyPins?.findIndex(
              (p) => p.names?.includes(value) || p.branch === value,
            )
          : event
            ? this.journeyPins?.findIndex(
                (p) => p.id === event.id && p.kind === event.kind,
              )
            : Number(value);
      const button = this.$(".trail-pins").children[index];
      button?.classList.toggle("linked", active);
      if (trail === "visit" || feature) {
        const buttons = this.root.querySelectorAll(
          ".trail-context .trail-item",
        );
        const row =
          trail === "visit"
            ? buttons[index]
            : [...buttons].find((b) =>
                b.dataset.trail === "branch"
                  ? b.dataset.value === feature.branch
                  : this.plan.events[b.dataset.value]?.id === feature.id,
              );
        row?.classList.toggle("linked", active);
        if (
          active &&
          row &&
          el.classList.contains("trail-marker") &&
          innerWidth > 880
        ) {
          const pane = this.$(".trail-reading"),
            rect = row.getBoundingClientRect(),
            area = pane.getBoundingClientRect();
          if (rect.top < area.top || rect.bottom > area.bottom)
            pane.scrollTop += rect.top - area.top - area.height * 0.42;
        }
      }
    }

    render(scrubbing = false) {
      const { esc, icon } = this;
      this.rows = [];
      this.fileChanges = null;
      this.list = this.projects();
      this.position = this.list.findIndex((x) => x.key === this.key);
      if (this.position < 0) {
        this.level = "world";
        this.visited = false;
        this.position = 0;
        this.resetProject();
      }
      this.project = this.list[this.position];
      this.key = this.project?.key || "";

      if (this.project && this.level !== "world") {
        const r = this.project.r;
        this.visited = true;
        this.main =
          r.default && Object.hasOwn(r.branches, r.default)
            ? r.default
            : Object.keys(r.branches)[0];
        if (!Object.hasOwn(r.branches, this.version)) this.version = this.main;
        this.alternatives = Object.keys(r.branches).filter(
          (b) => b !== this.main,
        );
        this.mapData = !this.main
          ? {}
          : this.read("terrain", {
              head: r.branches[this.main].oid,
              count: r.count,
            });
        if (this.level !== "atlas") this.prepareHistory();
        else this.busy = !!this.mapData.loading;
        const info = this.mapData.value || emptyStory;
        const terrain = habitat(this.key, r).id;
        if (
          this.plan?.data !== info ||
          this.plan.version !== this.version ||
          this.plan.terrain !== terrain ||
          this.plan.key !== this.key
        ) {
          this.plan = {
            ...trailPlan(info, this.main, this.version, headline),
            data: info,
            key: this.key,
            terrain,
          };
        }
      }
      this.root.classList.toggle("comparing", !!this.comparing);
      this.root.dataset.level = this.level;
      this.pathStops();
      this.set(
        ".trail-levels",
        Object.entries(labels)
          .map(([key, title], i) =>
            this.btn(
              "level",
              `<strong>${title}</strong><small>${["All repos", "Repository", "Branch", this.comparing ? "Compare" : "Commit"][i]}</small>`,
              "",
              key,
              `aria-pressed="${this.level === key}" ${!this.project || (!this.visited && this.level === "world" && key !== "world" && this.list.length > 1) ? "disabled" : ""}`,
            ),
          )
          .join(""),
      );
      this.$(".trail-angle").setAttribute("aria-pressed", this.tilt);
      if (!this.project) {
        this.set(".trail-maptools", "");
        this.set(".trail-pins", "");
        this.set(".trail-track", "");
        this.set(".trail-context", "");
        this.set(".trail-place", "");
        this.caption(
          "Trail Atlas",
          this.query ? "No matching projects" : "No projects here",
          this.query
            ? "Try a shorter name or clear your search."
            : "Try a different filter or refresh your repositories.",
        );
        this.set(
          ".trail-actions",
          this.btn("clear", "Show all projects", "trail-primary"),
        );
        this.land.show("world", -1, this.tilt, null);
        return;
      }
      let pins = "",
        selected = 0,
        actions = "",
        tools = "",
        track = "";
      const { r } = this.project;
      const changedLevel = this.previous !== this.level;
      if (changedLevel) {
        this.$(".trail-reading").scrollTop = 0;
        this.previous = this.level;
      }
      if (this.level === "world") {
        this.world();
        if (changedLevel)
          this.$(".trail-reading").scrollTop = this.worldScroll || 0;
        return;
      }
      if (this.level === "atlas") {
        this.journey();
        return;
      }
      const branches = this.select(
        "branch",
        "Branch",
        [this.main, ...this.alternatives].filter(Boolean).map((n) => [n, n]),
        this.version,
      );
      if (this.level === "story") {
        const n = this.events.length,
          e = this.event;
        const base = (this.start = maxStart(this.index, n));
        this.visible = this.events.slice(base, base + 5);
        pins = this.visible
          .map((p, j) =>
            this.pin(j, p.title, date(p.t, false), p === e, changeIcon),
          )
          .join("");
        selected = this.index - base;
        tools =
          branches +
          this.select(
            "filter",
            "Show",
            [
              ["all", "Skip routine syncs"],
              ["changes", "All commits"],
            ],
            this.filter,
          );
        if (e) {
          let links = this.btn(
            "journal",
            symbol("M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14", 15) +
              " Trail journal",
            "trail-link",
          );
          links += this.mentions(e.title);
          if (e.branch) links += this.inspect(e.branch, "See changes", e.id);
          if (e.branch && Object.hasOwn(r.branches, e.branch))
            links += this.inspect(e.branch, "Screenshots", "", "screenshots");
          if (this.more && !this.busy)
            links += this.btn("more", "Load earlier changes", "trail-link");
          this.caption(
            `${changeIcon} Saved change · ${date(e.t)}`,
            e.title,
            [
              r.name,
              e.author,
              e.branch === this.main ? "Main version" : e.branch,
            ]
              .filter(Boolean)
              .join(" · "),
            links,
          );
          track = `<div class="trail-playback">${this.btn("replay", this.timer ? pause + " Pause" : play + " Replay", "trail-secondary", "", n < 2 || this.busy ? "disabled" : "")}${this.btn("step", icon("left"), "trail-step", "-1", `aria-label="Previous stop" ${!this.index ? "disabled" : ""}`)}<input aria-label="Route position" type="range" min="0" max="${n - 1}" value="${this.index}" ${n === 1 ? "disabled" : ""}>${this.btn("step", icon("right"), "trail-step", "1", `aria-label="Next stop" ${this.index === n - 1 ? "disabled" : ""}`)}<span class="trail-index">${this.index + 1} / ${n}</span></div>`;
          actions = this.btn(
            "level",
            "Open change " + arrow,
            "trail-primary",
            "fork",
          );
        } else {
          this.caption(
            esc(r.name),
            this.busy ? "Reading history…" : "No stops to show",
            this.busy
              ? "Looking up saved changes."
              : "There are no matching records for this selection.",
          );
          actions = this.btn("level", "Journey", "trail-primary", "atlas");
        }
        if (this.busy || this.problem)
          track += `<div class="trail-note">${this.busy ? "Loading history…" : esc(this.problem) + this.btn("retry", "Try again", "trail-link")}</div>`;
      } else if (!this.comparing) {
        const e = this.event;
        const info = e ? this.read("commit", { sha: e.id }) : null;
        const detail = info?.value;
        const merge = detail?.parents?.length > 1;
        const eventName = merge ? "Merge" : "Commit";
        this.fileChanges = detail?.changes;
        const body = detail?.message?.split("\n").slice(1).join("\n").trim();
        const note = info?.loading
          ? "Reading this change…"
          : info?.error
            ? "Change details unavailable."
            : [
                merge
                  ? "This bridge joins " +
                    detail.parents.length +
                    " lines of work."
                  : "",
                body,
                detail
                  ? (detail.partial ? "At least " : "") +
                    detail.changes.length +
                    " file" +
                    (detail.changes.length === 1 ? "" : "s") +
                    " changed."
                  : "",
              ]
                .filter(Boolean)
                .join("\n\n");
        let links = e ? this.inspect(this.version, "View change", e.id) : "";
        if (this.alternatives.length || this.saves.length > 1)
          links += this.btn(
            "compare",
            this.alternatives.length
              ? "Compare branches"
              : "Compare latest saves",
            "trail-link",
          );
        if (info?.error) links += this.btn("retry", "Try again", "trail-link");
        this.caption(
          `Path · ${eventName} · ${date(e?.t)}`,
          e?.title || (this.busy ? "Reading history…" : "No stop selected"),
          note || "Follow the route to choose a stop.",
          links,
        );
        this.rows = [];
        tools = this.btn(
          "level",
          esc(r.name) + " / " + esc(text(this.version || "Branch", 26)),
          "path-origin",
          "story",
        );
        if (e)
          pins = this.btn(
            "level",
            `<span class="trail-sign"><b>${number(this.index)}</b><span>${esc(e.title)}</span></span><i></i>`,
            "trail-marker",
            "story",
            'aria-pressed="true" aria-label="Return to this stop on the route"',
          );
        const atEnd = this.index === this.events.length - 1;
        actions = this.btn("level", "Back to route", "trail-secondary", "story");
        if (e && this.events.length > 1)
          actions += this.btn(
            "step",
            atEnd ? "Previous stop " + symbol("M20 12H4m6-6-6 6 6 6") : "Next stop " + arrow,
            "trail-primary",
            atEnd ? "-1" : "1",
          );
      } else {
        const a = r.branches[this.main],
          b = r.branches[this.alternative];
        const previous = !b && this.saves[1],
          before = previous
            ? {
                oid: previous.id,
                messageHeadline: previous.title,
                committedDate: previous.t / 1000,
              }
            : a;
        const after = b || a;
        tools = this.btn("detail", "Return to stop", "path-origin");
        if (b)
          tools += this.select(
            "other",
            "Compare",
            this.alternatives.map((k) => [k, k]),
            this.alternative,
          );
        if (!before || (!b && !previous)) {
          this.caption(
            esc(r.name),
            this.busy ? "Looking for versions…" : "One path so far",
            this.problem ||
              "No other version is available to compare. Follow this project’s route to explore its history.",
          );
          actions = this.btn(
            "level",
            "Back to route",
            "trail-primary",
            "story",
          );
        } else {
          selected = this.side;
          const compare = this.read("diff", {
            base: before.oid,
            sha: after.oid,
          });
          const diff = compare.value;
          let status = compare.loading
            ? "Comparing versions…"
            : compare.error
              ? "The comparison is unavailable."
              : "";
          if (diff) {
            if (before.oid === after.oid)
              status = "Both paths end at the same saved change.";
            else if (!b)
              status = "Comparing the previous save with the latest one.";
            else if (diff.ahead === 0 && diff.behind > 0)
              status =
                "The main version already includes this path’s saved changes.";
            else if (diff.behind === 0 && diff.ahead > 0)
              status = "This path builds on the main version.";
            else status = "These paths have different histories.";
            this.fileChanges = diff.changes;
            const n = diff.changes.length;
            status +=
              " " +
              (n
                ? (diff.partial ? "At least " : "") +
                  n +
                  " file" +
                  (n === 1 ? " changed." : "s changed.")
                : this.project.r.local
                  ? "The files match."
                  : "No added changes in this comparison.");
          }
          const variants = [before, after];
          pins = variants
            .map((v, j) =>
              this.pin(
                j,
                (j
                  ? b
                    ? "Alternative"
                    : "Latest save"
                  : b
                    ? "Main version"
                    : "Previous save") +
                  " — " +
                  (headline(v.messageHeadline) || "Saved version"),
                date(stamp(v.committedDate), false),
                j === selected,
              ),
            )
            .join("");
          const chosen = variants[selected],
            branch = selected && b ? this.alternative : this.main;
          this.caption(
            `${icon("branch")} ${esc(b ? branch : selected ? "Latest save" : "Previous save")} · ${date(stamp(chosen.committedDate))}`,
            headline(chosen.messageHeadline) || "Saved version",
            status,
            this.inspect(branch, "View details", chosen.oid) +
              (compare.error
                ? this.btn("retry", "Try again", "trail-link")
                : ""),
          );
          actions =
            this.btn("side", "Switch side", "trail-secondary") +
            this.btn("follow", "Follow route " + arrow, "trail-primary");
        }
      }
      this.terrainNote();
      this.readingList();

      const loadingPath =
        this.level === "fork" &&
        !this.comparing &&
        (this.busy || this.mapData.loading);
      this.set(".trail-maptools", tools);
      this.set(
        ".trail-pins",
        loadingPath
          ? '<span class="path-loading" role="status">Finding this stop…</span>'
          : pins,
      );
      this.set(".trail-actions", actions);
      if (!scrubbing) this.set(".trail-track", track);
      else {
        this.$(".trail-index").textContent =
          this.index + 1 + " / " + this.events.length;
        this.$(".trail-track")._content = null;
      }
      const eventPosition = (event, index) => {
        const position = this.plan.points.get(event?.id);
        if (position) return position;
        return this.plan.walk(
          this.events.length < 2 ? 0.56 : index / (this.events.length - 1),
        );
      };
      let points =
        this.level === "story"
          ? this.visible.map((e, j) => eventPosition(e, this.start + j))
          : [];
      let at = eventPosition(this.event, Math.max(0, this.index));
      if (this.level === "fork" && !this.comparing) {
        const path = this.plan.path;
        const distance = path.stops(this.events)[this.index] ?? 0;
        at = { ...path.at(distance), path, distance };
      }
      const before = points[selected - 1] || at;
      const after = points[selected + 1] || at;
      const bend =
        (after.x - before.x) /
        Math.max(6, Math.hypot(after.x - before.x, after.z - before.z));
      if (this.level === "fork" && pins) {
        points = this.comparing
          ? [
              this.plan.lines[0].at(1),
              this.plan.points.get(r.branches[this.alternative]?.oid) || at,
            ]
          : [at];
      }
      // Wait for the requested stop instead of travelling from a temporary tip.
      if (loadingPath) return;
      this.land.show(this.level, selected, this.tilt, this.plan, points, {
        ...at,
        bend,
      });
    }
    pause() {
      clearInterval(this.timer);
      this.timer = null;
    }
    focusRow(row = this.$('.trail-item[aria-pressed="true"]')) {
      if (!row) return;
      row.focus({ preventScroll: true });
      if (innerWidth <= 880 && innerHeight < 640) this.view.scrollTop = 0;
      else row.scrollIntoView({ block: "nearest", inline: "nearest" });
      const { trail, value } = row.dataset;
      if (trail === "visit") {
        this.look = { project: this.visible[value].key };
        this.world();
      } else if (trail === "branch" || trail === "mark") {
        this.look = { trail, value };
        this.showPreview();
      }
    }
    handleKey(e) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        this.$(".trail-journal").open
      )
        return false;
      const target = e.target;
      if (
        target.isContentEditable ||
        target.closest("input, textarea, select, dialog")
      ) {
        if (
          e.key === "Escape" &&
          (this.root.contains(target) ||
            (target === this.searchInput && !target.value))
        ) {
          target.blur();
          return true;
        }
        return false;
      }
      if (target !== document.body && !this.root.contains(target)) return false;
      const key = e.key;
      const panel = this.level === "atlas" && ["b", "h"].includes(key);
      const move = key === "ArrowDown" || key === "ArrowUp";
      const back = key === "ArrowLeft" || key === "Escape";
      const open = key === "Enter" || key === "ArrowRight";
      if (!panel && !move && !back && !open) return false;
      // Native Enter activates the focused control. Never also drill down.
      if (
        key === "Enter" &&
        !e.repeat &&
        !target.matches('.path-stop[aria-current="step"]') &&
        target.closest("button, a, summary")
      ) {
        return false;
      }
      e.preventDefault();
      if (e.repeat && !move) return true;
      if (back) {
        if (this.level === "world" && this.look) {
          this.look = null;
          target.blur();
          this.world();
          return true;
        }
        this.back();
        this.focusRow();
        return true;
      }
      if (!this.project) return true;
      if (panel) {
        this.action("panel", key === "b" ? 1 : 0);
        this.focusRow(
          this.$('.trail-item[aria-pressed="true"]') || this.$(".trail-item"),
        );
        return true;
      }
      const browsing = this.level === "world" || this.level === "atlas";
      const rows = [
        ...this.root.querySelectorAll(".trail-context .trail-item"),
      ];
      const current =
        rows.find((r) => r === target) ||
        rows.find((r) => r.getAttribute("aria-pressed") === "true");
      if (open) {
        if (target.matches(".trail-item, .trail-marker")) target.click();
        else if (this.level === "world")
          (current || rows[0] || this.$('[data-trail="mention"]'))?.click();
        else if (this.level === "fork" && !this.comparing) {
          this.$(
            ".trail-caption [data-act], .trail-caption a, .trail-files summary",
          )?.click();
        } else this.$(".trail-actions .trail-primary")?.click();
        return true;
      }
      // Path follows the camera's heading. Other views follow list order.
      const forward =
        this.level === "fork" && !this.comparing ? "ArrowUp" : "ArrowDown";
      const delta = key === forward ? 1 : -1;
      if (browsing) {
        const index = current
          ? rows.indexOf(current) + delta
          : delta > 0
            ? 0
            : rows.length - 1;
        this.focusRow(rows[index] || current);
      } else if (this.comparing) {
        if (rows[this.side + delta]) this.action("side");
        this.$('[data-trail="follow"]')?.focus({ preventScroll: true });
      } else if (!this.busy && this.events[this.index + delta]) {
        this.action("step", delta);
        if (this.level === "story") this.focusRow();
        else {
          this.$('.path-stop[aria-current="step"]')?.focus({
            preventScroll: true,
          });
          if (innerWidth <= 880) this.view.scrollTop = 0;
        }
      }
      return true;
    }
    back() {
      if (this.$(".trail-journal").open) return;
      if (this.level === "fork" && this.comparing) {
        this.action("detail");
        return;
      }
      const order = Object.keys(labels);
      if (this.level !== "world")
        this.action("level", order[order.indexOf(this.level) - 1]);
    }
    resetProject() {
      this.look = null;
      this.landmark = "";
      this.pages = 1;
      this.panel = 0;
      this.comparing = false;
      this.side = 1;
      this.version = this.current = this.alternative = "";
      this.filter = "all";
      this.pause();
    }
    action(act, val) {
      const old = this.level;
      if (act !== "tilt") this.look = null;
      if (old === "world") {
        this.worldScroll = this.$(".trail-reading").scrollTop;
        this.hovered = null;
      }
      if (act !== "replay" && act !== "tilt") this.pause();
      switch (act) {
        case "journal":
          this.render();
          this.journal();
          return;
        case "dismiss":
          this.$(".trail-journal").close();
          return;
        case "jump":
          this.$(".trail-journal").close();
          this.current = val;
          this.alternative = "";
          break;
        case "terrain": {
          const { storage } = habitat(this.key, this.project.r);
          try {
            if (val === "auto") localStorage.removeItem(storage);
            else if (habitats[val]) localStorage.setItem(storage, val);
          } catch {
            return;
          }
          this.terrainNote();
          this.$(".trail-terrain").open = true;
          this.$(".trail-terrain select").focus({ preventScroll: true });
          break;
        }
        case "tilt":
          this.tilt = !this.tilt;
          break;
        case "visit": {
          const target = this.visible[val];
          if (this.key !== target.key) {
            this.key = target.key;
            this.resetProject();
          }
          this.level = "atlas";
          break;
        }
        case "panel":
          this.panel = Number(val);
          break;
        case "feature": {
          const p = this.journeyPins[val];
          if (p.branch) this.openBranch(p.branch);
          else this.openEvent(p);
          break;
        }
        case "branch":
          this.openBranch(val);
          break;
        case "mark":
          this.openEvent(this.plan.events[val]);
          break;
        case "detail":
          this.comparing = false;
          break;
        case "compare":
          this.level = "fork";
          this.comparing = true;
          break;
        case "level":
          this.comparing = false;
          this.level = val;
          break;
        case "mention":
          this.searchInput.value = this.query = "";
          this.scope = "all";
          this.level = "atlas";
          this.key = val;
          this.resetProject();
          break;
        case "project":
          this.key = val;
          this.resetProject();
          break;
        case "scope":
          this.scope = val;
          this.visited = false;
          break;
        case "clear":
          this.scope = "all";
          this.searchInput.value = this.query = "";
          break;
        case "pin":
          if (this.level === "story") {
            if (this.current === this.visible[val].id) this.level = "fork";
            this.current = this.visible[val].id;
            this.alternative = "";
          } else this.side = Number(val);
          break;
        case "other":
          this.alternative = val;
          this.side = 1;
          break;
        case "side":
          this.side = 1 - this.side;
          break;
        case "filter":
          this.filter = val;
          this.current = "";
          break;
        case "resume":
          this.searchInput.value = "";
          this.restore(readPlace(this.data.demo));
          break;
        case "follow":
          this.version =
            this.side && this.alternative ? this.alternative : this.main;
          this.current =
            !this.alternative && !this.side
              ? this.saves[1]?.id
              : this.project.r.branches[this.version]?.oid;
          this.filter = "changes";
          this.pages = 1;
          this.level = "story";
          break;
        case "stop":
          this.current = val;
          this.alternative = "";
          break;
        case "step":
          this.current = this.events[this.index + Number(val)].id;
          this.alternative = "";
          break;
        case "more":
          this.pages++;
          break;
        case "retry":
          this.refresh();
          break;
        case "replay":
          if (this.timer) {
            this.pause();
            break;
          }
          this.current = this.events[0].id;
          this.timer = setInterval(() => {
            if (document.hidden || this.busy) return;
            if (this.index + 1 < this.events.length)
              this.current = this.events[this.index + 1].id;
            if (this.index + 2 >= this.events.length) this.pause();
            this.render();
            this.remember();
          }, 3600);
          break;
      }
      if (this.level !== old) {
        this.tilt = false;
        if (this.level !== "fork") this.comparing = false;
        if (innerWidth <= 880) this.view.scrollTop = 0;
      }
      this.render();
      if (
        this.level !== old ||
        act === "mention" ||
        act === "branch" ||
        act === "compare"
      )
        this.saveHash();
      this.remember();
    }
    destroy() {
      this.pause();
      this.stopObserver.disconnect();
      this.land.destroy();
    }
  };
  function floor5(i) {
    return Math.floor(i / 5) * 5;
  }
  function maxStart(i, n) {
    return Math.max(0, Math.min(floor5(i), n - 5));
  }
})();
