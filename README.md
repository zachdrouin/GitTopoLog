# GitTopoLog (GTL)

GitTopoLog is an experimental 3D explorer for Git history. Walk from the first commit to the latest, follow a branch down a side trail, and cross a bridge where work merged.

![Replaying a branch: the camera follows the trail from the first commit to the summit](docs/replay.gif)

## Why I made it

This started as an experiment with two goals. I wanted to play with the 3D rendering that many newer AI models can handle, to see what it looked like and how easy it was. I also wanted a way to see how messy a project really gets, given the speed and volume of AI-assisted coding.

Made by [Zach Drouin](https://zachdrouin.com).

## Try it offline

You need Python 3.10+, Git 2.28+ and a modern browser. WebGL 2 enables the 3D view. The demo runs locally without a GitHub account, a network connection or a build step.

Download and extract the project or clone it with Git. Run this command from the project folder.

```sh
python3 server.py --demo
```

Open [the offline demo](http://127.0.0.1:8431/). On macOS, double-clicking **Open GitTopoLog Demo.command** starts the same demo and opens it in your browser.

1. Choose **05** on the map to inspect a merge.
2. Press **↑** to walk to the summit.
3. Choose **Back to route**, then **Replay** to follow the whole story.

The demo creates a fictional Git repository called Wayfinder in a temporary folder. It skips GitHub, the local catalog and nearby checkouts. Stop it with Control-C to remove the temporary repository. All images here use this demo.

![Wayfinder’s history with numbered milestones, branching trails and two merges](docs/journey.jpg)

![The summit of the Wayfinder trail, looking toward a pennant and a stone cairn](docs/path.jpg)

## Explore your own repositories

Connected mode reads metadata for repositories your GitHub account can access, including private repositories. It can display private commit messages, branches, authors and local screenshots. Use trusted checkouts on a trusted computer. **Use the offline demo for public screenshots and recordings.**

Install the [GitHub CLI](https://cli.github.com/). Check access with `gh auth status` and sign in with `gh auth login` if needed. Start the connected server from the project folder.

```sh
python3 server.py
```

Open [GitTopoLog](http://127.0.0.1:8430/). On macOS, **Open GitTopoLog.command** opens this connected mode. Keep the terminal open and stop the server with Control-C.

GitTopoLog looks for checkouts directly inside the folder that contains it. To choose other folders, pass `--scan` once per folder or set `GTL_ROOTS` to a list separated by `:` (`;` on Windows).

```sh
python3 server.py --scan ~/code --scan ~/work
```

## How it works

- **Git ancestry becomes terrain.** The server reads commits and their parents, then follows first parents to find the main trail. Branches fork from it, and recorded merges become bridges. It never infers a bridge from a commit message.
- **Four scales share one selection.** World shows every project, Journey one repository, Route one branch and Path one commit.
- **Everything is generated locally.** The terrain, trees and textures are drawn in code with Three.js. The server uses only the Python standard library, and there is no build step.
- **A flat map stands in when WebGL is unavailable**, and motion settings are respected.

The [guide](docs/guide.md) covers every view, keyboard shortcut and limit, including the 2D branch graph.

## Data and limits

GitTopoLog binds strictly to loopback (`127.0.0.1`). There is no sign-in, so **other accounts on a shared computer can read everything it shows**, including private repository data. In connected mode, GitHub metadata is cached in `.github-cache.json` and refreshes every five minutes. Local Git heads and worktrees rescan roughly every 30 seconds, and visible tabs poll `/data` every 15 seconds. GitTopoLog does not fetch into, check out or edit your repositories. It reads them without running the hooks, filters, diff tools or file monitors that a checkout’s own Git configuration can define. Edits inside submodules are not counted. To remove cached metadata, stop the server and delete `.github-cache.json` from the project folder.

Local checkouts and linked worktrees are discovered in the scanned folders via `git worktree list --porcelain` and matched by `origin` URL. Untracked captures in `output/playwright`, `screenshots`, `docs/screenshots`, and `.playwright-cli` are scoped to their specific worktree. Local image previews are capped at 30 MB.

If a port is in use, set `GTL_PORT` to a free port and open the URL printed by the server. Keep the two modes on separate ports so they have separate browser storage.

## Run the tests

The server tests use Python and Git. The trail layout tests additionally require Node.js 18+.

```sh
python3 -m unittest
node --test test_trail_plan.js
```

## Artwork and dependencies

Trail Atlas generates its terrain, trees, rocks, bridges, pennants and surface textures locally in `landscape.js`. The matching header mark and favicon are in `trail.svg`.

## License

GitTopoLog is released under the [MIT License](LICENSE). The bundled Three.js renderer retains its [own MIT license and copyright notice](vendor/three-LICENSE.txt).
