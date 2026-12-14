import pytest

from app.pagination import paginate, total_pages


def test_first_page():
    assert paginate([1, 2, 3, 4, 5], 1, 2) == [1, 2]


def test_middle_page():
    assert paginate([1, 2, 3, 4, 5], 2, 2) == [3, 4]


def test_last_page():
    assert paginate([1, 2, 3, 4, 5], 3, 2) == [5]


def test_page_beyond_end_is_empty():
    assert paginate([1, 2, 3], 5, 2) == []


def test_page_zero_rejected():
    with pytest.raises(ValueError):
        paginate([1, 2, 3], 0, 2)


def test_total_pages_rounds_up():
    assert total_pages(5, 2) == 3
    assert total_pages(4, 2) == 2
    assert total_pages(0, 2) == 0
