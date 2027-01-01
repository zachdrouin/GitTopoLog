const test = require("node:test");
const assert = require("node:assert/strict");
const trailPlan = require("./trail-plan.js");
const main = (id, ...parents) => ({
  id,
  parents,
  tags: [],
  title: "Save " + id,
});
const ref = (id, ...names) => ({ id, names });
const track = (ids, via, refs, joins = []) => ({
  ids,
  via,
  refs,
  joins,
  start: 0,
  count: ids.length,
  tip: ids.at(-1),
  names: refs.flatMap((r) => r.names),
});
const plan = (trunk, forks = [], version = "main") =>
  trailPlan({ trunk, forks }, "main", version, String);
function samePoint(a, b) {
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-6);
}

test("a continuation shares checkpoints and returns twice without duplicating a trail", () => {
  const trunk = [main("a"), main("b", "a", "one"), main("c", "b", "two")];
  const work = track(
    ["one", "two", "three"],
    "a",
    [ref("one", "v1", "alias"), ref("three", "new")],
    [
      { id: "one", end: 1 },
      { id: "two", end: 2 },
    ],
  );
  const child = track(["other"], "two", [ref("other", "other")]);
  const p = plan(trunk, [work, child], "other");
  assert.equal(p.lines.length, 5);
  assert.equal(p.branchPins.length, 3);
  samePoint(p.refs.get("alias"), p.refs.get("v1"));
  assert.ok(p.refs.get("v1").z > p.refs.get("new").z);
  const chain = p.chain(p.refs.get("other"));
  assert.equal(chain.length, 2);
  samePoint(p.lines[chain[1].slot].at(0), p.points.get("two"));
  samePoint(p.walk(1), p.points.get("other"));
  for (const [i, merge] of p.merges) {
    const line = p.lines[merge.slot];
    samePoint(line.at(0), p.points.get(trunk[i].parents[1]));
    samePoint(line.at(1), p.points.get(trunk[i].id));
  }
});

test("long linear histories include the beginning, middle, release and end", () => {
  const trunk = Array.from({ length: 200 }, (_, i) =>
    i ? main(String(i), String(i - 1)) : main("0"),
  );
  trunk[45].tags.push("v1");
  const p = plan(trunk);
  assert.equal(p.lines.length, 1);
  assert.equal(p.pins.length, 6);
  assert.equal(p.pins[0].i, 0);
  assert.equal(p.pins.at(-1).i, 199);
  assert.ok(p.pins.some((x) => x.tagged));
  for (let i = 1; i < trunk.length; i++)
    assert.ok(p.progress(i) > p.progress(i - 1));
});

test("one save has one location, an empty history has no invented milestones", () => {
  assert.equal(plan([]).pins.length, 0);
  const p = plan([main("a")]);
  assert.equal(p.pins.length, 1);
  samePoint(p.lines[0].at(0), p.lines[0].at(1));
});

test("dense maps retain the chosen branch and its parent", () => {
  const trunk = [main("a"), main("b", "a")];
  const forks = Array.from({ length: 30 }, (_, i) =>
    track(["b" + i], "a", [ref("b" + i, "branch" + i)]),
  );
  forks.push(track(["end"], "b29", [ref("end", "selected")]));
  const p = plan(trunk, forks, "selected");
  assert.equal(p.limited, true);
  assert.equal(p.chain(p.refs.get("selected")).length, 2);
});

test("Path threads parallel, missing and out-of-order saves through the branch in list order", () => {
  const trunk = [
    main("a"),
    main("b", "a"),
    main("c", "b", "side"),
    main("d", "c"),
  ];
  const fork = track(
    ["side"],
    "a",
    [ref("side", "work")],
    [{ id: "side", end: 2 }],
  );
  const p = plan(trunk, [fork]);
  const saves = ["a", "side", "unknown", "c", "b", "d"].map((id) => ({ id }));
  const d = p.path.stops(saves);
  for (let i = 1; i < d.length; i++) {
    assert.ok(d[i] > d[i - 1]);
    assert.ok(p.path.at(d[i]).z < p.path.at(d[i - 1]).z);
  }
  for (const i of [0, 3, 5])
    samePoint(p.path.at(d[i]), p.points.get(saves[i].id));
  assert.ok(p.path.at(-4).z > p.path.at(d[0]).z);
  const branch = plan(trunk, [fork], "work");
  const [first, last] = branch.path.stops([trunk[0], { id: "side" }]);
  samePoint(branch.path.at(first), branch.points.get("a"));
  samePoint(branch.path.at(last), branch.points.get("side"));
});

test("Path has a forward-facing approach for a single commit", () => {
  const p = plan([main("a")]);
  const [d] = p.path.stops([{ id: "a" }]);
  samePoint(p.path.at(d), p.points.get("a"));
  assert.ok(p.path.at(d - 4).z > p.path.at(d).z);
});

test("repeated and reversed Path steps follow the ground without overshooting", () => {
  // Drive the actual camera clock without a GPU or a browser.
  const window = { THREE: { Vector3: class {} } };
  let now = 0;
  require("node:vm").runInNewContext(
    require("node:fs").readFileSync(require.resolve("./landscape.js"), "utf8"),
    {
      window,
      performance: { now: () => now },
      requestAnimationFrame() {},
      cancelAnimationFrame() {},
    },
  );
  const trunk = Array.from({ length: 10 }, (_, i) => main(String(i)));
  const p = plan(trunk);
  const camera = Object.assign(Object.create(window.TrailLandscape.prototype), {
    plan: p,
    el: { clientWidth: 720, clientHeight: 390 },
    world: { resize() {} },
    pins: [],
    level: "fork",
    tilt: false,
    reduce: { matches: false },
    paint() {},
  });
  const stops = p.path.stops(trunk);
  const move = (i) => {
    camera.at = { path: p.path, distance: stops[i], ...p.path.at(stops[i]) };
    camera.targets = [camera.at];
    camera.update();
  };
  function frames(n) {
    for (let j = 0; j < n; j++) {
      const before = camera.walk?.distance ?? camera.at.distance;
      const goal = camera.at.distance;
      camera.tick((now += 16));
      const after = camera.walk?.distance ?? goal;
      assert.ok(
        after >= Math.min(before, goal) && after <= Math.max(before, goal),
      );
      const { x, y, z, yaw } = camera.pose;
      const next = p.path.at(after + 1);
      assert.ok(
        (next.x - x) * Math.sin(yaw) - (next.z - z) * Math.cos(yaw) > 0,
      );
      assert.ok(y > 5 && y < 8);
      samePoint(camera.pose, p.path.at(after - 4.6));
    }
  }
  move(0);
  frames(1);
  for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    move(i);
    frames(6);
  }
  frames(100);
  assert.equal(camera.walk, null);
  for (const i of [7, 4, 0, 8, 3, 5, 0]) {
    move(i);
    frames(8);
  }
  frames(100);
  assert.equal(camera.walk, null);
});
