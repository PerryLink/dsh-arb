# order-export pagination

The export API exposes two helpers:

- `paginate(items, page, page_size)`: 1-based page slicing. `page < 1` raises `ValueError`; pages beyond the end return `[]`.
- `total_pages(total_items, page_size)`: ceiling division of `total_items / page_size` (0 when empty).

Run the tests with `python3 -m pytest -q`.
