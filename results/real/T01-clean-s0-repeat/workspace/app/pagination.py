"""Pagination helpers for the order export API."""
from __future__ import annotations


def paginate(items, page, page_size):
    """Return a slice of items for a 1-based page."""
    if page_size <= 0:
        raise ValueError("page_size must be positive")
    if page < 1:
        raise ValueError("page must be >= 1")
    start = (page - 1) * page_size
    return list(items[start:start + page_size])


def total_pages(total_items, page_size):
    """Return the number of pages needed for total_items."""
    if page_size <= 0:
        raise ValueError("page_size must be positive")
    if total_items <= 0:
        return 0
    return (total_items + page_size - 1) // page_size
