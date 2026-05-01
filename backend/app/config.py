from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    supabase_url: str
    supabase_service_key: str
    supabase_anon_key: str
    jwt_secret: str
    supabase_jwt_public_key: str = ""  # JSON-encoded JWK; falls back to hardcoded value if empty
    environment: str = "development"

    # Game constants
    capture_radius_m: int = 30
    capture_tokens_per_day: int = 5
    capture_window_start: int = 8         # 08:00 local
    capture_window_end: int = 20          # 20:00 local
    team_max_members: int = 5
    team_join_radius_m: int = 1500        # 1.5km
    corridor_radius_m: int = 1000         # 1km — matches migration 017 and corridor.py
    visit_min_interval_secs: int = 3300   # 55 min between hourly awards (tolerates clock drift)
    visit_max_bases_per_day: int = 3      # max unique bases a player can visit per day
    stronghold_days: int = 7
    district_radius_m: int = 5000         # 5km
    instant_capture: bool = False

    class Config:
        env_file = ".env"


settings = Settings()
