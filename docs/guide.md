# Using GitTopoLog

[Back to the README](../README.md)

## Navigate the map

Choose a project from the map or the list. Use the four level buttons or scroll over the landscape to change scale. Drag to look around, then release to return to your selection. The layers button changes the angle. Escape moves up a level. The map respects reduced motion and draws a flat Journey map with the same branch paths when WebGL is unavailable.

Use **↑ / ↓** to move through projects, milestones, branches or stops. **Enter** or **→** opens the selection. **←** or **Esc** moves back one level. In Journey, **B** opens Branches and **H** opens History. **Tab** moves through the other controls.

The camera follows your selection as you arrow through the list. In Branches, an orange trail previews where the branch forks and where it ends or rejoins the main trail. If the history lacks a connection, the preview shows the latest known change and marks the location as unavailable.

- **World · All repos** shows every matching repository and one list ordered by the most recent push or branch commit. Hover or focus a numbered sign to find its row. Nearby projects can share terrain. Proximity does not imply a dependency.
- **Journey · Repository** reads from the bottom up. The orange trail follows the default branch. A bridge marks a merge, a flag marks a release tag or the end of the main trail, and the latest numbered sign is orange. History pairs up to six numbered signs with the same changes in the reading pane. The first and latest visible saves anchor the story, with tags, merges, reviewed changes and features favored along the way. The list includes additional landmarks. Merge signs can use the incoming change title or the branch topic. Open the stop for the recorded commit.
- **Branches** groups names along shared stretches. Names at the same save share a point. Earlier checkpoints stay where they occurred, and a continuing trail can send work back over more than one bridge. Selecting a name previews its own part of the trail. The longest first-parent continuation determines which name labels a shared stretch. These groups describe commit ancestry, which may differ from the original branch names or creation times.
- **Route · Branch** shows the selected branch’s commits in time order. Replay, drag the slider, or open the Trail journal to travel between stops. Load older changes in batches of 30. Choose **All commits** to include routine sync merges.
- **Path · Commit** opens a saved change and its changed files. Choose a title in **Path stops** or press **↑** to move forward to the next stop and **↓** to move back to the previous stop. The camera faces newer commits in both directions. To keep the walk continuous, Path places parallel work in time order along the selected branch. Journey shows where that work branched and merged. Compare branches uses current branch tips. With a single branch, Compare latest saves uses the two newest saves. Local merge details show changes relative to the first parent. Remote comparison file counts cover changes since the common ancestor.

Distance represents story order, with extra room around splits and merges. It does not measure elapsed time or work volume. First-parent links establish splits, so pulling newer main changes into a side branch leaves its origin intact. Main-line merges include work from deleted branches. The map simplifies secondary merges and groups nearby bridges. It shows up to 24 side trails and labels up to nine side trails at once. All branch names remain accessible in the list.

The read-only `/terrain` endpoint follows parent links across up to 12,000 local commits. For GitHub-only history it requests up to 100 main-history commits, 48 per additional tip, 24 distinct tips total and 100 tags. A partial map can omit older connections and dense groups of branches. All available branch names remain in the list. A squash or fast-forward without a recorded merge commit does not get a bridge.

Expand the terrain name in the reading pane to see why it was chosen or change it. Project name, description and language guide the automatic choice, in that order. Web projects get a coastal heath, agents a signal forest, creative tools an amber grove, native apps an alpine pass and infrastructure a basalt gorge. Other projects start in a fir valley. Choices are stored per project in this browser under `gtl.terrain.<project>`. Choosing **Automatic** removes the override.

The last visited project, version, filters and stop identifiers are saved locally in the browser under `gtl.trail.place` or `gtl.demo.place`. Clear site data to remove saved positions and terrain preferences.

The WebGL renderer uses the local Three.js 0.180.0 bundle in `vendor/` (MIT, see `vendor/three-LICENSE.txt`). No Node.js build or CDN is needed to run GitTopoLog.

## Inspect branches and files

Choose **Repositories** to sort and filter projects. Open a repository or choose **Branch graph** in Journey to see the 2D canvas.

- Drag the background to pan. Pinch, use ⌘ or Ctrl with the scroll wheel, or use the zoom controls to see individual commits.
- Group branches by topology, status, or worktree and prefix. Matching tips, merged branches and overlapping changes are highlighted.
- **Likely merged** holds branches whose commits, combined changes or final file contents are already on the default branch. Check a branch yourself before deleting it. A matching commit title appears as a hint in the inspector and never counts as a merge.
- **Not compared** marks branches outside the limits: the first 60 branches of a local repository, or the first 12 besides the default for a repository read only from GitHub.
- Select a branch or commit to inspect its history, changed files, screenshots and file tree.
