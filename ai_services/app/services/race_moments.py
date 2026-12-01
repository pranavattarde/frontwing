"""Race evidence derived from measured line crossings. All gaps use seconds."""

from collections import defaultdict
from statistics import median


def indexes(rows):
    laps = {(r["driver"], r["lap"]): r for r in rows if r.get("end") is not None}
    stops = sorted(
        (r["lap"], r["driver"])
        for r in rows
        if r.get("in")
        and r["lap"] > 1
        and laps.get((r["driver"], r["lap"] + 1), {}).get("out")
    )
    return laps, stops


def find_moments(rows):
    laps, stops = indexes(rows)
    candidates = []

    def add(kind, a, b, first, last):
        pair = [laps.get((d, n)) for n in (first, last) for d in (a, b)]
        if not all(pair):
            return
        pre, rival_pre, post, rival_post = pair
        before = rival_pre["end"] - pre["end"]
        after = rival_post["end"] - post["end"]
        if before >= -0.05 or after <= 0.05:
            return
        candidates.append(
            dict(
                id=f"{kind}-{a}-{b}-{first}-{last}",
                kind=kind,
                a=a,
                b=b,
                first=first,
                last=last,
                before=round(before, 3),
                after=round(after, 3),
                tyres=[[r.get("compound"), r.get("age")] for r in pair],
            )
        )

    for i, (p, d) in enumerate(stops):
        for q, rival in stops[i + 1 :]:
            if q - p > 5:
                break
            if d != rival:
                add("pit", d, rival, p - 1, q + 1)
                add("pit", rival, d, p - 1, q + 1)
    leaders = {}
    for r in laps.values():
        # Two P1 records for the same lap are ambiguous.
        if r.get("pos") == 1:
            n = r["lap"]
            leaders[n] = None if n in leaders else r["driver"]
    for n, d in leaders.items():
        previous = leaders.get(n - 1)
        if d and previous and previous != d:
            add("lead", d, previous, n - 1, n)
    selected = []
    for m in sorted(
        candidates,
        key=lambda c: (c["kind"] != "pit", abs(c["before"]) + c["after"], c["id"]),
    ):
        if any(
            {s["a"], s["b"]} == {m["a"], m["b"]}
            and m["first"] <= s["last"]
            and s["first"] <= m["last"]
            for s in selected
        ):
            continue
        selected.append(m)
        if len(selected) == 3:
            break
    return sorted(selected, key=lambda m: m["first"])


def regime(row):
    compound = row.get("compound")
    if compound in ("WET", "INTERMEDIATE"):
        return "wet"
    if compound in ("HARD", "MEDIUM", "SOFT", "SUPERSOFT", "ULTRASOFT", "HYPERSOFT"):
        return "dry"
    return None


class PitHistory:
    """Walk forward by observation time. Forecast two crossings after the decision."""

    def __init__(self, rows):
        self.laps, self.stops = indexes(rows)
        self.by_lap = defaultdict(list)
        for r in self.laps.values():
            self.by_lap[r["lap"]].append(r)
        self.costs = []
        self.results = []
        for lap, driver in sorted(
            self.stops,
            key=lambda s: self.laps.get((s[1], s[0] + 1), {}).get("end", float("inf")),
        ):
            before = self.laps.get((driver, lap - 1))
            after = self.laps.get((driver, lap + 1))
            inside = self.laps.get((driver, lap))
            pace = self.pace(driver, lap)
            if not before or not inside or not after or not pace or not regime(before):
                continue
            forecast = self.predict(driver, lap)
            if forecast:
                rival = forecast["rival"]
                other = self.laps.get((rival, lap + 1))
                if other and all(self.clean(rival, n) for n in (lap, lap + 1)):
                    observed = after["end"] - other["end"]
                    self.results.append(
                        dict(
                            **forecast,
                            observed=round(observed, 3),
                            error=round(observed - forecast["predicted"], 3),
                            available=max(after["end"], other["end"]),
                        )
                    )
            cost = after["end"] - before["end"] - 2 * pace
            if 0 < cost < 120:
                self.costs.append((after["end"], regime(before), cost))

    def clean(self, driver, lap):
        row = self.laps.get((driver, lap))
        return (
            row
            and not row.get("out")
            and not row.get("in")
            and row.get("duration")
            and row["duration"] > 0
        )

    def pace(self, driver, pit):
        recent = [
            self.laps[(driver, n)]["duration"]
            for n in range(max(1, pit - 4), pit)
            if self.clean(driver, n)
        ]
        return median(recent) if len(recent) >= 2 else None

    def predict(self, driver, pit):
        before = self.laps.get((driver, pit - 1))
        pace = self.pace(driver, pit)
        if not before or not pace:
            return None
        cutoff = before["end"]
        condition = regime(before)
        costs = [
            cost for end, cond, cost in self.costs if end < cutoff and cond == condition
        ]
        if not costs:
            return None
        for rival in sorted(self.by_lap[pit - 1], key=lambda r: r["end"], reverse=True):
            gap = cutoff - rival["end"]
            if not 0 < gap < pace:
                continue
            rival_pace = self.pace(rival["driver"], pit)
            if not rival_pace:
                continue
            predicted = gap + 2 * (pace - rival_pace) + median(costs)
            errors = sorted(
                r["error"]
                for r in self.results
                if r["available"] < cutoff and r["condition"] == condition
            )
            count = len(errors)
            return dict(
                driver=driver,
                rival=rival["driver"],
                pit=pit,
                after=pit + 1,
                condition=condition,
                predicted=round(predicted, 3),
                cost_samples=len(costs),
                error_samples=count,
                mae=round(sum(map(abs, errors)) / count, 3) if count else None,
                interval=[
                    round(predicted + errors[int((count - 1) * q)], 3)
                    for q in (0.1, 0.9)
                ]
                if count >= 5
                else None,
            )
        return None
