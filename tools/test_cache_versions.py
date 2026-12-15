#!/usr/bin/env python3
"""Offline regression for the cache version gate; uses an isolated synthetic git repo."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


CHECKER = str(Path(__file__).with_name("check-cache-versions.py").resolve())


class CacheVersions(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.git("init", "-q")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Cache gate test")
        self.write("index.html", '<script type="module" src="./js/app.js?v=1"></script>'
                   '<script type="module" src="./js/contacts.js?v=1"></script>'
                   '<link rel="stylesheet" href="./css/app.css?v=1">')
        self.write("js/contacts.js", 'import "./app.js?v=1";')
        self.write("js/app.js", 'import "./leaf.mjs?v=1";')
        self.write("js/leaf.mjs", 'export const n = 1;')
        self.write("css/app.css", 'body{color:black}')
        self.base = self.commit()

    def write(self, path, content):
        p = self.root / path
        p.parent.mkdir(exist_ok=True, parents=True)
        p.write_text(content, encoding="utf-8")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, text=True).strip()

    def commit(self):
        self.git("add", ".")
        self.git("commit", "-qm", "fixture")
        return self.git("rev-parse", "HEAD")

    def run_gate(self, args=()):
        return subprocess.run([sys.executable, CHECKER, *args], cwd=self.root, text=True, capture_output=True)

    def test_ignored_import_examples(self):
        self.write("js/leaf.mjs", """// import './not-a-file.mjs';
/* import sample from './also-not-a-file.mjs'; */
const guide = "import './example.mjs';";
export const n = 1;
""")
        self.commit()
        result = self.run_gate()
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_unchanged(self):
        self.assertEqual(self.run_gate(("--base", self.base)).returncode, 0)

    def test_changed_leaf_detected(self):
        self.write("js/leaf.mjs", "export const n = 2;")
        self.commit()
        result = self.run_gate(("--base", self.base))
        self.assertEqual(result.returncode, 1)
        self.assertIn("js/app.js: js/leaf.mjs changed", result.stderr)

    def test_stale_indirect_app_detected(self):
        self.write("js/app.js", 'import "./leaf.mjs?v=2";')
        self.write("js/leaf.mjs", "export const n = 2;")
        self.commit()
        result = self.run_gate(("--base", self.base))
        self.assertEqual(result.returncode, 1)
        self.assertIn("contacts.js: js/app.js changed", result.stderr)

    def test_split_module_versions_detected_even_without_base(self):
        self.write("js/contacts.js", 'import "./app.js?v=2";')
        self.commit()
        result = self.run_gate()
        self.assertEqual(result.returncode, 1)
        self.assertIn("multiple versions: 1, 2", result.stderr)

    def test_fresh_versions_may_differ_for_different_files(self):
        self.write("js/app.js", 'import "./leaf.mjs?v=leaf2";')
        self.write("js/leaf.mjs", "export const n = 2;")
        self.write("js/contacts.js", 'import "./app.js?v=app2";')
        self.write("css/app.css", 'body{color:white}')
        self.write("index.html", '<script type="module" src="./js/app.js?v=app2"></script>'
                   '<script type="module" src="./js/contacts.js?v=contacts2"></script>'
                   '<link rel="stylesheet" href="./css/app.css?v=css2">')
        self.commit()
        result = self.run_gate(("--base", self.base))
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_changed_css_uses_previous_cache_key(self):
        self.write("css/app.css", 'body{color:white}')
        self.commit()
        result = self.run_gate(("--base", self.base))
        self.assertEqual(result.returncode, 1)
        self.assertIn("index.html: css/app.css changed", result.stderr)


if __name__ == "__main__":
    unittest.main()
