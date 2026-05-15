import logging
from pydantic import field_validator
from pydantic_settings import BaseSettings

log = logging.getLogger("terra")


class Settings(BaseSettings):
    supabase_url: str
    supabase_service_key: str
    supabase_anon_key: str
    jwt_secret: str
    supabase_jwt_public_key: str = ""  # JSON-encoded JWK; falls back to hardcoded value if empty
    admin_secret: str = ""  # Separate admin key — falls back to service key if empty
    environment: str = "development"

    # Game constants
    capture_radius_m: int = 100
    capture_tokens_per_day: int = 5
    capture_window_start: int = 8         # 08:00 local
    capture_window_end: int = 20          # 20:00 local
    team_max_members: int = 5
    team_join_radius_m: int = 1500        # 1.5km
    corridor_radius_m: int = 1000         # 1km — matches migration 017
    visit_min_interval_secs: int = 3300   # 55 min between hourly awards (tolerates clock drift)
    visit_max_bases_per_day: int = 3      # max unique bases a player can visit per day
    stronghold_days: int = 7
    district_radius_m: int = 5000         # 5km
    instant_capture: bool = False

    @field_validator("capture_window_end")
    @classmethod
    def window_order(cls, v, info):
        start = info.data.get("capture_window_start", 0)
        if v <= start:
            raise ValueError(f"capture_window_end ({v}) must be > capture_window_start ({start})")
        return v

    @field_validator("capture_radius_m", "team_join_radius_m", "district_radius_m", "corridor_radius_m")
    @classmethod
    def positive_radius(cls, v, info):
        if v <= 0:
            raise ValueError(f"{info.field_name} must be positive (got {v})")
        return v

    @field_validator("team_max_members")
    @classmethod
    def team_cap_range(cls, v):
        if not (1 <= v <= 50):
            raise ValueError(f"team_max_members must be 1-50 (got {v})")
        return v

    class Config:
        env_file = ".env"


settings = Settings()
