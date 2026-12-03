"""The race lap records on each circuit's current layout (F11.1).

What the speed model is calibrated and tested against. The fastest race lap
since the current layout was first raced (the backend's `LAYOUT_SINCE`,
F9.2), from the 1950–2025 data; copied from the live
`GET /api/circuits/{circuit_id}` on 2026-12-03 so the generator and its
tests run offline. Update it with the circuit facts after a season.
Keyed by Jolpica's circuit_id, in calendar order.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class LapRecord:
    time_ms: int
    driver: str
    season: int

    @property
    def seconds(self) -> float:
        return self.time_ms / 1000


LAP_RECORDS: dict[str, LapRecord] = {
    "albert_park": LapRecord(79_813, "Charles Leclerc", 2024),  # 1:19.813
    "shanghai": LapRecord(92_238, "Michael Schumacher", 2004),  # 1:32.238
    "suzuka": LapRecord(90_965, "Andrea Kimi Antonelli", 2025),  # 1:30.965
    "miami": LapRecord(89_708, "Max Verstappen", 2023),  # 1:29.708
    "villeneuve": LapRecord(73_078, "Valtteri Bottas", 2019),  # 1:13.078
    "monaco": LapRecord(72_909, "Lewis Hamilton", 2021),  # 1:12.909
    "catalunya": LapRecord(75_743, "Oscar Piastri", 2025),  # 1:15.743
    "red_bull_ring": LapRecord(65_619, "Carlos Sainz", 2020),  # 1:05.619
    "silverstone": LapRecord(87_097, "Max Verstappen", 2020),  # 1:27.097
    "spa": LapRecord(104_701, "Sergio Pérez", 2024),  # 1:44.701
    "hungaroring": LapRecord(76_627, "Lewis Hamilton", 2020),  # 1:16.627
    "zandvoort": LapRecord(71_097, "Lewis Hamilton", 2021),  # 1:11.097
    "monza": LapRecord(80_901, "Lando Norris", 2025),  # 1:20.901
    # madring: none yet (first raced in 2026)
    "baku": LapRecord(103_009, "Charles Leclerc", 2019),  # 1:43.009
    "sepang": LapRecord(94_080, "Sebastian Vettel", 2017),  # 1:34.080
    "marina_bay": LapRecord(93_808, "Lewis Hamilton", 2025),  # 1:33.808
    "americas": LapRecord(96_169, "Charles Leclerc", 2019),  # 1:36.169
    "rodriguez": LapRecord(77_774, "Valtteri Bottas", 2021),  # 1:17.774
    "interlagos": LapRecord(70_540, "Valtteri Bottas", 2018),  # 1:10.540
    "vegas": LapRecord(93_365, "Max Verstappen", 2025),  # 1:33.365
    "losail": LapRecord(82_384, "Lando Norris", 2024),  # 1:22.384
    "yas_marina": LapRecord(85_637, "Kevin Magnussen", 2024),  # 1:25.637
}
