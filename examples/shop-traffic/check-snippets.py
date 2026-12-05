#!/usr/bin/env python3
"""Extract README snippets from the original sources that CI builds."""
from pathlib import Path
import re

EXAMPLES = Path(__file__).resolve().parents[1]
SNIPPET = re.compile(r"<!-- source: ([^ ]+) -->\n```(?:typescript|swift)\n(.*?)```", re.DOTALL)
EXPECTED = {
    ("shop-node/README.md", "shop-node/src/wrapper.ts"),
    ("shop-swift/README.md", "shop-swift/Sources/ShopApp/ShopApp.swift"),
    ("shop-swift/README.md", "shop-swift/Sources/ShopServer/main.swift"),
}


def main():
    found = set()
    for readme in sorted({readme for readme, _ in EXPECTED}):
        for source, snippet in SNIPPET.findall((EXAMPLES / readme).read_text()):
            pair = (readme, source)
            if pair not in EXPECTED or pair in found:
                raise ValueError(f"Unexpected or duplicate snippet: {pair}")
            text = ("\n" + (EXAMPLES / source).read_bytes().decode("utf-8"))
            # Require a unique contiguous excerpt with complete source lines.
            excerpt = "\n" + snippet
            if text.count(excerpt) != 1 or not snippet.endswith("\n"):
                raise ValueError(f"{readme}: snippet differs from {source}")
            found.add(pair)
            start = text.index(excerpt) + 1
            extracted = text[start:start + len(snippet)]
            print(f"Extracted {source} for {readme}:\n{extracted}", end="")
    if found != EXPECTED:
        raise ValueError(f"Missing snippets: {EXPECTED - found}")


if __name__ == "__main__":
    main()
