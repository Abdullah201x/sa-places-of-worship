import numpy as np
import pytest

from calculate_gaps import nearest_worship_distances_m


def test_north_south_distance_is_independent_of_longitude():
    # Both cells are ~723 m north of a mosque. The former projection pushed
    # the eastern cell over the 750 m gap threshold.
    distances = nearest_worship_distances_m(
        [(38, 25), (50, 25)], np.array([(38, 25.0065), (50, 25.0065)])
    )
    assert distances == pytest.approx([722.77, 722.77], abs=0.01)


def test_nearest_mosque_and_query_order():
    distances = nearest_worship_distances_m(
        [(46, 24), (47, 24)], np.array([(47.008, 24), (46, 24), (46.007, 24)])
    )
    assert distances == pytest.approx([812.67, 0, 711.09], abs=0.1)


def test_empty_worship_catalogue_fails_explicitly():
    with pytest.raises(ValueError, match="without places of worship"):
        nearest_worship_distances_m([], np.array([(46, 24)]))
