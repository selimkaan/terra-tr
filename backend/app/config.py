from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    supabase_url: str
    supabase_service_key: str
    supabase_anon_key: str
    jwt_secret: str
    environment: str = "development"

    # Game constants
    capture_radius_m: int = 30
    capture_walk_secs: int = 180          # 3 minutes of walking
    capture_lock_hours: int = 24
    capture_tokens_per_day: int = 5
    instant_capture: bool = False   # demo mode: skip walking requirement
    capture_window_start: int = 8         # 08:00 local
    capture_window_end: int = 20          # 20:00 local
    team_max_members: int = 5
    team_join_radius_m: int = 1500        # 1.5km
    corridor_radius_m: int = 500
    visit_bonus_pts: int = 25
    visit_dwell_secs: int = 300           # 5 minutes
    visit_max_per_day: int = 3
    stronghold_days: int = 7
    district_radius_m: int = 5000         # 5km
    heartbeat_max_gap_secs: int = 30      # max gap between capture heartbeats

    class Config:
        env_file = ".env"


settings = Settings()
