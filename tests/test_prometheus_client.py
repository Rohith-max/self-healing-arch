import unittest
from unittest.mock import Mock, patch

from prometheus_client import get_cpu_utilization, get_network_rx_bytes, query_prometheus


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

    @patch("prometheus_client.requests.get")
    def test_network_query_uses_per_pod_exporter(self, get):
        response = Mock()
        response.json.return_value = {
            "status": "success",
            "data": {"result": [{"value": [0, "0"]}]},
        }
        get.return_value = response

        get_network_rx_bytes()

        query = get.call_args.kwargs["params"]["query"]
        self.assertIn("node_network_receive_bytes_total", query)
        self.assertIn('namespace="prod"', query)
        self.assertIn('pod=~"cpu-demo-app-.*"', query)
        self.assertIn('device!="lo"', query)

    @patch("prometheus_client.requests.get")
    def test_custom_target_uses_escaped_deployment_selector_and_url(self, get):
        response = Mock()
        response.json.return_value = {
            "status": "success",
            "data": {"result": [{"value": [0, "0"]}]},
        }
        get.return_value = response

        get_cpu_utilization(
            namespace="staging",
            deployment_name="web.api",
            prometheus_url="http://prometheus.example/",
        )

        self.assertEqual(
            get.call_args.args[0],
            "http://prometheus.example/api/v1/query",
        )
        query = get.call_args.kwargs["params"]["query"]
        self.assertIn('namespace="staging"', query)
        self.assertIn(r'pod=~"web\\.api-.*"', query)


if __name__ == "__main__":
    unittest.main()
