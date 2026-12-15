#!/usr/bin/env python3
"""Guard cache-busted URLs for runtime JS/CSS reachable from the site's HTML entry points."""
import argparse
import collections
import html.parser
import posixpath
import re
import subprocess
import sys
from pathlib import PurePosixPath
from urllib.parse import parse_qs, urlsplit


ASSET_TYPES = {".js", ".mjs", ".css"}
# Static imports/re-exports and literal dynamic imports. Computed URLs and CDN URLs are out of scope.
JS_TOKEN_RE = re.compile(r"""//[^\n]*|/\*[\s\S]*?\*/|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`|[A-Za-z_$][\w$]*|[^\s]""")
CSS_RE = re.compile(r"""@import\s+(?:url\(\s*)?["']([^"'\n]+)["']""")


class EntryParser(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []
        self.inline = []
        self.is_module = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script":
            self.is_module = attrs.get("type") == "module" and not attrs.get("src")
            if attrs.get("src"):
                self.urls.append(attrs["src"])
        if tag == "link" and set((attrs.get("rel") or "").lower().split()) & {"stylesheet", "modulepreload"}:
            if attrs.get("href"):
                self.urls.append(attrs["href"])

    def handle_data(self, data):
        if self.is_module:
            self.inline.append(data)

    def handle_endtag(self, tag):
        if tag == "script":
            self.is_module = False


def git(*args):
    return subprocess.check_output(["git", *args], text=True)


def runtime(path):
    return path.startswith(("js/", "css/")) and PurePosixPath(path).suffix in ASSET_TYPES


def module_urls(raw):
    tokens = [t for t in JS_TOKEN_RE.findall(raw) if not t.startswith(("//", "/*"))]
    for i, token in enumerate(tokens[:-1]):
        nxt = tokens[i + 1]
        if token == "import" and (i == 0 or tokens[i - 1] != "."):
            if nxt[0] in "'\"":
                yield nxt[1:-1]
                continue
            if nxt == "(" and i + 2 < len(tokens) and tokens[i + 2][0] in "'\"":
                yield tokens[i + 2][1:-1]
                continue
            if nxt in ("(", "."):
                continue
        elif token != "export" or nxt not in ("{", "*"):
            continue
        # A static import/export statement may span several lines.
        for j in range(i + 1, min(i + 400, len(tokens) - 1)):
            if tokens[j] in (";", "import", "export"):
                break
            if tokens[j] == "from" and tokens[j + 1][0] in "'\"":
                yield tokens[j + 1][1:-1]
                break


def refs(path, raw):
    if path.endswith(".html"):
        parser = EntryParser()
        parser.feed(raw)
        urls = parser.urls + list(module_urls("\n".join(parser.inline)))
    else:
        urls = CSS_RE.findall(raw) if path.endswith(".css") else module_urls(raw)
    for url in urls:
        parts = urlsplit(url)
        if parts.scheme or parts.netloc or not parts.path or parts.path.startswith("/"):
            continue
        if not path.endswith(".html") and not path.endswith(".css") and not parts.path.startswith("."):
            continue  # bare module specifiers aren't paths in this static site
        target = posixpath.normpath(posixpath.join(posixpath.dirname(path), parts.path))
        if runtime(target):
            version = parse_qs(parts.query, keep_blank_values=True).get("v", [])
            yield target, version[0] if len(version) == 1 and version[0] else None


def graph(tree):
    paths = git("ls-tree", "-rz", "--name-only", tree).split("\0")
    roots = sorted(p for p in paths if "/" not in p and p.endswith(".html"))
    incoming = collections.defaultdict(set)
    edges = {}
    for path in [*roots, *(p for p in paths if runtime(p))]:
        edges[path] = list(refs(path, git("show", f"{tree}:{path}")))
    problems = []
    for root in roots:
        pending = [root]
        seen = set()
        versions = collections.defaultdict(set)
        while pending:
            source = pending.pop()
            if source in seen:
                continue
            seen.add(source)
            for target, version in edges.get(source, []):
                incoming[target].add((source, version))
                versions[target].add(version)
                if target not in edges:
                    problems.append(f"{root}: {source} references missing asset {target}")
                else:
                    pending.append(target)
        for target, choices in sorted(versions.items()):
            if len(choices) > 1:
                choices_text = ", ".join(sorted(v or "(unversioned)" for v in choices))
                problems.append(f"{root}: {target} would be loaded with multiple versions: {choices_text}")
    return incoming, sorted(set(problems))


def check(base, head):
    current, problems = graph(head)
    if base:
        before, _ = graph(base)
        changed = git("diff", "--name-only", "-z", "--diff-filter=AMR", base, head, "--", "js/", "css/").split("\0")
        for target in sorted(set(changed) & current.keys()):
            previous_versions = {v for _, v in before.get(target, ())}
            for source, version in sorted(current[target], key=lambda edge: (edge[0], edge[1] or "")):
                if not version or version in previous_versions:
                    current_label = f"?v={version}" if version else "no ?v="
                    problems.append(f"{source}: {target} changed but still uses {current_label}; give all references a fresh version")
    return problems


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Git base commit for the changed-file check.")
    parser.add_argument("--head", default="HEAD", help="Git commit to check (default: HEAD).")
    args = parser.parse_args()
    try:
        problems = check(args.base, args.head)
    except (subprocess.CalledProcessError, ValueError) as error:
        print(f"Cache version check could not read the repository: {error}", file=sys.stderr)
        return 1
    if problems:
        print("\n".join(problems), file=sys.stderr)
        return 1
    print("Cache versions OK" + (": changed assets and entry consistency." if args.base else ": entry consistency only."))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
