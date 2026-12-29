from bindvo import ENDPOINTS, PARTNERS


def test_public_directory():
    assert ENDPOINTS["listCarriers"]["path"] == "/api/v1/carriers"
    assert PARTNERS
    assert all(set(entry) == {"slug", "name", "category"} for entry in PARTNERS)
