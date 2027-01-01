/* Journey layout. Keep screen depth in first-parent order. A branch name
   identifies a point on a trail, not necessarily a trail of its own. */
function trailPlan(data, main, version, headline) {
  const { trunk, forks } = data,
    last = trunk.length - 1;
  const chosen = forks.find((f) => f.names.includes(version));
  const owners = new Map();
  for (const f of forks) for (const id of f.ids) owners.set(id, f);
  // Keep ancestors with their children when bounding a very dense map.
  const shown = new Set();
  function include(f) {
    const chain = [];
    while (f && !shown.has(f)) {
      chain.push(f);
      f = owners.get(f.via);
    }
    if (shown.size + chain.length <= 24)
      chain.reverse().forEach((p) => shown.add(p));
  }
  if (forks.length > 24) include(chosen);
  for (const f of [...forks].sort(
    (a, b) =>
      b.start - a.start || b.joins.length - a.joins.length || b.count - a.count,
  ))
    include(f);

  const events = [],
    bridges = [];
  const subject = (c) => {
    const name = c.title.match(/^Merge pull request #\d+ from (.+)/i)?.[1];
    if (
      name &&
      (!c.subject || /resolve conflicts|merge main/i.test(c.subject))
    ) {
      const topic = name
        .split("/")
        .pop()
        .replace(/^\d+-/, "")
        .replace(/[-_]+/g, " ");
      return topic[0]?.toUpperCase() + topic.slice(1);
    }
    return headline(c.subject || c.title).replace(/^initial commit:\s*/i, "");
  };
  // One story stop per save, even when it is both a release and a merge.
  trunk.forEach((c, i) => {
    const merge = c.parents.length > 1,
      review = c.title.match(/\(#(\d+)\)\s*$/);
    if (merge) bridges.push(i);
    const kind = merge
      ? "merge"
      : c.tags.length
        ? "tag"
        : i === 0
          ? "start"
          : i === last
            ? "tip"
            : review
              ? "review"
              : /^(?:feat(?:\([^)]+\))?!?:|release\s+v?\d)/i.test(c.title)
                ? "feature"
                : "save";
    const label =
      [
        i === 0 ? (c.parents.length ? "Earliest shown" : "First save") : "",
        ...c.tags,
        merge
          ? "Merged into " + main
          : review
            ? "Review #" + review[1]
            : kind === "feature"
              ? "Feature"
              : "",
        i === last && i > 0 ? "Latest on " + main : "",
      ]
        .filter(Boolean)
        .join(" · ") || "Saved change";
    events.push({
      i,
      id: c.id,
      date: c.date,
      title: subject(c),
      label,
      kind,
      tagged: !!c.tags.length,
    });
  });
  // Spread the numbered landmarks across the entire journey. Tags, merges
  // and reviewed changes win over ordinary saves in the same neighborhood.
  const key = new Set(last < 0 ? [] : [0, last]);
  while (key.size < Math.min(6, trunk.length)) {
    let best = -1,
      score = 0;
    for (const e of events) {
      const distance = Math.min(...[...key].map((i) => Math.abs(i - e.i)));
      const priority = e.tagged
        ? 4
        : e.kind === "merge"
          ? 2.6
          : e.kind === "save"
            ? 1
            : 1.6;
      if (distance * priority > score) {
        score = distance * priority;
        best = e.i;
      }
    }
    key.add(best);
  }
  const chapters = [...key].sort((a, b) => a - b);
  chapters.forEach((i, j) => (events[i].chapter = j + 1));
  const story = events.filter((e) => e.chapter || e.kind !== "save");
  const cuts = new Set([...shown].map((f) => f.start));
  const crossings = new Set(bridges);
  const lengths = [0];
  for (let i = 1; i <= last; i++)
    lengths.push(
      lengths[i - 1] + (crossings.has(i) ? 2 : cuts.has(i) ? 0.6 : 0.24),
    );
  const levels = [];
  for (let j = 1; j < chapters.length; j++) {
    const a = chapters[j - 1],
      b = chapters[j];
    for (let i = a; i <= b; i++)
      levels[i] =
        (j - 1 + (lengths[i] - lengths[a]) / (lengths[b] - lengths[a])) /
        (chapters.length - 1);
  }
  const progress = (i) => levels[i] ?? 0.5;
  // Broad turns through long uninterrupted stretches, straighter going
  // around busy junctions. A single save gets just a clearing.
  const bends = Math.min(1, bridges.length / 5);
  const spine = (t) => ({
    x:
      (8 - 4 * bends) * Math.sin(t * (5 + 3 * bends) - 1) +
      1.6 * Math.sin(t * 14),
    z: 38 - 78 * t,
  });
  const points = new Map();
  const lines = [
    {
      at: last === 0 ? () => spine(0.5) : spine,
      names: [main],
      from: 0,
      to: 1,
    },
  ];
  for (const e of events) {
    const t = progress(e.i);
    Object.assign(e, spine(t));
    points.set(e.id, { ...spine(t), t, slot: 0, u: t });
  }
  const features = [],
    refs = new Map(),
    merges = new Map(),
    incoming = new Map();
  for (const f of shown)
    for (const link of f.incoming || []) incoming.set(link.id, link.into);
  // A child may merge before its parent finishes. Reserve room for that
  // return on the shared stretch before assigning positions to either one.
  const deadlines = new Map();
  for (const f of [...shown].reverse()) {
    const limits = f.ids.flatMap((id) =>
      deadlines.has(id) ? [deadlines.get(id)] : [],
    );
    for (const j of f.joins) limits.push(progress(j.end));
    if (limits.length && owners.has(f.via))
      deadlines.set(f.via, Math.min(deadlines.get(f.via) ?? 1, ...limits));
  }
  let limited = shown.size < forks.length;
  const blend = (t) => t * t * (3 - 2 * t);
  const point = (at, t, slot, u) => ({ ...at(u), t, slot, u });
  // Each return is its own edge. Successive merges from a still-growing
  // side trail can therefore feed main at several distinct bridges.
  function connect(a, b, join) {
    if (lines.length >= 49) {
      limited = true;
      return;
    }
    const dx = a.x - spine(a.t).x,
      dy = b.x - spine(b.t).x;
    const at = (u) => {
      const p = spine(a.t + (b.t - a.t) * u);
      return { ...p, x: p.x + dx + (dy - dx) * blend(u) };
    };
    const slot = lines.length;
    lines.push({ at, returning: true, source: a, target: b });
    if (join) merges.set(join.end, { slot, source: a, target: b });
    return slot;
  }
  // Choose the side and distance with the most clearance from trails
  // already present. A child always grows outward from its actual parent.
  const occupied = [];
  const pending = [...shown].sort(
    (a, b) =>
      a.start - b.start ||
      b.ids.length - a.ids.length ||
      a.tip.localeCompare(b.tip),
  );
  while (pending.length) {
    const which = pending.findIndex((f) => points.has(f.via));
    if (which < 0) break;
    const f = pending.splice(which, 1)[0],
      start = points.get(f.via);
    const n = f.ids.length,
      joins = f.joins,
      steps = [start.t];
    const into = points.get(incoming.get(f.tip));
    const indexes = new Map(f.ids.map((id, i) => [id, i + 1]));
    const ends = joins.map((j) => ({
      idx: indexes.get(j.id),
      t: progress(j.end),
    }));
    for (const id of f.ids)
      if (deadlines.has(id))
        ends.push({ idx: indexes.get(id), t: deadlines.get(id) });
    if (into && into.t > start.t) ends.push({ idx: n, t: into.t });
    ends.sort((a, b) => a.t - b.t || a.idx - b.idx);
    let prev = 0;
    for (const { idx, t } of ends) {
      if (idx <= prev || t <= steps[prev]) continue;
      const end = steps[prev] + (t - steps[prev]) * 0.57;
      for (let k = prev + 1; k <= idx; k++)
        steps[k] =
          steps[prev] + ((end - steps[prev]) * (k - prev)) / (idx - prev);
      prev = idx;
    }
    if (prev < n) {
      const gap = Math.max(
        0.035,
        Math.min(1.1 - steps[prev], 0.11 + 0.045 * (n - prev)),
      );
      for (let k = prev + 1; k <= n; k++)
        steps[k] = steps[prev] + (gap * (k - prev)) / (n - prev);
    }
    const offset = start.x - spine(start.t).x;
    const distance = steps[n] - start.t;
    const ramp = Math.min(
      0.102,
      distance * 0.93,
      steps[ends[0]?.idx || n] - start.t,
    );
    const path = (lane, u) => {
      const t = start.t + distance * u,
        p = spine(t);
      const s = blend(Math.min(1, (distance * u) / Math.max(0.0001, ramp)));
      return {
        ...p,
        x:
          p.x +
          offset +
          (lane - offset) * s +
          1.35 * Math.sin(Math.PI * u) * Math.sign(lane),
      };
    };
    let lane,
      best = Infinity;
    for (const sign of Math.abs(offset) > 1 ? [Math.sign(offset)] : [1, -1]) {
      for (let w = 11; w <= 38; w += 4.5) {
        if (w < Math.abs(offset) + 5 && w < 38) continue;
        const x = w * sign;
        let score = w * 2.5;
        for (let j = 1; j <= 14; j++) {
          const p = path(x, j / 14);
          for (const q of occupied) {
            const d = Math.hypot(p.x - q.x, p.z - q.z);
            if (d < 4.4) score += (4.4 - d) ** 2 * (j / 14);
          }
        }
        if (score < best) {
          lane = x;
          best = score;
        }
      }
    }
    const at = (u) => path(lane, u),
      slot = lines.length;
    const line = {
      at,
      slot,
      from: start.t,
      to: steps[n],
      parent: start,
      tip: f.tip,
      fork: f,
      names: f.names,
      point: at(1),
    };
    lines.push(line);
    for (let j = 0; j <= 28; j++) occupied.push(at(j / 28));
    f.ids.forEach((id, i) =>
      points.set(
        id,
        point(at, steps[i + 1], slot, (steps[i + 1] - start.t) / distance),
      ),
    );
    for (const ref of f.refs) {
      const p = points.get(ref.id);
      for (const name of ref.names) refs.set(name, { ...p, ref, line });
    }
    for (const join of joins)
      connect(points.get(join.id), points.get(trunk[join.end].id), join);
  }
  for (const [id, into] of incoming) {
    const a = points.get(id),
      b = points.get(into);
    // Never suggest an extra junction with main by drawing across it.
    if (
      a &&
      b &&
      a.t < b.t &&
      a.slot !== b.slot &&
      (a.x - spine(a.t).x) * (b.x - spine(b.t).x) > 0
    )
      connect(a, b);
  }
  for (const e of events) {
    if (e.kind === "merge" && features.every((p) => Math.abs(p.z - e.z) > 5.9))
      features.push(e);
  }
  for (const i of chapters)
    if (features.every((p) => Math.abs(p.z - events[i].z) > 3))
      features.push(events[i]);
  const names = [];
  for (const line of lines.filter((l) => l.fork)) {
    const f = line.fork,
      ref = f.refs.at(-1);
    if (!ref) continue;
    const p = points.get(ref.id),
      branch = ref.names.includes(version) ? version : ref.names[0];
    const marker = {
      ...p,
      kind: "fork",
      names: f.names,
      label: branch,
      branch,
      merged: ref.merged != null,
    };
    names.push(marker);
    features.push(marker);
  }
  const tip = points.get(trunk[last]?.id) || spine(1);
  const mainPin = { ...tip, branch: main, label: main, kind: "main" };
  const pins = chapters.map((i) => events[i]);
  const branchPins = [
    mainPin,
    ...names
      .sort(
        (a, b) =>
          Number(b.names.includes(version)) -
            Number(a.names.includes(version)) ||
          b.names.length - a.names.length ||
          a.z - b.z,
      )
      .slice(0, 9),
  ];
  if (names.length > 9) limited = true;
  const selected = refs.get(version)?.slot || 0;
  const tipAt =
    refs.get(version) ||
    points.get(trunk.find((c) => c.refs?.includes(version))?.id) ||
    tip;
  // Map a branch checkpoint to the exact prefix of each shared stretch.
  function chain(p) {
    const parts = [];
    while (p?.slot) {
      parts.unshift({ slot: p.slot, end: p.u });
      p = lines[p.slot].parent;
    }
    return parts;
  }
  function walk(t) {
    if (last === 0 && !tipAt.slot) return tipAt;
    const target = t * (tipAt.t ?? 1);
    let p = tipAt;
    while (p?.slot) {
      const line = lines[p.slot];
      if (target >= line.from)
        return line.at((target - line.from) / (line.to - line.from));
      p = line.parent;
    }
    return spine(target);
  }
  return {
    lines,
    features,
    events: story,
    pins,
    branchPins,
    points,
    refs,
    merges,
    chain,
    selected,
    walk,
    path: walkingPath(walk, tipAt.t ?? 1, points),
    main,
    version,
    progress,
    limited,
    mergesCount: bridges.length,
  };
}

// Path follows the selected branch through its shared ancestors. Measure
// distance along the bends so a metre on a spur feels like one on main.
function walkingPath(walk, end, points) {
  const count = 768;
  const start = walk(0);
  let prev = start;
  const lengths = [0];
  for (let i = 1; i <= count; i++) {
    const p = walk(i / count);
    lengths.push(lengths[i - 1] + Math.hypot(p.x - prev.x, p.z - prev.z));
    prev = p;
  }
  const total = lengths[count];
  function at(distance) {
    if (!total) return { x: start.x, z: start.z - Math.min(0, distance) };
    // A negative distance lets the camera stand behind the very first save.
    if (distance >= total) return walk(1);
    let lo = 0,
      hi = count;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (lengths[mid] <= distance) lo = mid;
      else hi = mid;
    }
    return walk(
      (lo + (distance - lengths[lo]) / (lengths[hi] - lengths[lo])) / count,
    );
  }
  function anchor(id) {
    const p = points.get(id);
    if (!p || p.t > end || !end) return null;
    const u = p.t / end,
      q = walk(u);
    if (Math.hypot(p.x - q.x, p.z - q.z) > 1e-5) return null;
    const j = Math.min(count - 1, Math.floor(u * count));
    return lengths[j] + (lengths[j + 1] - lengths[j]) * (u * count - j);
  }
  function stops(events) {
    // Parallel work appears interleaved by date. Keep in-order anchors
    // fixed and fit the other saves between them on this one trail.
    const last = events.length - 1;
    const gap = Math.min(0.2, total / Math.max(1, last));
    const distances = [];
    let prev = -1;
    for (let i = 0; i <= last; i++) {
      let d = anchor(events[i].id);
      if (d === null || (prev >= 0 && d <= distances[prev])) {
        if (i !== last) continue;
        d = total;
      }
      d = Math.min(
        total - (last - i) * gap,
        Math.max(d, prev < 0 ? i * gap : distances[prev] + (i - prev) * gap),
      );
      if (prev < 0) {
        distances[0] = Math.max(0, d - i * 3);
        prev = 0;
      }
      for (let k = prev + 1; k < i; k++)
        distances[k] =
          distances[prev] + ((d - distances[prev]) * (k - prev)) / (i - prev);
      distances[i] = d;
      prev = i;
    }
    return distances;
  }
  return { at, stops };
}
if (typeof module !== "undefined") module.exports = trailPlan;
