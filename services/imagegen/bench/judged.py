"""Decodes blind A/B verdicts (from the blind-judge-pairs workflow) with the pair folder's key.json:

    python3 services/imagegen/bench/judged.py <verdicts.json> [--save <name>]

<verdicts.json>: {"dir": <blind pair folder>, "verdicts": [{"id", "judge", "A": {...}, "B": {...}, "winner"}]}.
Prints, per side (e.g. alta vs baseline): mean of each rubric dimension and of the overall score (N/A
dimensions excluded), wins/ties/losses per judgement and per case (majority), and inventions per image.
"""

import json
import os
import sys
from collections import defaultdict

DIMS = ["colour", "text_logos", "shape", "details", "texture", "pattern", "realism", "presentation", "overall"]


def main(path: str, save: str | None) -> dict:
    data = json.load(open(path))
    key = json.load(open(os.path.join(data["dir"], "key.json")))
    scores: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
    inventions: dict[str, list[int]] = defaultdict(list)
    wins: dict[str, int] = defaultdict(int)
    per_case: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    per_case_overall: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
    for v in data["verdicts"]:
        k = key[v["id"]]
        for side in ("A", "B"):
            run = k[side]
            for d in DIMS:
                x = v[side].get(d, -1)
                if isinstance(x, (int, float)) and x >= 0:
                    scores[run][d].append(float(x))
            inventions[run].append(len(v[side].get("inventions", [])))
            per_case_overall[v["id"]][run].append(float(v[side].get("overall", 0)))
        w = v["winner"]
        winner = "tie" if w == "tie" else k[w]
        wins[winner] += 1
        per_case[v["id"]][winner] += 1
    runs = sorted(scores)
    out = {"runs": {}, "cases": {}}
    for r in runs:
        out["runs"][r] = {d: round(sum(scores[r][d]) / len(scores[r][d]), 2) if scores[r][d] else None for d in DIMS}
        out["runs"][r]["inventions_per_image"] = round(sum(inventions[r]) / max(1, len(inventions[r])), 2)
        out["runs"][r]["judgement_wins"] = wins[r]
    out["ties"] = wins["tie"]
    case_wins: dict[str, int] = defaultdict(int)
    for cid, c in per_case.items():
        best = max(c.items(), key=lambda kv: kv[1])
        top = [k for k, n in c.items() if n == best[1]]
        w = top[0] if len(top) == 1 else "tie"
        case_wins[w] += 1
        out["cases"][cid] = {"winner": w, "overall": {r: round(sum(x) / len(x), 2) for r, x in per_case_overall[cid].items()}}
    out["case_wins"] = dict(case_wins)
    print(f"{'':14s}" + "".join(f"{d[:10]:>11s}" for d in DIMS) + "   invent/img")
    for r in runs:
        row = out["runs"][r]
        print(f"{r[:14]:14s}" + "".join(f"{(row[d] if row[d] is not None else float('nan')):11.2f}" for d in DIMS) + f"   {row['inventions_per_image']:.2f}")
    print("judgements won:", {r: wins[r] for r in runs}, "ties:", wins["tie"], "| cases won (majority):", dict(case_wins))
    if save:
        root = os.path.dirname(os.path.dirname(data["dir"]))
        json.dump(out, open(os.path.join(root, f"judged-{save}.json"), "w"), indent=1)
    return out


if __name__ == "__main__":
    args = sys.argv[1:]
    save = args[args.index("--save") + 1] if "--save" in args else None
    main(args[0], save)
