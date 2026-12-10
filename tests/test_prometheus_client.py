import unittest
from unittest.mock import Mock, patch

from prometheus_client import get_cpu_utilization, query_prometheus


class QueryPrometheusTests(unittest.TestCase):
    @patch("prometheus_client.requests.get")
    def test_empty_result_is_unavailable_not_zero(self, get):
        response = Mock()
        response.json.return_value = {
            "status": "success",
            "data": {"result": []},
        }
        get.return_value = response

        self.assertIsNone(query_prometheus("up"))
        get.assert_called_once()
        self.assertEqual(get.call_args.kwargs["timeout"], 10)

    @patch("prometheus_client.requests.get")
    def test_actual_zero_is_preserved(self, get):
        response = Mock()
        response.json.return_value = {
            "status": "success",
            "data": {"result": [{"value": [0, "0"]}]},
        }
        get.return_value = response

        self.assertEqual(query_prometheus("up"), 0.0)

    @patch("prometheus_client.query_prometheus", return_value=None)
    def test_cpu_accessor_preserves_missing_data(self, query):
        self.assertIsNone(get_cpu_utilization())
        query.assert_called_once()


if __name__ == "__main__":
    unittest.main()
