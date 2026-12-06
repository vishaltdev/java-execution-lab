"""Compile the Java tracer and serve the lab on localhost."""
import functools
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
# JVM option variables make the child JVM print notices into the trace.
ENV = {k: v for k, v in os.environ.items() if k not in ("JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS", "JDK_JAVA_OPTIONS")}


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/debug.html":
            self.path = "/"
        if self.path == "/sliding-window.html":
            payload = (ROOT / "sliding-window.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if self.path == "/local-mode.json":
            self.send_json(b'{"enabled":true}')
            return
        super().do_GET()

    def do_POST(self):
        if self.path == "/debug":
            self.debug()
            return
        if self.path != "/trace":
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4096:
                raise ValueError
            value = json.loads(self.rfile.read(length))
            if not isinstance(value, str):
                raise ValueError
            encoded = value.encode("utf-16-le", errors="surrogatepass")
            units = [str(int.from_bytes(encoded[i:i+2], "little"))
                     for i in range(0, len(encoded), 2)]
            if len(units) > 80:
                raise ValueError
            output = subprocess.check_output(
                ["java", "-cp", self.server.classes, "Trace", *units], timeout=8, env=ENV)
            payload = b"[" + b",".join(output.splitlines()) + b"]"
        except ValueError:
            self.send_error(400, "Expected a string of at most 80 UTF-16 units")
            return
        except (OSError, subprocess.SubprocessError):
            self.send_error(500, "Java trace failed")
            return
        self.send_json(payload)

    def debug(self):
        # Only requests initiated by the local lab may execute pasted code.
        if (self.headers.get("Host") != "127.0.0.1:8000"
                or self.headers.get("Origin") != "http://127.0.0.1:8000"
                or self.headers.get_content_type() != "application/json"):
            self.send_error(403)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 65536:
                raise ValueError
            source = json.loads(self.rfile.read(length))
            if not isinstance(source, str):
                raise ValueError
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "Main.java"
                path.write_text(source, encoding="utf-8")
                compiled = subprocess.run(
                    ["javac", "-proc:none", "-g", "Main.java"], cwd=directory,
                    capture_output=True, text=True, timeout=10, env=ENV)
                if compiled.returncode:
                    result = {"error": compiled.stderr}
                else:
                    process = subprocess.Popen(
                        ["java", "--add-modules", "jdk.jdi", "-cp", self.server.classes,
                         "DebugTrace", directory],
                        cwd=directory, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                        start_new_session=True, env=ENV)
                    try:
                        stdout, stderr = process.communicate(timeout=20)
                    except subprocess.TimeoutExpired:
                        import os
                        import signal
                        os.killpg(process.pid, signal.SIGKILL)
                        stdout, stderr = process.communicate()
                        stdout += b'\n{"notice":"Stopped after 20 seconds."}\n'
                    result = {"events": [json.loads(line) for line in stdout.splitlines() if line],
                              "error": stderr.decode(errors="replace")}
        except (ValueError, UnicodeError):
            result = {"error": "Expected Java source up to 64 KB."}
        except subprocess.TimeoutExpired:
            result = {"error": "Compilation timed out."}
        self.send_json(json.dumps(result).encode())

    def send_json(self, payload):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as classes:
        subprocess.run(["javac", "-d", classes, str(ROOT / "Trace.java"), str(ROOT / "DebugTrace.java")], check=True, env=ENV)
        handler = functools.partial(Handler, directory=str(ROOT / "docs"))
        with ThreadingHTTPServer(("127.0.0.1", 8000), handler) as server:
            server.classes = classes
            print("Open http://127.0.0.1:8000", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
