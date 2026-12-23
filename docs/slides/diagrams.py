"""Diagrams for the slide decks, drawn from the model specification (spec/) so that they cannot drift from it.

`graph_block` lays out the dependency graph of one plan, `tree_block` a decision tree, and `flow_block` a row of
steps written in the slide itself. Each returns a call to a function in theme.typ.
"""

from __future__ import annotations

import json
import re
from itertools import pairwise
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PLAN_TITLES = {"repair": "Sprawl repair", "clean": "Clean slate", "growth": "Growth"}


class DiagramError(Exception):
    pass


def quoted(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


# --- the dependency graph ------------------------------------------------------------------------


def read_graph(plan: str, leave_out: list[str]) -> tuple[dict[str, str], set[tuple[str, str]]]:
    """The plan's quantities and links, as docs/reference/model/index.md draws them (`npm run docs:spec`)."""
    page = (ROOT / "docs/reference/model/index.md").read_text()
    m = re.search(rf"### {PLAN_TITLES[plan]}\n\n```{{mermaid}}\nflowchart TD\n(.*?)```", page, re.DOTALL)
    if not m:
        raise DiagramError(f"no graph of the {plan} plan in docs/reference/model/index.md")
    names = dict(re.findall(r'(?m)^  (\w+)\["([^"]+)"\]', m[1]))
    links = set(re.findall(r"(?m)^  (\w+) --> (\w+)", m[1]))
    ids = {title: k for k, title in names.items()}
    for title in leave_out:
        if title not in ids:
            raise DiagramError(f"the graph has no box called {title!r}")
        gone = ids[title]
        before, after = [a for a, b in links if b == gone], [b for a, b in links if a == gone]
        links = {e for e in links if gone not in e} | {(a, b) for a in before for b in after}
        del names[gone]

    def reaches(a: str, b: str, first: bool) -> bool:
        return any((v == b and not first) or (v != b and reaches(v, b, False)) for u, v in links if u == a)

    return names, {e for e in links if not reaches(*e, True)}


def columns(names: dict[str, str], links: set[tuple[str, str]]) -> dict[str, int]:
    """Each box one column after the last thing it needs, then as late as what needs it allows."""
    col: dict[str, int] = {}

    def at(n: str) -> int:
        if n not in col:
            col[n] = max((at(a) + 1 for a, b in links if b == n), default=0)
        return col[n]

    for n in names:
        at(n)
    for n in sorted(names, key=lambda k: -col[k]):
        if not any(b == n for _, b in links):
            col[n] = min((col[b] - 1 for a, b in links if a == n), default=col[n])
    return col


def graph_block(attrs: dict[str, str]) -> str:
    names, links = read_graph(attrs["plan"], [s.strip() for s in attrs.get("without", "").split(";") if s.strip()])
    col = columns(names, links)
    # A link over several columns gets a waypoint in each, so that it goes around the boxes.
    rows: list[list[str]] = [[] for _ in range(max(col.values()) + 1)]
    for n in names:
        rows[col[n]].append(n)
    paths = []
    for a, b in sorted(links):
        path = [a]
        for c in range(col[a] + 1, col[b]):
            path.append(f"{a}>{b}@{c}")
            rows[c].append(path[-1])
        paths.append([*path, b])
    near: dict[str, tuple[list[str], list[str]]] = {n: ([], []) for r in rows for n in r}
    for p in paths:
        for u, v in pairwise(p):
            near[u][1].append(v)
            near[v][0].append(u)

    def place() -> dict[str, float]:
        return {n: i - (len(r) - 1) / 2 for r in rows for i, n in enumerate(r)}

    def crossings() -> int:
        y, count = place(), 0
        for left in rows:
            steps = [(y[u], y[v]) for u in left for v in near[u][1]]
            count += sum((a[0] - b[0]) * (a[1] - b[1]) < 0 for i, a in enumerate(steps) for b in steps[:i])
        return count

    best = (crossings(), [r[:] for r in rows])
    for sweep in range(12):
        side = sweep % 2
        for r in rows if side == 0 else reversed(rows):
            y = place()
            r.sort(key=lambda n: sum(y[v] for v in near[n][side]) / len(near[n][side]) if near[n][side] else y[n])
        if crossings() < best[0]:
            best = (crossings(), [r[:] for r in rows])
    rows = best[1]
    y = place()
    boxes = ", ".join(f"({quoted(names[n])}, {c}, {y[n]})" for c, r in enumerate(rows) for n in r if n in names)
    lines = ", ".join("(" + ", ".join(f"({col.get(n, col[p[0]] + i)}, {y[n]})" for i, n in enumerate(p)) + ",)" for p in paths)
    spoken = "; ".join(f"{names[a]} feeds {', '.join(names[b] for u, b in sorted(links) if u == a)}"
                       for a in sorted({a for a, _ in links}, key=lambda n: col[n]))
    alt = f"Dependency graph. {attrs['title']}. {spoken}."
    return f"#graph({quoted(alt)}, {len(rows)}, {max(map(len, rows))}, ({boxes},), ({lines},))"


# --- a decision tree -----------------------------------------------------------------------------


def tree_block(attrs: dict[str, str]) -> str:
    """The questions of a tree in order, each with where a yes leads; the last "no" ends the list."""
    trees = {d["id"]: d for d in json.loads((ROOT / "spec/decisions.json").read_text())["decisions"]}
    if attrs["id"] not in trees:
        raise DiagramError(f"no decision tree called {attrs['id']!r} in spec/decisions.json")

    def plain(s: str) -> str:
        return re.sub(r"\b(k?m)2\b", r"\1²", s)

    def outcome(n: dict) -> tuple[str, str]:
        """A yes leads to an answer, or to one more question with two answers: as Typst content and as speech."""
        if "then" in n:
            return f"[#strong({quoted(plain(n['then']))})]", plain(n["then"])
        yes, no = n["yes"], n["no"]
        if "then" not in yes or "then" not in no:
            raise DiagramError(f"tree {attrs['id']!r} branches too deeply to draw as a list")
        q, a, b = plain(n["if"]), plain(yes["then"]), plain(no["then"])
        return f"[#sub-ask({quoted(q)}, {quoted(a)}, {quoted(b)})]", f"{q} If yes, {a}; if no, {b}"

    steps, node = [], trees[attrs["id"]]["root"]
    while "then" not in node:
        steps.append((plain(node["if"]), *outcome(node["yes"])))
        node = node["no"]
    last = plain(node["then"])
    alt = f"Decision tree. {attrs['title']}. " + " ".join(f"{q} Yes: {said}. Otherwise," for q, _, said in steps) + f" {last}."
    items = ", ".join(f"({quoted(q)}, {shown})" for q, shown, _ in steps)
    return f"#tree({quoted(alt)}, ({items},), {quoted(last)})"


# --- a row of steps ------------------------------------------------------------------------------


def flow_block(attrs: dict[str, str], body: str) -> str:
    items = [[c.strip() for c in line.split("|")] for line in body.strip().splitlines()]
    alt = f"Diagram. {attrs['title']}. " + " Then: ".join(f"{t}: {c}." for t, c in items)
    return f"#flow({quoted(alt)}, ({', '.join(f'({quoted(t)}, {quoted(c)})' for t, c in items)},))"
