"""GET /v1/breaks/config: the Study card's Break window settings."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_break_config_offers_the_four_lengths_and_the_break_tune(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("REBOT_BREAK_SONG_URL", raising=False)
    response = client.get("/v1/breaks/config")
    assert response.status_code == 200
    assert response.json() == {
        "durations_minutes": [2, 5, 10, 15],
        "song": {"title": "Break tune", "artist": "", "audio_url": "/audio/break-tune.m4a"},
    }


def test_break_tune_can_be_swapped_by_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("REBOT_BREAK_SONG_URL", "https://cdn.example.com/tunes/dance.mp3")
    monkeypatch.setenv("REBOT_BREAK_SONG_TITLE", "Dance break")
    monkeypatch.setenv("REBOT_BREAK_SONG_ARTIST", "The Band")
    assert client.get("/v1/breaks/config").json()["song"] == {
        "title": "Dance break",
        "artist": "The Band",
        "audio_url": "https://cdn.example.com/tunes/dance.mp3",
    }

    monkeypatch.setenv("REBOT_BREAK_SONG_URL", "/audio/other.mp3")
    monkeypatch.delenv("REBOT_BREAK_SONG_TITLE")
    assert client.get("/v1/breaks/config").json()["song"]["title"] == "Break tune"


@pytest.mark.parametrize(
    "bad",
    [
        "http://insecure.example/x.mp3",
        "javascript:alert(1)",
        "audio/no-leading-slash.mp3",
        "/audio/with space.mp3",
        'https://evil.example/"><script>',
    ],
)
def test_unsafe_break_tune_urls_are_ignored(monkeypatch: pytest.MonkeyPatch, bad: str) -> None:
    monkeypatch.setenv("REBOT_BREAK_SONG_URL", bad)
    assert client.get("/v1/breaks/config").json()["song"]["audio_url"] == "/audio/break-tune.m4a"
