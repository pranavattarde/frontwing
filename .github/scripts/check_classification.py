"""Historical supplier smoke check. Reference: https://www.formula1.com/en/results/2026/races/1301/qatar/race-result"""
from app.services.published_results import published_classification


result = published_classification(2026, 22, "2026-11-29")
assert result and [(row["code"], row["time"]) for row in result["podium"]] == [
    ("ANT", "1:23:58.209"), ("RUS", "+31.476"), ("PIA", "+33.017")
], "Published Qatar classification differs from the reference"
assert (result["fastest_lap"]["code"], result["fastest_lap"]["lap_time"]) == ("ANT", "1:25.407")
