"""`places.tags` holds GeoJSON properties (placeholder names, inferred religion), so the
change feed must compare the real OSM tags behind them."""
from unittest.mock import MagicMock

import detect_changes
from extract_places import _create_feature, merge_nodes_into_buildings
from live_replicator import load_known_places, parse_osc_stream
from shapely.geometry import box

UNNAMED = {"amenity": "place_of_worship", "building": "mosque"}


def _props(osm_id, tags, geom_type="Polygon", version=1):
    obj = MagicMock(version=version)
    obj.timestamp.isoformat.return_value = f"2026-10-0{version}T00:00:00+00:00"
    return _create_feature(osm_id, 24.0, 46.0, tags, geom_type, obj)


def _known(props, osm_type="way"):
    cur = MagicMock()
    cur.fetchall.side_effect = [[{
        "osm_type": osm_type, "osm_id": props["osm_id"], "lat": 24.0, "lon": 46.0,
        "region_code": "SA-01", "tags": props}], []]
    conn = MagicMock()
    conn.cursor.return_value.__enter__.return_value = cur
    return load_known_places(conn)


def _way(action, tags, osm_id=7, version=2):
    body = "".join(f'<tag k="{k}" v="{v}"/>' for k, v in tags.items())
    return f'<{action}><way id="{osm_id}" version="{version}" changeset="1">{body}</way></{action}>'


def _parse(xml, known):
    return parse_osc_stream(f'<osmChange version="0.6">{xml}</osmChange>'.encode(), known_places=known)


def test_live_edit_of_an_unnamed_mosque_reports_only_the_edit():
    known = _known(_props(7, UNNAMED)["properties"])
    [ev] = _parse(_way("modify", {**UNNAMED, "religion": "muslim", "height": "9"}), known)
    assert ev["tag_diff"] == {"added": {"religion": "muslim"}}  # `height` is not in the dataset
    assert ev["flags"] == []


def test_live_deletion_of_an_unnamed_mosque_is_not_a_named_deletion():
    [ev] = _parse(_way("delete", {}), _known(_props(7, UNNAMED)["properties"]))
    assert ev["flags"] == []
    named = _known(_props(7, {**UNNAMED, "name": "مسجد النور"})["properties"])
    [ev] = _parse(_way("delete", {}), named)
    assert ev["flags"] == ["deleted-named-mosque"]


def test_live_real_name_removal_is_still_flagged():
    known = _known(_props(7, {**UNNAMED, "name": "مسجد النور"})["properties"])
    [ev] = _parse(_way("modify", UNNAMED), known)
    assert ev["flags"] == ["name-removed"]
    assert ev["tag_diff"] == {"removed": {"name": "مسجد النور"}}


def test_live_edit_of_a_building_ignores_tags_merged_from_its_poi_node():
    way_tags = {"building": "mosque"}
    node_tags = {"amenity": "place_of_worship", "name": "مسجد النور"}
    way = _props(7, way_tags)
    merge_nodes_into_buildings([(_props(8, node_tags, "Point"), node_tags)],
                               [(way, way_tags, box(45.999, 23.999, 46.001, 24.001))])
    assert way["properties"]["poi_node_id"] == 8
    [ev] = _parse(_way("modify", way_tags), _known(way["properties"]))
    assert (ev["tag_diff"], ev["flags"]) == ({}, [])


def test_several_versions_of_one_object_in_a_single_diff():
    created = ('<create><node id="5" version="1" lat="24.7" lon="46.7">'
               '<tag k="amenity" v="place_of_worship"/><tag k="name" v="A"/></node></create>')
    deleted = '<delete><node id="5" version="2" lat="24.7" lon="46.7"/></delete>'
    events = _parse(created + deleted, {})
    assert [e["kind"] for e in events] == ["created", "deleted"]
    assert events[1]["flags"] == ["deleted-named-mosque"]
    # Deleting it a second time has nothing left to delete
    assert len(_parse(created + deleted + deleted, {})) == 2


def _daily(monkeypatch, old, new):
    def row(props):
        return {"osm_type": "way", "osm_id": props["osm_id"], "version": props["version"], "name": props["name"],
                "name_norm": "", "tags": props, "lon": 46.0, "lat": 24.0, "region_code": "SA-01"}
    cur = MagicMock()
    cur.fetchone.return_value = {"version": "v1"}
    cur.fetchall.side_effect = [[row(p) for p in old], [row(p) for p in new], [], []]
    conn = MagicMock()
    conn.cursor.return_value.__enter__.return_value = cur
    monkeypatch.setattr(detect_changes, "read_summary", lambda: {"updated_at": "2026-10-30T00:00:00Z"})
    return detect_changes.detect_and_record_daily_changes(conn)


def test_daily_diff_compares_real_tags(monkeypatch):
    old = [_props(7, UNNAMED)["properties"], _props(9, {"amenity": "place_of_worship"})["properties"]]
    new = [_props(7, {**UNNAMED, "name": "مسجد النور"}, version=2)["properties"]]
    modified, deleted = _daily(monkeypatch, old, new)
    assert modified["tag_diff"] == {"added": {"name": "مسجد النور"}}
    assert (deleted["kind"], deleted["flags"]) == ("deleted", [])


def test_daily_diff_does_not_report_an_inferred_religion_as_changed(monkeypatch):
    old = [_props(9, {"amenity": "place_of_worship"})["properties"]]
    new = [_props(9, {"amenity": "place_of_worship", "religion": "muslim"}, version=2)["properties"]]
    [ev] = _daily(monkeypatch, old, new)
    assert ev["flags"] == []
