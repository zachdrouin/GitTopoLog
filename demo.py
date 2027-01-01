"""A small fictional Git history for the offline Trail Atlas demo."""

from datetime import datetime, timezone


def build(path, git):
    # Use real Git objects so every view (including Compare and Files) exercises
    # the same history and ancestry code as a local checkout.
    git(path, "init", "--bare", "--template=", "-b", "main")
    # Day, branch, parent days, file, subject, body.
    history = [
        (1, "main", [], "guide.md", "Map the first trail",
         "Start at the railway station and follow the river into the valley."),
        (2, "main", [1], "guide.md", "Mark the river crossing",
         "The footbridge is the only dry crossing in spring."),
        (4, "offline", [2], "cache.md", "Save the map on the device",
         "The valley has no cell coverage beyond the first bend."),
        (6, "main", [2], "guide.md", "Add distances between shelters",
         "Show the distance remaining at each junction."),
        (7, "offline", [4], "cache.md", "Keep directions available offline",
         "Store the last route alongside the map."),
        (9, "main", [6, 7], "cache.md", "Merge offline directions",
         "Hikers can now reopen their directions without a signal."),
        (10, "main", [9], "guide.md", "Publish the valley guide",
         "The first field edition covers the walk from the station to the pass."),
        (12, "water", [10], "springs.md", "Locate three springs",
         "Mark the two springs near the pass and the one by the river."),
        (13, "main", [10], "guide.md", "Name the ridge junctions",
         "Match the names on the wooden signs along the ridge."),
        (15, "water", [12], "springs.md", "Show drinking water stops",
         "List the last refill point before the climb."),
        (17, "main", [13, 15], "springs.md", "Merge water stops",
         "The route now includes places to refill along the way."),
        (19, "night-route", [13], "night.md", "Test a moonlit return route",
         "Compare visibility on the forest and riverside paths."),
        (21, "main", [17], "guide.md", "Extend the route to the summit",
         "Follow the stone cairns above the tree line to the summit overlook."),
    ]
    commands, heads = [], {}
    for day, branch, parents, file, title, note in history:
        when = datetime(2025, 9, day, 12, tzinfo=timezone.utc)
        message = title + "\n\n" + note
        commands.extend([
            f"commit refs/heads/{branch}", f"mark :{day}",
            f"committer Robin <robin@example.org> {int(when.timestamp())} +0000",
            f"data {len(message.encode())}", message,
        ])
        for i, parent in enumerate(parents):
            commands.append(f"{'merge' if i else 'from'} :{parent}")
        commands.extend([f"M 100644 inline {file}", f"data {len(note.encode())}", note, ""])
        heads[branch] = dict(committedDate=when.isoformat(), author="Robin",
                             messageHeadline=title, local=True)
    commands.extend(["reset refs/tags/v1.0", "from :10", "", "done", ""])
    git(path, "fast-import", "--quiet", input_data="\n".join(commands).encode())
    for name, head in heads.items():
        head["oid"] = git(path, "rev-parse", "refs/heads/" + name)
    key = "demo/wayfinder"
    repo = dict(name="Wayfinder", default="main", private=False, language="Markdown",
                date=heads["main"]["committedDate"], count=len(heads), branches={}, prs=[],
                description="A field guide to the valley, from the station to the summit.")
    return (dict(demo=True, repos={key: repo}, login="demo", synced=1),
            {key: dict(path=path, heads=heads, remotes={}, worktrees=[])})
