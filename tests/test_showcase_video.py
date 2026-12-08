"""showcase-video skill: scripts parse, the example config validates, and the folder is brand-free and site-agnostic.

Run: python3 -m unittest discover -s tests -v

"""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / "snoozey-showcase-video"
SCRIPTS = SKILL / "scripts"
EXAMPLE = SKILL / "showcase.config.example.json"
NODE = shutil.which("node")

# Generic strings that must never appear (built in pieces so this file does not contain them).
FORBIDDEN = ["/Us" "ers", "~/CO" "DE", "home" "dir", ".local" "/bin"]
OLD_SITE_BITS = []
TEXT_SUFFIXES = {".md", ".mjs", ".js", ".json", ".sh", ".html", ".py", ".txt"}


def run_validator(path, *extra):
    return subprocess.run([NODE, str(SCRIPTS / "validate-config.mjs"), str(path), *extra],
                          capture_output=True, text=True, timeout=60, cwd=str(SKILL))


class ShowcaseVideoTests(unittest.TestCase):
    def test_files_present(self):
        for rel in ["SKILL.md", "references/pipeline.md", "references/config.md", "showcase.config.example.json",
                    "scripts/record.mjs", "scripts/plan.mjs", "scripts/render.mjs", "scripts/capture.mjs",
                    "scripts/capture-all.sh", "scripts/serve.mjs", "scripts/stage.html", "scripts/config.mjs",
                    "scripts/lib.mjs", "scripts/validate-config.mjs"]:
            self.assertTrue((SKILL / rel).is_file(), rel)

    def test_frontmatter(self):
        text = (SKILL / "SKILL.md").read_text(encoding="utf-8")
        self.assertTrue(text.startswith("---\nname: snoozey-showcase-video\n"))
        self.assertIn("description:", text.split("---")[1])

    @unittest.skipUnless(NODE, "node not installed")
    def test_node_check_every_mjs(self):
        files = sorted(SCRIPTS.glob("*.mjs"))
        self.assertTrue(files)
        for f in files:
            r = subprocess.run([NODE, "--check", str(f)], capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, f"{f.name}: {r.stderr}")

    def test_shell_script_is_posix(self):
        sh = shutil.which("sh")
        if not sh:
            self.skipTest("sh not installed")
        r = subprocess.run([sh, "-n", str(SCRIPTS / "capture-all.sh")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue((SCRIPTS / "capture-all.sh").read_text(encoding="utf-8").startswith("#!/bin/sh\n"))

    @unittest.skipUnless(NODE, "node not installed")
    def test_example_config_validates(self):
        r = run_validator(EXAMPLE, "--shots")
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        self.assertIn("OK", r.stdout)
        shots = json.loads(r.stdout.split("\n", 1)[1])
        self.assertEqual([s["el"] for s in shots][0], "A")
        self.assertIn("P", [s["el"] for s in shots])
        desk = [s for s in shots if s["el"] != "P"]
        for prev, cur in zip(desk, desk[1:]):
            self.assertNotEqual(prev["el"], cur["el"], "neighbouring desktop shots must alternate layers")
            self.assertGreater(cur["O"] - prev["O"], 0.5, "capture offsets must clear the crossfade")

    @unittest.skipUnless(NODE, "node not installed")
    def test_bad_configs_are_rejected(self):
        base = json.loads(EXAMPLE.read_text(encoding="utf-8"))
        cases = {
            "no sections": {**base, "sections": []},
            "bad ease": {**base, "sections": [{"selector": "#a", "scroll": 3, "hold": 2, "ease": "bounce"}]},
            "bad accent": {**base, "accent": "orange"},
            "bad hover": {**base, "hovers": [{"selector": "#a"}]},
            "bad shot": {**base, "shots": [{"el": "A", "a": 0, "b": 5, "cam": [[0, {"s": 1}]]}]},
            "bad focus": {**base, "shots": [{"el": "A", "a": 0, "b": 5, "O": 0, "r": [[0, 0], [5, 5]], "cam": [[0, {"focus": "hover:9"}]]}]},
        }
        with tempfile.TemporaryDirectory() as d:
            for name, cfg in cases.items():
                p = Path(d) / "c.json"
                p.write_text(json.dumps(cfg), encoding="utf-8")
                r = run_validator(p)
                self.assertEqual(r.returncode, 1, f"{name} should be invalid: {r.stdout}{r.stderr}")
                self.assertIn("INVALID", r.stderr)
            r = run_validator(Path(d) / "missing.json")
            self.assertEqual(r.returncode, 2)

    @unittest.skipUnless(NODE, "node not installed")
    def test_scripts_fail_clearly_without_config(self):
        with tempfile.TemporaryDirectory() as d:
            for script in ["record.mjs", "render.mjs"]:
                r = subprocess.run([NODE, str(SCRIPTS / script), "--check"], capture_output=True, text=True, timeout=60, cwd=d)
                self.assertEqual(r.returncode, 2, script)
                self.assertIn("No config", r.stderr)
                self.assertNotIn("at file://", r.stderr, f"{script} printed a stack trace")
            r = subprocess.run([NODE, str(SCRIPTS / "capture.mjs")], capture_output=True, text=True, timeout=60, cwd=d)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("Usage", r.stderr)

    @unittest.skipUnless(NODE, "node not installed")
    def test_help_flags(self):
        for script in ["record.mjs", "render.mjs", "capture.mjs", "validate-config.mjs", "serve.mjs"]:
            r = subprocess.run([NODE, str(SCRIPTS / script), "--help"], capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, script)
            self.assertIn("sage", r.stdout, script)

    def _texts(self):
        for p in SKILL.rglob("*"):
            if p.is_file() and p.suffix.lower() in TEXT_SUFFIXES and "node_modules" not in p.parts:
                yield p, p.read_text(encoding="utf-8")

    def test_no_personal_or_site_strings(self):
        problems = []
        for p, text in self._texts():
            low = text.lower()
            for word in FORBIDDEN + OLD_SITE_BITS:
                if word.lower() in low:
                    problems.append(f"{p.relative_to(SKILL)}: {word!r}")
            if p.suffix != ".md" and "{{brand.name}}" in text:
                problems.append(f"{p.relative_to(SKILL)}: brand.name token in a code file")
        self.assertEqual(problems, [])

    def test_harness_is_relative(self):
        lib = (SCRIPTS / "lib.mjs").read_text(encoding="utf-8")
        self.assertIn("new URL('../lib/qa/harness.mjs', import.meta.url)", lib)
        for p, text in self._texts():
            if p.suffix in (".mjs", ".sh"):
                self.assertNotIn("os.homedir", text, p.name)
                self.assertNotIn("$HOME", text, p.name)


if __name__ == "__main__":
    unittest.main()
