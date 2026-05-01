"""
Corridor bonus computation.
A corridor is a set of bases all owned by the same team,
where each base is within 1000m of at least one other base in the set.
BFS/DFS to find connected components among team-owned bases.

Bonus tiers (matching §12 of design decisions):
  2 connected bases → +10%  (multiply points by 1.10)
  3 connected bases → +20%
  4+ connected bases → +35%
"""
from haversine import haversine, Unit


CORRIDOR_RADIUS_M = 1000


def find_corridors(bases: list[dict]) -> list[list[dict]]:
    """
    Given a list of bases (each with lat, lon, id, team_id),
    find connected components (corridors) for each team.
    Returns a list of corridors, each being a list of bases.
    """
    if not bases:
        return []

    # Group by team (or by solo player when no team)
    by_team: dict[str, list[dict]] = {}
    for b in bases:
        tid = b.get("team_id") or (
            f"solo:{b['captured_by']}" if b.get("captured_by") else None
        )
        if tid:
            by_team.setdefault(tid, []).append(b)

    corridors = []
    for team_id, team_bases in by_team.items():
        # BFS to find connected components
        visited = set()
        for i, base in enumerate(team_bases):
            if base["id"] in visited:
                continue

            # Start a new component
            component = []
            queue = [base]
            while queue:
                current = queue.pop(0)
                if current["id"] in visited:
                    continue
                visited.add(current["id"])
                component.append(current)

                for other in team_bases:
                    if other["id"] not in visited:
                        dist = haversine(
                            (current["lat"], current["lon"]),
                            (other["lat"], other["lon"]),
                            unit=Unit.METERS,
                        )
                        if dist <= CORRIDOR_RADIUS_M:
                            queue.append(other)

            if len(component) >= 2:
                corridors.append(component)

    return corridors


def corridor_multiplier(component_size: int) -> float:
    if component_size >= 4:
        return 2.00
    elif component_size == 3:
        return 1.60
    elif component_size == 2:
        return 1.25
    return 1.0


def compute_team_corridor_bonus(bases: list[dict]) -> dict[str, float]:
    """
    Returns {base_id: multiplier} for all bases that are part of a corridor.
    Bases not in any corridor get multiplier 1.0 (implicitly).
    """
    corridors = find_corridors(bases)
    result: dict[str, float] = {}
    for component in corridors:
        mult = corridor_multiplier(len(component))
        for b in component:
            # A base could theoretically be in multiple components across teams,
            # but since we group by team first this won't happen.
            result[b["id"]] = mult
    return result
