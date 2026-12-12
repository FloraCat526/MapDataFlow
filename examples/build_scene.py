"""Scene gallery pages for daily stops, story chapters and the camera flyover."""

from pathlib import Path

from build_mountain_flyover import build_demo as build_mountain_flyover
from mapdataflow.scene.itinerary import build as build_itinerary
from mapdataflow.scene.prepare_itinerary import build as prepare_itinerary
from mapdataflow.scene.story import build as build_story

ROOT = Path(__file__).resolve().parent


def build():
    prepare_itinerary(
        ROOT / 'data/travel-itinerary-stops.csv',
        ROOT / 'data/travel-itinerary.json',
        crs='wgs84',
        day_field='date',
        id_field='id',
        time_field='time',
        tag_field='tag',
        summary_field='summary',
        title='新加坡两日漫游 · 示例行程',
        overwrite=True,
    )
    build_itinerary(ROOT / 'data/travel-itinerary.json', ROOT / 'maps/travel-itinerary.html', overwrite=True)
    build_story(ROOT / 'data/story-timeline.json', ROOT / 'maps/story-timeline.html', overwrite=True)
    build_mountain_flyover()
    return ['travel-itinerary', 'story-timeline', 'mountain-flyover']
