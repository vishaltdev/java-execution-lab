# Java Execution Lab

See data structures run on a real JVM. Every lesson is a Java 21 program recorded line by line through the Java Debug Interface (JDI), then drawn the way you'd draw it on a whiteboard: arrays with index pointers, linked lists with `head`/`prev`/`curr` flags, HashMap buckets with their collision chains, TreeMap's actual red-black tree, heaps as trees, graphs, tries, union-find forests, DP tables and a recursion call tree that grows as you step.

Nothing is simulated. What you see is what the JVM held at that line.

**Live site:** https://vishaltdev.github.io/java-execution-lab/

## What's in it

37 lessons in 9 groups, each with the question it answers, the core rule, a cost table, common mistakes and LeetCode problems to practise next:

| Group | Lessons |
| --- | --- |
| Java fundamentals | References and pass-by-value, String vs StringBuilder, Recursion and the call stack |
| Array and string patterns | Binary search, Two pointers, Sliding window, Prefix sum with a HashMap, Merge intervals |
| Sorting | Insertion sort, Merge sort, Quick sort |
| Lists, stacks and queues | ArrayList internals, Reverse a linked list, Fast and slow pointers, Valid parentheses, Monotonic stack, ArrayDeque's ring buffer |
| Hashing | HashMap internals, Two Sum, HashSet longest consecutive run, LRU cache with LinkedHashMap |
| Trees | Binary search tree, Level-order traversal, TreeMap red-black tree, Trie |
| Heaps | Binary heap from scratch, Top-K with PriorityQueue |
| Graphs | BFS shortest path, Number of islands, Topological sort, Dijkstra, Union-Find |
| DP and backtracking | Memoization, Kadane, Coin change, Longest common subsequence, Subsets |

## Viewer features

- **Structures view** draws each variable as the data structure it is, including JDK internals: ArrayList spare capacity and growth, ArrayDeque head/tail wrapping, HashMap buckets, load factor and resize, LinkedHashMap access order, TreeMap colours and rotations, PriorityQueue as a tree and an array.
- **Call tree** for recursive code: each frame shows its arguments and the value it returned.
- **What changed** narrates every step (`i: 1 → 2`, `map added 17 = "seventeen" into bucket 1 (collision)`, `fib(2) returned 1`), plus a hand-written note on the key lines.
- **Debugger controls**: play/pause with speed, step into/over/out, breakpoints (click a line number), a call-depth timeline, inline variable values on the current line, keyboard shortcuts.
- **Stack and heap view** with reference arrows, for when you want the raw memory picture.
- Light and dark themes, mobile layout, shareable links to a step (`#bst@42`).

## Run your own Java

Install Python 3 and JDK 21 or newer, then from the repository directory:

```sh
python3 serve.py
```

Open <http://127.0.0.1:8000>, expand **Run your own Java**, paste a program with a `Main` class (or a LeetCode `Solution` plus test statements) and record it. **Save trace** downloads a file you can open on the public site with **Open trace**.

The runner executes trusted code with your account's permissions and only listens on `127.0.0.1`. Keep it local.

## Add or change a lesson

1. Write the program as `lessons/<id>.java` (class `Main`, default package, small inputs).
2. Add its entry to `lessons/catalog.py`: question, summary, rule, costs, mistakes, practice problems, line notes and optional drawing hints (`pointers`, `window`, `bars`, `grid`, `graph`, `forest`, `heapTree`, `intervals`, `vertical`, `callArgs`).
3. Run `python3 record.py <id>` (or with no arguments to re-record everything). It writes `docs/traces/<id>.json` and rebuilds `docs/lessons.json`.

## How tracing works

`DebugTrace.java` launches the program under JDI, single-steps every line of user code and snapshots the stack frames, `Main`'s static fields and every object reachable from them (up to 180 objects and 64 elements each). JDK collections are read from their private fields, so the trace contains real bucket tables, ring buffers and red-black nodes rather than just their contents. Method exits record return values for the call tree. Physical addresses, garbage collection and JIT details are not captured.

## Repository layout

- `docs/` is the static site served by GitHub Pages: `index.html`, `app.js`, `app.css`, `lessons.json` and `traces/`.
- `lessons/` holds the lesson programs and `catalog.py`.
- `DebugTrace.java` is the JDI recorder; `record.py` records the lessons; `serve.py` is the local runner.
- `Trace.java` and `sliding-window.html` are the older standalone sliding-window lesson used by the local runner.

## Publish on GitHub Pages

In **Settings → Pages**, deploy from the `main` branch and the `/docs` folder.

## License

MIT.
