"""Record a real JVM trace for every lesson and build the lesson catalog.

Usage:  python3 record.py            # record all lessons
        python3 record.py bst trie   # record only these lessons

Needs JDK 21+. Writes docs/traces/<id>.json and docs/lessons.json.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "lessons"))
from catalog import CATEGORIES, LESSONS  # noqa: E402

TRACES = ROOT / "docs" / "traces"
ENV = {k: v for k, v in os.environ.items() if k not in ("JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS", "JDK_JAVA_OPTIONS")}


def compile_tracer(classes):
    subprocess.run(["javac", "-d", classes, str(ROOT / "DebugTrace.java")], check=True, env=ENV)


def record(classes, source):
    with tempfile.TemporaryDirectory() as directory:
        (Path(directory) / "Main.java").write_text(source, encoding="utf-8")
        subprocess.run(["javac", "-proc:none", "-g", "Main.java"], cwd=directory, check=True, env=ENV)
        result = subprocess.run(
            ["java", "--add-modules", "jdk.jdi", "-cp", classes, "DebugTrace", directory],
            cwd=directory, capture_output=True, timeout=120, env=ENV)
        events = [json.loads(line) for line in result.stdout.decode().splitlines() if line.strip()]
        return events, result.stderr.decode(errors="replace")


def resolve_notes(lesson, source):
    """Turn {"match": text, "text": note} into {"line": n, "text": note} by finding the text in the source."""
    lines = source.split("\n")
    resolved = {}
    for note in lesson.get("notes", []):
        hits = [i + 1 for i, line in enumerate(lines) if note["match"] in line]
        if not hits:
            raise SystemExit(f"{lesson['id']}: note text not found: {note['match']!r}")
        for line in hits[: note.get("count", 1)]:
            resolved[str(line)] = note["text"]
    return resolved


def main():
    wanted = set(sys.argv[1:])
    TRACES.mkdir(parents=True, exist_ok=True)
    catalog = []
    with tempfile.TemporaryDirectory() as classes:
        compile_tracer(classes)
        for lesson in LESSONS:
            source = (ROOT / "lessons" / f"{lesson['id']}.java").read_text(encoding="utf-8")
            path = TRACES / f"{lesson['id']}.json"
            if not wanted or lesson["id"] in wanted:
                events, error = record(classes, source)
                steps = sum(1 for e in events if e.get("line"))
                if error.strip():
                    print(f"  stderr from {lesson['id']}: {error.strip()[:300]}")
                path.write_text(json.dumps({"version": 2, "source": source, "events": events},
                                           separators=(",", ":")), encoding="utf-8")
                print(f"{lesson['id']:<20} {steps:>5} steps  {path.stat().st_size // 1024:>5} KB")
            entry = {k: v for k, v in lesson.items() if k != "notes"}
            entry["lineNotes"] = resolve_notes(lesson, source)
            entry["trace"] = f"traces/{lesson['id']}.json"
            catalog.append(entry)
    (ROOT / "docs" / "lessons.json").write_text(
        json.dumps({"categories": CATEGORIES, "lessons": catalog}, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"catalog: {len(catalog)} lessons")


if __name__ == "__main__":
    main()
