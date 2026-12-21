"""GET /v1/breaks/config: the Study card's Break window settings."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_break_config_offers_the_four_lengths_and_gangnam_style(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("REVA_BREAK_SONG_YOUTUBE_ID", raising=False)
    response = client.get("/v1/breaks/config")
    assert response.status_code == 200
    assert response.json() == {
        "durations_minutes": [2, 5, 10, 15],
        "song": {"title": "Gangnam Style", "artist": "PSY", "youtube_id": "9bZkp7q19f0"},
    }


def test_break_song_can_be_swapped_by_env_and_bad_ids_are_ignored(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("REVA_BREAK_SONG_YOUTUBE_ID", "abcDEF123_-")
    monkeypatch.setenv("REVA_BREAK_SONG_TITLE", "Dance break")
    song = client.get("/v1/breaks/config").json()["song"]
    assert song == {"title": "Dance break", "artist": "", "youtube_id": "abcDEF123_-"}

    # Not an 11-character YouTube id: keep the default rather than break the player.
    monkeypatch.setenv("REVA_BREAK_SONG_YOUTUBE_ID", "https://evil.example/x")
    assert client.get("/v1/breaks/config").json()["song"]["youtube_id"] == "9bZkp7q19f0"
