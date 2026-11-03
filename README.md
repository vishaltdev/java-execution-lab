# Java Execution Lab

An interactive visualizer for real JVM traces. Step through code beside the call stack and heap. Inspect array cells, follow reference arrows, and see when two variables point to the same object.

## Publish on GitHub Pages

1. Create a public GitHub repository and add the contents of this folder, including the top-level LICENSE and the docs folder.
2. In **Settings → Pages**, choose **Deploy from a branch**.
3. Select **main** and **/docs**, then save.
4. Open the deployment URL shown in Pages settings.

The static site includes two replayable debugger recordings. Visitors can also open an exported trace file directly in their browser. Imported files stay in the browser. Trace exports contain source, recorded variable values, and program output, so review them before sharing.

## Run your own Java code

Install Python 3 and JDK 21 or newer. From the repository directory, run:

```sh
python3 serve.py
```

Open <http://127.0.0.1:8000>. Expand **Java source and test inputs**, then paste a self-contained program with a default-package Main class or choose **LeetCode Solution class** and provide test statements. Click **Run pasted Java**, then use the timeline or arrow keys. **Save trace** downloads a file you can open on the static site.

The runner executes trusted Java with your local account permissions and binds only to loopback. Keep it local. A public paste-and-run service would require separate execution isolation and resource controls. GitHub Pages serves only the static viewer.

## What the trace shows

The Java Debug Interface records source-line snapshots on the main thread. Locals show their values before the next highlighted line. Object IDs show reference identity. The heap panel displays objects reachable from visible variables, subject to depth and size limits. Constructor steps can show field initialization. The diagram does not capture physical addresses, garbage collection, or JVM allocation internals.

## Repository layout

- `docs/` contains the static viewer and recorded demos.
- `serve.py` serves the local edition and compiles trusted submissions.
- `DebugTrace.java` records debugger snapshots.
- `Trace.java` and `sliding-window.html` implement the local sliding-window lesson.

## License

MIT. The LICENSE file uses “Java Execution Lab contributors” as the copyright notice. Update the notice to reflect the actual copyright holder before publishing.

## Public lessons

The site includes separate pages for Java references, insertion sort, and the LeetCode 3 sliding window. Each page links to a ready-to-play trace. After deploying, share a lesson's URL directly and verify the deployed address in Google Search Console to monitor search impressions and clicks.
